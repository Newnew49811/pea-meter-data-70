@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo กำลังติดตั้ง PEA Meter Data 70 Office Bot v3.5
python -m venv .venv
if errorlevel 1 (
  echo ไม่พบ Python หรือสร้าง Virtual Environment ไม่สำเร็จ
  pause
  exit /b 1
)

".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install playwright requests python-dotenv openpyxl
if errorlevel 1 (
  echo ติดตั้งแพ็กเกจ Python ไม่สำเร็จ
  pause
  exit /b 1
)

".venv\Scripts\python.exe" -m playwright install chromium
if errorlevel 1 (
  echo ติดตั้ง Chromium ไม่สำเร็จ
  pause
  exit /b 1
)

if not exist ".env" copy /Y ".env.example" ".env" >nul
echo ติดตั้งเสร็จสิ้น กรุณากรอก GAS_WEB_APP_URL และ SYNC_API_TOKEN ใน .env
pause
