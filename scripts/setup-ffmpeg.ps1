# Puts the FFmpeg build ASTRELIS ships at ffmpeg/ffmpeg.exe (see
# THIRD-PARTY-NOTICES.md), taken from the project's published installer.
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$executable = Join-Path $root 'ffmpeg\ffmpeg.exe'
$sha256 = 'A95427674D8E3C44E1BD3AC8C6D847E57B4DE5EAC79C79F44C03D6FF1C6D6A4E'
if (Test-Path -LiteralPath $executable) {
  if ((Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash -eq $sha256) { Write-Output 'The shipped FFmpeg is already available.'; exit 0 }
  throw "Another FFmpeg build is at $executable. Move it away to restore the shipped one."
}
. (Join-Path $PSScriptRoot 'lib\PublishedInstaller.ps1')
Copy-FromPublishedInstaller (Join-Path $root 'release-work') @('ffmpeg\ffmpeg.exe') (Split-Path -Parent $executable)
if ((Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash -ne $sha256) { throw 'FFmpeg SHA256 mismatch.' }
Write-Output 'The shipped FFmpeg is restored. No system installation performed.'
