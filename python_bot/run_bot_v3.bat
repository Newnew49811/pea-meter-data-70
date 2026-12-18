@echo off
chcp 65001 >nul
cd /d "%~dp0"

if exist ".venv\Scripts\python.exe" (
  set "PY=.venv\Scripts\python.exe"
) else (
  set "PY=python"
)

"%PY%" pea_office_bot_v3.py ping
"%PY%" pea_office_bot_v3.py sync_all
pause
