# LexeBot: this file is new, not part of OpenMausBot.
# Starts LexeBot from source. Its data is in ~.lexebot and %APPDATA%lexebot, its logs in %LOCALAPPDATA%LexeBotlogs.
# The ports differ from the 8799 the original app uses, so both can run on one computer.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$home2 = Join-Path $env:LOCALAPPDATA "LexeBot"
$logs = Join-Path $home2 "logs"
New-Item -ItemType Directory -Force -Path $logs | Out-Null

$env:OMB_PORT = "8899"
$env:OMB_UI_PORT = "5299"
$env:ELECTRON_START_URL = "http://127.0.0.1:5299"
$env:LEXE_NET_LOG = Join-Path $logs "network.log"

function Test-Port($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }
function Wait-Port($port, $seconds) {
  for ($i = 0; $i -lt $seconds * 2; $i++) { if (Test-Port $port) { return $true }; Start-Sleep -Milliseconds 500 }
  return $false
}

Set-Location $root
if (-not (Test-Port 8899)) {
  Start-Process -FilePath "node" -ArgumentList "--experimental-strip-types", "server/dev-server.ts" -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "server.log") -RedirectStandardError (Join-Path $logs "server.err.log")
}
if (-not (Test-Port 5299)) {
  Start-Process -FilePath "node" -ArgumentList "node_modules/vite/bin/vite.js" -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "ui.log") -RedirectStandardError (Join-Path $logs "ui.err.log")
}
if (-not (Wait-Port 8899 90)) { throw "The server did not start; see $logs\server.err.log" }
if (-not (Wait-Port 5299 90)) { throw "The interface did not start; see $logs\ui.err.log" }

$electron = Join-Path $root "node_modules\electron\dist\electron.exe"
Start-Process -FilePath $electron -ArgumentList "." -WorkingDirectory $root `
  -RedirectStandardOutput (Join-Path $logs "desktop.log") -RedirectStandardError (Join-Path $logs "desktop.err.log")
"started: server 127.0.0.1:8899, interface 127.0.0.1:5299, logs in $logs"
