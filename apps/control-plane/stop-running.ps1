# Keep the public Windows entry point; both platforms share ownership checks.
param(
  [int]$Port = 38472,
  [string]$Ws = $(if ($env:DODD_HOME) { $env:DODD_HOME } else { $env:JARVIS_HOME })
)
$ErrorActionPreference = 'Stop'
$stopArgs = @((Join-Path $PSScriptRoot 'stop-running.mjs'), '--port', [string]$Port)
if ($Ws) { $stopArgs += @('--ws', $Ws) }
try {
  & node @stopArgs
  exit $LASTEXITCODE
} catch {
  Write-Host "Port ${Port}: Dodd ownership could not be checked. Left alone; inspect the owning application and retry."
  exit 2
}
