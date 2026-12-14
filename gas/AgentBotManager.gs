/**
 * ============================================================================
 * AgentBotManager.gs — ศูนย์ควบคุมและตรวจสุขภาพระบบอัตโนมัติ กฟภ. ปี 70
 *
 * หน้าที่หลัก:
 *  - ตรวจสอบสุขภาพระบบ (Health Check) สำหรับ Python Orchestrator (run_monthly_pipeline.py)
 *  - ประสานงานซิงก์ข้อมูลจาก UCUBE / MRM / SCS และแจ้งเตือน Telegram
 *  - บังคับใช้กติกาเหล็กปี 70 (ห้ามทับ G,H,I | กันซ้ำ C,N | เขตเวลา Asia/Bangkok)
 * ============================================================================
 */

function getSystemHealthStatus_() {
  const ss = getSpreadsheet_();
  const requiredSheets = [
    CONFIG.USERS_SHEET_NAME,
    CONFIG.HISTORY_SHEET_NAME,
    CONFIG.INSPECTION_SHEET_NAME,
    CONFIG.PENDING_SHEET_NAME,
    CONFIG.LOGS_SHEET_NAME
  ];

  const sheetStatus = {};
  requiredSheets.forEach(function (name) {
    const sh = ss.getSheetByName(name);
    sheetStatus[name] = sh ? { exists: true, rows: Math.max(0, sh.getLastRow() - 1) } : { exists: false, rows: 0 };
  });

  const year70Sheet = ss.getSheetByName('ข้อมูลมิเตอร์');
  sheetStatus['ข้อมูลมิเตอร์'] = year70Sheet
    ? { exists: true, rows: Math.max(0, year70Sheet.getLastRow() - 1) }
    : { exists: false, rows: 0 };

  return {
    ok: true,
    timezone: CONFIG.TIMEZONE,
    serverTime: nowBangkok_(),
    spreadsheetName: ss.getName(),
    propertiesConfigured: {
      PDF_FOLDER_ID: Boolean(getProp_('PDF_FOLDER_ID', '')),
      TELEGRAM_BOT_TOKEN: Boolean(getProp_('TELEGRAM_BOT_TOKEN', '')),
      TELEGRAM_CHAT_ID: Boolean(getProp_('TELEGRAM_CHAT_ID', '')),
      SYNC_API_TOKEN: Boolean(getProp_('SYNC_API_TOKEN', '')),
      PASSWORD_SALT: Boolean(getProp_('PASSWORD_SALT', ''))
    },
    sheets: sheetStatus
  };
}

/**
 * รันรอบประสานงานประจำวันครบชุด (ซิงก์ผลตรวจสอบ -> ออก PDF ที่ค้างแบบกันซ้ำ -> แจ้งสรุปงานค้างทาง Telegram)
 */
function runDailyOrchestrationRoutine() {
  const fnName = 'runDailyOrchestrationRoutine';
  try {
    const syncRes = syncPendingTasksWithInspectionResults();
    const pdfRes = batchGenerateYear70ApprovalPdfs(20);
    const alertRes = sendDailyPendingSummaryToTelegram();

    logEvent_('INFO', fnName, 'รันรอบประสานงานประจำวันเสร็จสิ้น', {
      updatedPending: syncRes.updatedCount,
      pdfProcessed: pdfRes.processed || 0,
      pdfSkipped: pdfRes.skipped || 0,
      telegramStatus: alertRes.telegramStatus
    });

    return {
      ok: true,
      sync: syncRes,
      pdf: pdfRes,
      alert: alertRes
    };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}
