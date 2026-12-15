@echo off
setlocal DisableDelayedExpansion
if not defined DODD_CONSOLE if not defined JARVIS_CONSOLE (
  set "DODD_CONSOLE=1"
  cmd /k call "%~f0" %*
  exit /b
)
if not defined DODD_HOME if defined JARVIS_HOME set "DODD_HOME=%JARVIS_HOME%"
if not defined DODD_HOME (
  echo DODD_HOME is not set: start from the workspace launcher.
  exit /b 2
)
node "%~dp0..\..\ops\scripts\dodd.mjs" start --core "%~dp0..\.." --ws "%DODD_HOME%" %*
exit /b %ERRORLEVEL%
