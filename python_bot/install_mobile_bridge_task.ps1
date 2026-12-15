# ==============================================================================
# ติดตั้ง Mobile Agent Bridge ให้เปิดรับคำสั่งจากมือถืออัตโนมัติเมื่อล็อกอินเข้า Windows
# หมายเหตุ: ใช้โหมด Interactive (-AtLogOn) ตามกติกาเหล็กปี 70 เพื่อให้หน้าต่าง Chromium
#          (headless=False) แสดงบนหน้าจอให้ผู้ใช้ Login และกดยืนยันปิดงาน SCS ด้วยตนเอง
# วิธีใช้: คลิกขวาเปิด PowerShell แล้วรัน:
#   .\install_mobile_bridge_task.ps1
# ==============================================================================

param(
    [string]$TaskName = "PEA_MobileAgentBridge",
    [string]$BotDir = $PSScriptRoot
)

$PortablePy = Join-Path $BotDir "python_portable\python.exe"
$VenvPy = Join-Path $BotDir ".venv\Scripts\python.exe"

if (Test-Path $PortablePy) {
    $PythonExe = $PortablePy
} elseif (Test-Path $VenvPy) {
    $PythonExe = $VenvPy
} else {
    $PythonExe = (Get-Command python -ErrorAction Stop).Source
}

$LauncherBat = Join-Path $BotDir "run_mobile_bridge.bat"
$Action = New-ScheduledTaskAction `
    -Execute "cmd.exe" `
    -Argument "/c `"$LauncherBat`"" `
    -WorkingDirectory $BotDir

$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 2) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $Trigger `
    -Principal $Principal `
    -Settings $Settings `
    -Description "PEA Year 70 Mobile Agent Bridge — รับคำสั่งจากเว็บมือถือ (UCUBE / MRM / SCS) ในโหมด Interactive" `
    -Force

Write-Host "✅ ติดตั้ง Scheduled Task '$TaskName' สำเร็จ (ใช้ Python: $PythonExe)" -ForegroundColor Green
Write-Host "   สั่งเริ่มทำงานทันทีด้วยคำสั่ง: Start-ScheduledTask -TaskName '$TaskName'"
