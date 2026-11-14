@echo off
rem Copy what the YGSAgentHubPG git repo does not hold to Desktop\YulGangFiles (originals are not changed)
rem   YGSAgentHubPG\  hub data (settings, notes, sessions, uploads, snapshots)  -> restore into the hub folder
rem   UserHome\       Claude/Codex settings, memory, conversation logs           -> restore into %USERPROFILE%
rem Skipped on purpose: node_modules, web\dist, .codegraph (rebuilt by npm install / npm start / codegraph init),
rem login files (.claude\.credentials.json, .codex\auth.json: log in again), .claude\plugins (reinstall)
rem ASCII only: cmd reads .bat files in the system code page
setlocal
for %%I in ("%~dp0..") do set "HUB=%%~fI"
set "DST=%USERPROFILE%\Desktop\YulGangFiles"
set "FAILED="

rem data\uploads (attachments, about 2.9GB) is skipped: the hub works without it, only old attachments are lost
call :copydir "%HUB%\data" "%DST%\YGSAgentHubPG\data" required /XD "%HUB%\data\uploads"
rem An uploads folder left by an earlier run is not deleted automatically (no deletes in the backup), only reported
if exist "%DST%\YGSAgentHubPG\data\uploads" echo NOTE: %DST%\YGSAgentHubPG\data\uploads is from an earlier run. Delete it by hand if not needed.
rem Put the backup/restore guide next to the backup
copy /Y "%HUB%\docs\backup-restore.md" "%DST%\README.md" >nul || set "FAILED=1"
call :copydir "%HUB%\workspaces" "%DST%\YGSAgentHubPG\workspaces" optional
call :copydir "%USERPROFILE%\.claude\projects" "%DST%\UserHome\.claude\projects"
call :copydir "%USERPROFILE%\.claude\hooks" "%DST%\UserHome\.claude\hooks"
call :copyfiles "%USERPROFILE%\.claude" "%DST%\UserHome\.claude" settings.json history.jsonl
call :copyfiles "%USERPROFILE%" "%DST%\UserHome" .claude.json
call :copyfiles "%USERPROFILE%\.codex" "%DST%\UserHome\.codex" config.toml history.jsonl session_index.jsonl state_*.sqlite*
call :copydir "%USERPROFILE%\.codex\skills" "%DST%\UserHome\.codex\skills"
call :copydir "%USERPROFILE%\.codex\sessions" "%DST%\UserHome\.codex\sessions"

echo.
if defined FAILED (echo Some copies FAILED. Check the messages above.) else (echo Done: %DST%)
pause
exit /b

rem :copydir source target [optional or required] [extra robocopy options] - a missing source counts as a failure unless optional
:copydir
if not exist "%~1" (
  if /i "%~3"=="optional" (echo Skip %~1 - not found) else (echo MISSING %~1& set "FAILED=1")
  exit /b
)
robocopy "%~1" "%~2" /E /R:1 /W:1 /NP /NJH /NFL /NDL %4 %5
if errorlevel 8 set "FAILED=1"
exit /b

:copyfiles
robocopy "%~1" "%~2" %3 %4 %5 %6 %7 /R:1 /W:1 /NP /NJH
if errorlevel 8 set "FAILED=1"
exit /b
