# Stops Lele cleanly through its local shutdown endpoint (only reachable from this PC), with a PID fallback.
param([int]$Port = 8765)
try {
  $s = Invoke-RestMethod -Uri "http://localhost:$Port/api/host/session" -TimeoutSec 3
  Invoke-RestMethod -Method Post -Uri "http://localhost:$Port/api/host/shutdown" -TimeoutSec 5 `
    -Headers @{ Authorization = "Bearer $($s.token)" } -ContentType 'application/json' -Body '{}' | Out-Null
  Write-Host "Lele is stopping."
} catch {
  $pidFile = Join-Path $env:LOCALAPPDATA 'Lele\lele.pid'
  if (Test-Path $pidFile) {
    Stop-Process -Id (Get-Content $pidFile) -ErrorAction SilentlyContinue
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    Write-Host "Stopped Lele by PID."
  } else { Write-Host "Lele does not seem to be running." }
}
