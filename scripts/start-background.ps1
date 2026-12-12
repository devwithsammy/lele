# Starts Lele as a hidden background process. Stop it with scripts\stop.ps1 or the dashboard (Settings > Stop server).
$root = Split-Path -Parent $PSScriptRoot
$main = Join-Path $root 'apps\windows-server\dist\main.js'
if (-not (Test-Path $main)) { Write-Error "Build first: npm install; npm run build"; exit 1 }
$logDir = Join-Path $env:LOCALAPPDATA 'Lele'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$p = Start-Process -FilePath 'node' -ArgumentList '--disable-warning=ExperimentalWarning', "`"$main`"", '--no-open' `
  -WorkingDirectory $root -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $logDir 'lele.log') -RedirectStandardError (Join-Path $logDir 'lele-error.log')
Start-Sleep -Seconds 2
if ($p.HasExited) { Write-Error "Lele exited. See $logDir\lele-error.log"; exit 1 }
Write-Host "Lele is running in the background (PID $($p.Id)). Open http://localhost:8765"
