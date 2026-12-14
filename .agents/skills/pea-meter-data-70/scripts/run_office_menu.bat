@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================================
echo   PEA Year 70 Meter Automation Launcher (Windows Office PC)
echo ========================================================================

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" run_monthly_pipeline.py
) else (
    python run_monthly_pipeline.py
)

pause
