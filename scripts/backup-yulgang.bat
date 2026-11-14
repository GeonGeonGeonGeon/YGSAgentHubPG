@echo off
rem Copy the YulGangS files that are outside the git repo to Desktop\YulGangFiles (originals are not changed)
rem ASCII only: cmd reads .bat files in the system code page
setlocal
set "SRC=%USERPROFILE%\Documents\YulGangS"
set "DST=%USERPROFILE%\Desktop\YulGangFiles"
set "FAILED="

for %%D in (.claude docs results tasks) do call :copydir "%%D"
call :copydir FieldLogcatViewer /XD bin obj .vs
robocopy "%SRC%" "%DST%" CLAUDE.md AGENTS.md GEMINI.md claude-usage-cost.js strip_*.pl /R:1 /W:1 /NP /NJH
if errorlevel 8 set "FAILED=1"

echo.
if defined FAILED (echo Some copies FAILED. Check the messages above.) else (echo Done: %DST%)
pause
exit /b

:copydir
if not exist "%SRC%\%~1" (
  echo Skip %~1 - not found
  exit /b
)
robocopy "%SRC%\%~1" "%DST%\%~1" /E /R:1 /W:1 /NP /NJH %2 %3 %4 %5
if errorlevel 8 set "FAILED=1"
exit /b
