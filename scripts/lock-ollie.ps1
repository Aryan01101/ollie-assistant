# Run ONCE as administrator after installing Ollie (right-click PowerShell > Run as administrator):
#   powershell -ExecutionPolicy Bypass -File <repo>\scripts\lock-ollie.ps1
# Makes Ollie's installed app and its self-repair copy read-only for your normal (unelevated) account.
# Ollie and its agents never run elevated, so after this Windows itself stops them deleting or changing Ollie.
# To update Ollie later, run this with -Unlock (as administrator), install, refresh known-good, then lock again.
param([switch]$Unlock)
$ErrorActionPreference = 'Stop'
$user = "$env:USERDOMAIN\$env:USERNAME"
$dirs = @("$env:LOCALAPPDATA\Programs\Ollie", (Join-Path $PSScriptRoot '..\known-good'))
foreach ($d in $dirs) {
  if (-not (Test-Path $d)) { Write-Host "skip (missing): $d"; continue }
  if ($Unlock) {
    icacls $d /setowner $user /T /C /Q | Out-Null
    icacls $d /reset /T /C /Q | Out-Null
    Write-Host "unlocked: $d"
  } else {
    icacls $d /setowner '*S-1-5-32-544' /T /C /Q | Out-Null          # owner: Administrators
    icacls $d /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "${user}:(OI)(CI)RX" /T /C /Q | Out-Null
    Write-Host "locked: $d"
  }
}
