@echo off
rem First-time setup after cloning: install packages, then create data\settings.json from settings.example.json
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or later is required: https://nodejs.org
  pause
  exit /b 1
)
call npm install
if errorlevel 1 (
  echo npm install failed.
  pause
  exit /b 1
)
node "%~dp0scripts\setup.js"
if errorlevel 1 (
  echo Setup failed while creating data\settings.json. Check settings.example.json and run setup.bat again.
  pause
  exit /b 1
)
echo.
echo Setup done. Run start.bat ^(or start-hidden.vbs^) to start the hub.
pause
