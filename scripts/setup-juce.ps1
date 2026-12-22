# Restores the pinned JUCE source the native host is built from. It is not in
# git (see .gitignore): this script fetches the exact upstream commit instead.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$version = '8.0.8'
$commit = 'd6181bde38d858c283c3b7bf699ce6340c050b5d'
$repository = 'https://github.com/juce-framework/JUCE.git'

$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$destination = Join-Path $root 'native-host\third_party\JUCE'
$cmakeLists = Join-Path $destination 'CMakeLists.txt'

if (Test-Path -LiteralPath $cmakeLists) {
  if (Select-String -LiteralPath $cmakeLists -Pattern "project\(JUCE VERSION $([regex]::Escape($version))\s" -Quiet) {
    Write-Output "Pinned JUCE $version is already available."
    exit 0
  }
  throw "native-host/third_party/JUCE holds another JUCE version. Move it away, then run this script again to get $version."
}
if ((Test-Path -LiteralPath $destination) -and (Get-ChildItem -LiteralPath $destination -Force | Select-Object -First 1)) {
  throw 'native-host/third_party/JUCE exists but is not a complete JUCE source. Move it away, then run this script again.'
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Git was not found. It is needed to fetch JUCE.' }

# Fetched beside the destination and moved into place only when verified, so an
# interrupted download never looks like a finished one.
$parent = Split-Path -Parent $destination
New-Item -ItemType Directory -Path $parent -Force | Out-Null
$staging = Join-Path $parent ('.juce-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
try {
  & git -c core.longpaths=true -c core.autocrlf=false -c advice.detachedHead=false clone --quiet --depth 1 --branch $version $repository $staging
  if ($LASTEXITCODE -ne 0) { throw "Fetching JUCE $version failed with exit code $LASTEXITCODE" }
  $actual = (& git -C $staging rev-parse HEAD).Trim()
  if ($actual -ne $commit) { throw "JUCE $version is commit $actual, expected $commit. Nothing was installed." }
  Remove-Item -LiteralPath (Join-Path $staging '.git') -Recurse -Force
  if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Force }
  Move-Item -LiteralPath $staging -Destination $destination
} finally {
  if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
Write-Output "Pinned JUCE $version restored to native-host/third_party/JUCE."
