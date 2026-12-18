@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env" (
  echo ไม่พบไฟล์ .env กรุณาคัดลอกจาก .env.example และกรอก GAS_WEB_APP_URL กับ SYNC_API_TOKEN
  pause
  exit /b 1
)

if exist ".venv\Scripts\python.exe" (
  set "PY=.venv\Scripts\python.exe"
) else (
  set "PY=python"
)

"%PY%" pea_office_bot.py
if errorlevel 1 (
  echo Office Bot v4.0 หยุดทำงาน กรุณาตรวจข้อความผิดพลาดด้านบน
  pause
  exit /b 1
)
