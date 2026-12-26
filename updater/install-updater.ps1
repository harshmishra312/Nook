# Turns on Nook auto-updates: adds a Windows scheduled task, for your user only and with no admin rights,
# that runs Nook-Updater.ps1 when you sign in and then every 3 hours, with no window.
# To turn it off again, run "Turn off auto-updates.cmd" (or delete "Nook updater" in Task Scheduler).
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'Nook-Updater.ps1'
$psArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""

# conhost --headless keeps PowerShell from flashing a window; older Windows falls back to plain PowerShell.
$build = [Environment]::OSVersion.Version.Build
if ($build -ge 17763) {
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe $psArgs"
} else {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $psArgs
}

$atLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$every3h = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 3) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName 'Nook updater' -Action $action -Trigger @($atLogon, $every3h) -Settings $settings -Principal $principal `
  -Description 'Checks github.com/harshmishra312/Nook for a newer Nook and copies it into its folder.' -Force | Out-Null

& $script
$result = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'last-run.json') -Raw | ConvertFrom-Json
Write-Host ''
Write-Host '  Auto-updates are ON. Nook checks GitHub when you sign in and every 3 hours.' -ForegroundColor Green
Write-Host "  First check: $($result.status) $($result.version)$($result.error)"
Write-Host ''
