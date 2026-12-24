# Starts the unpacked test build the way a tester does and fails unless its main
# window opens and its log is free of errors. Leaves a screenshot and the log.
param(
  [string]$Build = (Join-Path $PSScriptRoot '..\release\win-unpacked'),
  [string]$Report = (Join-Path $PSScriptRoot '..\release\smoke')
)
$ErrorActionPreference = 'Stop'
$Build = (Resolve-Path -LiteralPath $Build).Path
New-Item -ItemType Directory -Force $Report | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'start-test-build.cmd') $Build
$data = Join-Path $Build 'Test data'
$logs = Join-Path $data 'Profile\logs'
function Get-Running { @(Get-Process -Name ASTRELIS -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Build, 'OrdinalIgnoreCase') }) }
function Read-Log { (Get-ChildItem $logs -Filter *.log -ErrorAction SilentlyContinue | ForEach-Object { Get-Content -Raw -Encoding UTF8 $_.FullName }) -join "`n" }

try {
  & cmd /c (Join-Path $Build 'start-test-build.cmd')
  if ($LASTEXITCODE) { throw "The launcher failed with $LASTEXITCODE." }
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 2
    $window = Get-Running | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    $log = Read-Log
  } until (($window -and $log -match 'Tray ready' -and $log -match '\[GPU\]') -or (Get-Date) -gt $deadline)
  # Long enough for the page to load and a late crash to show up.
  Start-Sleep -Seconds 12
  $log = Read-Log
  $running = Get-Running

  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($picture)
  try { $graphics.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size); $picture.Save((Join-Path $Report 'screen.png')) }
  catch { Write-Warning "No screenshot: $_" }
  finally { $graphics.Dispose(); $picture.Dispose() }
  [IO.File]::WriteAllText((Join-Path $Report 'astrelis.log'), $log)
  Write-Host $log
  Write-Host "Processes: $($running.Count); window: $($window.MainWindowTitle)"

  if (-not $window) { throw 'No main window opened.' }
  if ($log -notmatch 'Tray ready') { throw 'Startup did not finish.' }
  if ($running.Count -lt 3) { throw 'The page or GPU process is not running.' }
  if ($log -match '\[(ERROR|REJECTION)\]') { throw 'The log contains errors.' }
} finally {
  Get-Running | Stop-Process -Force
  Start-Sleep -Seconds 2
  # The uploaded build starts clean.
  foreach ($left in $data, (Join-Path $Build 'astrelis-data.ini')) {
    if (Test-Path -LiteralPath $left) { Remove-Item -Recurse -Force -LiteralPath $left }
  }
}
Write-Host 'The test build starts.'
