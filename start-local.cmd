@echo off
rem Double-click to start the whole system on Windows.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local.ps1"
pause
