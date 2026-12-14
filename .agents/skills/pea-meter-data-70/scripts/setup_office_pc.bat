@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================================
echo   PEA Year 70 — ติดตั้งสภาพแวดล้อมอัตโนมัติบนคอมพิวเตอร์สำนักงาน (Windows)
echo ========================================================================

if not exist ".venv\Scripts\python.exe" (
    echo [1/4] กำลังสร้าง Python Virtual Environment (.venv)...
    python -m venv .venv
    if errorlevel 1 (
        echo ❌ ไม่พบ Python ในระบบ กรุณาติดตั้ง Python 3.10+ จาก https://www.python.org ก่อน
        pause
        exit /b 1
    )
) else (
    echo [1/4] พบ .venv อยู่แล้ว ข้ามการสร้างใหม่
)

echo [2/4] กำลังติดตั้ง Python packages จาก requirements.txt...
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\pip.exe" install -r requirements.txt
if errorlevel 1 (
    echo ❌ ติดตั้ง packages ไม่สำเร็จ
    pause
    exit /b 1
)

echo [3/4] กำลังติดตั้ง Playwright Chromium...
".venv\Scripts\playwright.exe" install chromium
if errorlevel 1 (
    echo ❌ ติดตั้ง Chromium ไม่สำเร็จ
    pause
    exit /b 1
)

if not exist ".env" (
    echo [4/4] คัดลอก .env.example เป็น .env (กรุณาเปิดไฟล์ .env เพื่อกรอก Token และ Webhook URL)...
    copy /Y .env.example .env >nul
) else (
    echo [4/4] พบไฟล์ .env อยู่แล้ว ไม่เขียนทับ
)

echo.
echo กำลังตรวจสอบสุขภาพระบบ (Health Check)...
".venv\Scripts\python.exe" run_monthly_pipeline.py --health-check

echo ========================================================================
echo   ติดตั้งเสร็จสมบูรณ์! ต่อไปดับเบิลคลิก run_office_menu.bat เพื่อเริ่มงานได้ทันที
echo ========================================================================
pause
