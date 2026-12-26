@echo off
rem Checks GitHub for a newer Nook right now.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Nook-Updater.ps1"
type "%~dp0last-run.json"
pause
