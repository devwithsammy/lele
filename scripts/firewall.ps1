# Adds (or with -Remove, deletes) a Windows Firewall rule that lets devices on your LOCAL network reach Lele.
# Run in PowerShell as Administrator:  powershell -ExecutionPolicy Bypass -File scripts\firewall.ps1
param([int]$Port = 8765, [switch]$Remove)
$name = "Lele (TCP $Port)"
if ($Remove) {
  Remove-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
  Write-Host "Removed firewall rule '$name'."
  exit 0
}
if (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue) {
  Write-Host "Firewall rule '$name' already exists."
} else {
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $Port `
    -Action Allow -Profile Private -RemoteAddress LocalSubnet | Out-Null
  Write-Host "Added firewall rule '$name' (Private networks, local subnet only)."
}
Get-NetConnectionProfile | ForEach-Object {
  if ($_.NetworkCategory -eq 'Public') {
    Write-Warning "'$($_.InterfaceAlias)' ($($_.Name)) is a Public network, so this rule does not apply there."
    Write-Warning "If it is your own network: Set-NetConnectionProfile -InterfaceAlias '$($_.InterfaceAlias)' -NetworkCategory Private"
  }
}
