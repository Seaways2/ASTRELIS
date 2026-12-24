@echo off
rem Starts an unpacked test build. An installed ASTRELIS gets its data folder from
rem the installer; this one keeps its data in "Test data" next to the program, so
rem it never touches the data of an installed version.
set "HERE=%~dp0"
powershell -NoProfile -Command "Set-Content -LiteralPath ($env:HERE + 'astrelis-data.ini') -Encoding Unicode -Value '[UserData]', ('Path=' + $env:HERE + 'Test data')"
if errorlevel 1 (
  echo Could not write to this folder. Extract the whole zip first.
  pause
  exit /b 1
)
start "" "%HERE%ASTRELIS.exe"
