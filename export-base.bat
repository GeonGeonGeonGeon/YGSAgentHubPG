@echo off
rem Export this hub to the GeonAgentHubBase folder (GitHub repo). Optional argument: target folder
rem Default target: %USERPROFILE%\Desktop\GeonAgentHubBase  (see scripts\export-base.js)
cd /d "%~dp0"
node "%~dp0scripts\export-base.js" %*
pause
