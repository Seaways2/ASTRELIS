# The exact FFmpeg and mpv builds ASTRELIS ships are no longer offered by
# their build providers. The project's own published installer still carries
# them, so this takes single files from there. Callers check each file's hash.

$PublishedInstallerUrl = 'https://github.com/Seaways2/ASTRELIS/releases/download/v2.20.50/ASTRELIS-2.20.50-Setup-x64.exe'
$PublishedInstallerSha256 = 'DDCC7A5F942B2AAE1EBE33401336475009474DBD847498952A530566D2C4099C'

function Get-SevenZip {
  $onPath = Get-Command 7z.exe -ErrorAction SilentlyContinue
  if ($onPath) { return $onPath.Source }
  $installed = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
  if (Test-Path -LiteralPath $installed) { return $installed }
  throw '7-Zip is needed to open the published installer: install it from https://www.7-zip.org/ and run this script again.'
}

# Copies files (paths under the installed resources folder) into a directory.
function Copy-FromPublishedInstaller([string]$WorkDirectory, [string[]]$ResourcePaths, [string]$Destination) {
  $sevenZip = Get-SevenZip
  New-Item -ItemType Directory -Path $WorkDirectory, $Destination -Force | Out-Null
  $installer = Join-Path $WorkDirectory 'ASTRELIS-2.20.50-Setup-x64.exe'
  if (-not (Test-Path -LiteralPath $installer)) {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri $PublishedInstallerUrl -OutFile $installer
  }
  if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $PublishedInstallerSha256) {
    throw "Published installer SHA256 mismatch. No files extracted: $installer"
  }
  $package = Join-Path $WorkDirectory 'app-64.7z'
  if (-not (Test-Path -LiteralPath $package)) {
    & $sevenZip e $installer "-o$WorkDirectory" '-ir!app-64.7z' -y | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $package)) { throw 'The published installer could not be opened.' }
  }
  $names = @($ResourcePaths | ForEach-Object { "resources\$_" })
  & $sevenZip e $package "-o$Destination" @names -y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'The files could not be taken from the published installer.' }
}
