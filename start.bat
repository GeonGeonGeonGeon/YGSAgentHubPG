@echo off
cd /d "%~dp0"
title AgentHubPG

rem "start.bat hidden" (start-hidden.vbs): no console window, no pause, server log goes to data\server.log
set "HIDDEN="
if /i "%~1"=="hidden" set "HIDDEN=1"

rem Server already running: do not start another one, just open the page if no tab is open
powershell -NoProfile -Command "try { (New-Object Net.Sockets.TcpClient('127.0.0.1', 4317)).Close(); exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo AgentHubPG is already running at http://127.0.0.1:4317
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\open-browser.ps1"
  if not defined HIDDEN timeout /t 3 >nul
  exit /b 0
)

rem Open the page once the server is up, unless an AgentHubPG tab reconnects first
start "" /b powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\open-browser.ps1"

if defined HIDDEN (
  if not exist "%~dp0data" mkdir "%~dp0data"
  set "AGENTHUB_HIDDEN=1"
  rem Rotate data\server.log before it is opened (by date / size, archives in data\logs)
  node "%~dp0scripts\rotate-log.js"
  call npm start >> "%~dp0data\server.log" 2>&1
  exit /b
)
call npm start
pause
