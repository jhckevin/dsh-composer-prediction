@echo off
setlocal
powershell.exe -NoProfile -NonInteractive -File "%~dp0install.ps1" -Offline
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
