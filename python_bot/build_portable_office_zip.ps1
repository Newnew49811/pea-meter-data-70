# ==============================================================================
# สร้างชุดโปรแกรมพกพา (Portable ZIP) รวม Python 3.11 + Chromium + Mobile Agent Bridge
# ครบทุกบอท (Mobile Bridge, UCUBE, MRM, IM01, AI Analyzer, SCS) สำหรับนำใส่ Flash Drive
# ไปวางบนคอมพิวเตอร์สำนักงานแล้วกด start_mobile_bridge.bat ได้ทันทีโดยไม่ต้องติดตั้ง Python
# ==============================================================================

$ErrorActionPreference = 'Stop'
$BotDir = $PSScriptRoot
$BundleDir = Join-Path $BotDir 'PEA_Office_Agent_Portable'
$PythonDir = Join-Path $BundleDir 'python_portable'

New-Item -ItemType Directory -Force -Path $PythonDir | Out-Null

$PythonZip = Join-Path $env:TEMP 'python-3.11.9-embed-amd64.zip'
Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip' -OutFile $PythonZip
Expand-Archive -Path $PythonZip -DestinationPath $PythonDir -Force

$PthPath = Join-Path $PythonDir 'python311._pth'
$PthContent = (Get-Content -Path $PthPath -Raw) -replace '(?m)^#import site\s*$', ".`r`nLib\site-packages`r`nimport site"
Set-Content -Path $PthPath -Value $PthContent -Encoding ascii

$FilesToCopy = @(
    'mobile_agent_bridge.py',
    'run_monthly_pipeline.py',
    'ucube_bot.py',
    'mrm_bot.py',
    'mrm_im01_agent.py',
    'ai_meter_analyzer.py',
    'scs_bot.py',
    'create_sample_excel.py',
    'requirements.txt',
    '.env.example',
    'ucube_selectors.json',
    'selectors_config.json',
    'scs_selectors.json',
    'run_mobile_bridge.bat',
    'run_office_menu.bat',
    'install_mobile_bridge_task.ps1'
)

foreach ($File in $FilesToCopy) {
    $Src = Join-Path $BotDir $File
    if (Test-Path $Src) {
        Copy-Item $Src (Join-Path $BundleDir $File) -Force
    }
}

$PyExe = Join-Path $PythonDir 'python.exe'
$GetPip = Join-Path $env:TEMP 'get-pip.py'
Invoke-WebRequest -Uri 'https://bootstrap.pypa.io/get-pip.py' -OutFile $GetPip
& $PyExe $GetPip --no-warn-script-location

$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $BundleDir 'browser-binaries'
& $PyExe -m pip install --disable-pip-version-check -r (Join-Path $BundleDir 'requirements.txt')
& $PyExe -m playwright install chromium

@'
@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "PLAYWRIGHT_BROWSERS_PATH=%~dp0browser-binaries"
call "%~dp0run_mobile_bridge.bat" %*
'@ | Set-Content -Path (Join-Path $BundleDir 'start_mobile_bridge.bat') -Encoding utf8

@'
@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "PLAYWRIGHT_BROWSERS_PATH=%~dp0browser-binaries"
"%~dp0python_portable\python.exe" "%~dp0run_monthly_pipeline.py" %*
pause
'@ | Set-Content -Path (Join-Path $BundleDir 'start_office_menu.bat') -Encoding utf8

$ZipOut = Join-Path $BotDir 'PEA_Office_Agent_Portable_Win64.zip'
Compress-Archive -Path $BundleDir -DestinationPath $ZipOut -CompressionLevel Optimal -Force
Write-Host "✅ สร้างไฟล์พกพาเรียบร้อย: $ZipOut" -ForegroundColor Green
