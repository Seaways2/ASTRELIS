# ASTRELIS default-player registration, per user (HKCU only). Shared by the
# installer (build/installer.nsh) and Settings -> Default player
# (electron/ipc/fileAssociationIpc.ts).
#
# Windows does not let a program make itself the default player: the choice
# is the user's (UserChoice is hash-protected). This script registers ASTRELIS
# as a candidate (ProgID, OpenWithProgids, Capabilities, RegisteredApplications)
# so it appears in "Open with" and in Windows Settings -> Default apps, where
# the user confirms. A file type's own default is written only where no other
# program claims it (per-user, machine-wide or the user's choice); another
# player's entry is never overwritten or shadowed.
#
#   -Action Register|Unregister|Status
#   -Kinds "Audio,Video"   (one string; -File passes arrays as text)
#   -Executable <ASTRELIS.exe>   required for Register and Status
#   -Language zh-CN|en-US|ja-JP  names shown in Windows
#   -KeepChoice   do not record the choice (uninstall keeps it for a reinstall)
#   -StaleOnly    with Unregister and -Executable: only kinds registered to another
#                 (e.g. a removed per-user) ASTRELIS.exe
#   -DryRun       print the planned registry operations as JSON, change nothing
param(
  [Parameter(Mandatory=$true)][ValidateSet('Register','Unregister','Status')][string]$Action,
  [string]$Kinds = 'Audio,Video',
  [string]$Executable,
  [string]$Language,
  [switch]$KeepChoice,
  [switch]$StaleOnly,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

# Keep in step with AUDIO_EXTENSIONS (electron/library/media/audioFormats.ts) and
# videoExtensions (electron/videoPlayer.ts); tests compare them. "ts" (TypeScript)
# and "mpv" (mpv's own config) are played but deliberately not claimed.
$Types = [ordered]@{
  Audio = @{
    ProgId = 'ASTRELIS Audio'
    Extensions = @('mp3','wav','flac','aac','ogg','m4a','ape','dsf','aiff','aif','opus','wma','dts','ac3','eac3','wv','tta')
  }
  Video = @{
    ProgId = 'ASTRELIS Video'
    Extensions = @('mp4','mkv','mov','m4v','webm','avi','m2ts','mpg','mpeg','wmv','asf','flv','ogv','3gp','3g2','f4v','vob','mxf','rm','rmvb','mts','m2t','m1v','m2v','divx','mpe','m2p','qt','tp','trp','vro')
  }
}
$CapabilitiesRoot = 'Software\ASTRELIS\Capabilities'
$ChoiceKey = 'Software\ASTRELIS\Associations'
$RegisteredApps = 'Software\RegisteredApplications'

$Names = @{
  zh = @{ App = '星律'; Audio = @('星律 · 音频', '音频文件', '用星律播放音乐文件。'); Video = @('星律 · 视频', '视频文件', '用星律播放视频文件。') }
  ja = @{ App = 'アストレリス'; Audio = @('アストレリス · オーディオ', 'オーディオ ファイル', 'アストレリスで音楽ファイルを再生します。'); Video = @('アストレリス · ビデオ', 'ビデオ ファイル', 'アストレリスでビデオ ファイルを再生します。') }
  en = @{ App = 'ASTRELIS'; Audio = @('ASTRELIS Audio', 'Audio file', 'Play music files with ASTRELIS.'); Video = @('ASTRELIS Video', 'Video file', 'Play video files with ASTRELIS.') }
}

function Fail([string]$message) { [Console]::Error.WriteLine($message); exit 1 }

$selected = @($Kinds -split '[,;\s]+' | Where-Object { $_ })
if ($selected.Count -eq 0) { Fail 'No kind given' }
foreach ($kind in $selected) { if (!$Types.Contains($kind)) { Fail ('Unknown kind: ' + $kind) } }
$selected = @($Types.Keys | Where-Object { $selected -contains $_ })

$exe = ''
if ($Action -ne 'Unregister' -or $StaleOnly) {
  if (!$Executable) { Fail 'Executable required' }
  $exe = [IO.Path]::GetFullPath($Executable)
  if ([IO.Path]::GetExtension($exe) -ine '.exe') { Fail 'Executable must be an .exe' }
  if (!$DryRun -and !(Test-Path -LiteralPath $exe -PathType Leaf)) { Fail 'Executable not found' }
}
if (!$Language) { $Language = [Globalization.CultureInfo]::CurrentUICulture.Name }
# A culture name from the app, or the installer's numeric LANGID ($LANGUAGE).
$lang = if ($Language -match '^(zh|2052$|1028$|3076$|4100$|5124$)') { 'zh' } elseif ($Language -match '^(ja|1041$)') { 'ja' } else { 'en' }

$hkcu = [Microsoft.Win32.Registry]::CurrentUser
function Read-Value([string]$path, [string]$name) {
  $key = $hkcu.OpenSubKey($path)
  if (!$key) { return $null }
  try { return $key.GetValue($name) } finally { $key.Close() }
}

function Read-MachineValue([string]$path) {
  $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($path)
  if (!$key) { return $null }
  try { return $key.GetValue('') } finally { $key.Close() }
}

$native = $null
function Get-Native {
  if (!$script:native) {
    Add-Type -Namespace AstrelisAssoc -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void SHChangeNotify(int eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
[System.Runtime.InteropServices.DllImport("shlwapi.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int AssocQueryString(uint flags, int str, string assoc, string extra, System.Text.StringBuilder output, ref uint size);
'@
    $script:native = [AstrelisAssoc.Native]
  }
  return $script:native
}

# The program Windows opens a type with (UserChoice included), or "".
function Get-OpeningProgram([string]$ext) {
  $api = Get-Native
  $size = [uint32]1024
  $buffer = New-Object Text.StringBuilder 1024
  # ASSOCF_INIT_IGNOREUNKNOWN | ASSOCF_NOTRUNCATE, ASSOCSTR_EXECUTABLE
  # PowerShell turns $null into "" for a string parameter; pszExtra must be a real NULL.
  # Store (AppX) handlers such as Media Player report no executable here.
  $hr = $api::AssocQueryString([uint32]0x420, 2, '.' + $ext, [Management.Automation.Language.NullString]::Value, $buffer, [ref]$size)
  if ($hr -ne 0) { return '' }
  return $buffer.ToString()
}

if ($Action -eq 'Status') {
  $result = [ordered]@{}
  foreach ($kind in $Types.Keys) {
    $type = $Types[$kind]
    $command = Read-Value ('Software\Classes\' + $type.ProgId + '\shell\open\command') ''
    $registered = ($command -is [string]) -and $command.StartsWith('"' + $exe + '"', [StringComparison]::OrdinalIgnoreCase) -and
      ((Read-Value $RegisteredApps $type.ProgId) -eq ($CapabilitiesRoot + '\' + $kind))
    $default = 0
    foreach ($ext in $type.Extensions) {
      $program = Get-OpeningProgram $ext
      if ($program -and ([IO.Path]::GetFullPath($program) -ieq $exe)) { $default++ }
    }
    $choice = Read-Value $ChoiceKey $kind
    $result[$kind.ToLowerInvariant()] = [ordered]@{
      registered = [bool]$registered
      total = $type.Extensions.Count
      default = $default
      choice = if ($choice -is [int]) { [bool]$choice } else { $null }
    }
  }
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
  exit 0
}

$ops = New-Object Collections.ArrayList
function Plan([string]$op, [string]$key, [string]$name, $value) {
  [void]$ops.Add([ordered]@{ op = $op; key = $key; name = $name; value = $value })
}

foreach ($kind in $selected) {
  $type = $Types[$kind]
  $progId = $type.ProgId
  $classKey = 'Software\Classes\' + $progId
  if ($StaleOnly -and $Action -eq 'Unregister') {
    $command = Read-Value ($classKey + '\shell\open\command') ''
    if (!($command -is [string]) -or !$command -or $command.StartsWith('"' + $exe + '"', [StringComparison]::OrdinalIgnoreCase)) { continue }
  }
  $capKey = $CapabilitiesRoot + '\' + $kind
  if ($Action -eq 'Register') {
    $label = $Names[$lang][$kind]
    Plan 'deleteKey' $classKey '' $null
    Plan 'string' $classKey '' $label[1]
    Plan 'string' ($classKey + '\DefaultIcon') '' ($exe + ',0')
    Plan 'string' ($classKey + '\shell') '' 'open'
    Plan 'string' ($classKey + '\shell\open\command') '' ('"' + $exe + '" "%1"')
    Plan 'deleteKey' $capKey '' $null
    Plan 'string' $capKey 'ApplicationName' $label[0]
    Plan 'string' $capKey 'ApplicationDescription' $label[2]
    Plan 'string' $capKey 'ApplicationIcon' ($exe + ',0')
    foreach ($ext in $type.Extensions) {
      $extKey = 'Software\Classes\.' + $ext
      Plan 'none' ($extKey + '\OpenWithProgids') $progId $null
      Plan 'string' ($capKey + '\FileAssociations') ('.' + $ext) $progId
      # Only a type nobody claims (or ours already) gets ASTRELIS as its own default: the HKCU
      # value would otherwise shadow a machine-wide player's HKLM entry, which nobody confirmed.
      $current = Read-Value $extKey ''
      $machine = Read-MachineValue $extKey
      $opener = Get-OpeningProgram $ext
      if ((!$current -or $current -eq $progId) -and (!$machine -or $machine -eq $progId) -and
          (!$opener -or ([IO.Path]::GetFullPath($opener) -ieq $exe))) { Plan 'string' $extKey '' $progId }
    }
    Plan 'string' $RegisteredApps $progId $capKey
    if (!$KeepChoice) { Plan 'dword' $ChoiceKey $kind 1 }
  } else {
    foreach ($ext in $type.Extensions) {
      $extKey = 'Software\Classes\.' + $ext
      Plan 'deleteValue' ($extKey + '\OpenWithProgids') $progId $null
      if ((Read-Value $extKey '') -eq $progId) { Plan 'deleteValue' $extKey '' $null }
    }
    Plan 'deleteValue' $RegisteredApps $progId $null
    Plan 'deleteKey' $capKey '' $null
    Plan 'deleteKey' $classKey '' $null
    if (!$KeepChoice) { Plan 'dword' $ChoiceKey $kind 0 }
  }
}

if ($DryRun) {
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject @($ops) -Compress -Depth 4))
  exit 0
}

try {
  foreach ($step in $ops) {
    switch ($step.op) {
      'deleteKey' { $hkcu.DeleteSubKeyTree($step.key, $false) }
      'deleteValue' {
        $key = $hkcu.OpenSubKey($step.key, $true)
        if ($key) { try { $key.DeleteValue($step.name, $false) } finally { $key.Close() } }
      }
      default {
        $key = $hkcu.CreateSubKey($step.key)
        try {
          switch ($step.op) {
            'string' { $key.SetValue($step.name, [string]$step.value, [Microsoft.Win32.RegistryValueKind]::String) }
            'none' { $key.SetValue($step.name, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None) }
            'dword' { $key.SetValue($step.name, [int]$step.value, [Microsoft.Win32.RegistryValueKind]::DWord) }
          }
        } finally { $key.Close() }
      }
    }
  }
  # SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSH
  (Get-Native)::SHChangeNotify(0x08000000, [uint32]0x1000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {
  Fail $_.Exception.Message
}
exit 0
