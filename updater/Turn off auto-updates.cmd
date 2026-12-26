@echo off
rem Turns off Nook auto-updates by removing the "Nook updater" scheduled task.
schtasks /Delete /TN "Nook updater" /F
echo.
echo   Auto-updates are OFF. Nook keeps working; you can turn them back on any time.
pause
