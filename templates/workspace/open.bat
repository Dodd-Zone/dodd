@echo off
setlocal DisableDelayedExpansion
if not defined DODD_CORE set "DODD_CORE=%~dp0..\dodd-core"
node "%DODD_CORE%\ops\scripts\dodd.mjs" open --ws "%~dp0." %*
exit /b %ERRORLEVEL%
