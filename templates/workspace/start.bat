@echo off
setlocal DisableDelayedExpansion
REM Keep a double-clicked dashboard window open after shutdown or startup failure.
if not defined DODD_CONSOLE (
  set "DODD_CONSOLE=1"
  cmd /k call "%~f0" %*
  exit /b
)
if not defined DODD_CORE set "DODD_CORE=%~dp0..\dodd-core"
node "%DODD_CORE%\ops\scripts\dodd.mjs" start --ws "%~dp0." %*
exit /b %ERRORLEVEL%
