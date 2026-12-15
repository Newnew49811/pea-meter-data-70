@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================================
echo   PEA Mobile Agent Bridge — สะพานเชื่อมคำสั่งจากเว็บมือถือสู่เครื่องสำนักงาน
echo ========================================================================

if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo ⚠️ เพิ่งสร้างไฟล์ .env จาก .env.example กรุณาเปิดไฟล์ .env เพื่อกรอก:
        echo    - GAS_WEBHOOK_URL=https://script.google.com/macros/s/.../exec
        echo    - GAS_SYNC_TOKEN=...
        notepad ".env"
        pause
        exit /b 1
    )
)

if exist "python_portable\python.exe" (
    set "PLAYWRIGHT_BROWSERS_PATH=%~dp0browser-binaries"
    "python_portable\python.exe" mobile_agent_bridge.py %*
) else if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" mobile_agent_bridge.py %*
) else (
    python mobile_agent_bridge.py %*
)

pause
