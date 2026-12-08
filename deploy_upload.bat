@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\deploy-eform.ps1"
set "deploy_exit=%errorlevel%"
echo.
pause
exit /b %deploy_exit%
