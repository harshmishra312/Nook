@echo off
rem Turns on Nook auto-updates (a scheduled task for your user; no admin needed). See install-updater.ps1.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-updater.ps1"
pause
