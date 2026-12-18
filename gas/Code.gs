/**
 * ============================================================================
 * PEA MRM & Meter Inspection Automation Backend (Google Apps Script)
 * รองรับเขตเวลา Asia/Bangkok และภาษาไทยสมบูรณ์
 *
 * โครงสร้างชีต (5 ชีต):
 *  1. Users             (A–E): Username | Password | FullName | Position | Role
 *  2. History           (A–R): Timestamp | Username | SignerName | PEAMeter | SixDigit | CA |
 *                              Installation | CustomerName | Address | Product | AmpSize |
 *                              Phase | Wire | Volt | DefectReason | PdfUrl | TelegramStatus | SyncStatus
 *  3. InspectionResults (A–J): Timestamp | CA | PEAMeter | SixDigit | Installation | CustomerName |
 *                              Status | Remark | Source | SyncedAt
 *  4. PendingTasks      (A–K): TaskID | CA | PEAMeter | SixDigit | CustomerName | Address |
 *                              DefectReason | Status | UpdatedAt | Detail | NotifiedAt
 *  5. Logs              (A–E): Timestamp | Level | FunctionName | Message | Detail
 *
 * Script Properties ที่ต้องตั้งค่า (Project Settings > Script Properties):
 *  - SPREADSHEET_ID      : รหัส Google Spreadsheet (เว้นว่างได้หาก Script ผูกกับไฟล์ชีตโดยตรง)
 *  - PDF_FOLDER_ID       : รหัสโฟลเดอร์ Google Drive สำหรับเก็บไฟล์ PDF ใบขออนุมัติ
 *  - TELEGRAM_BOT_TOKEN  : Token ของ Telegram Bot
 *  - TELEGRAM_CHAT_ID    : Chat ID / Group ID ที่รับแจ้งเตือน
 *  - SYNC_API_TOKEN      : รหัสลับสำหรับรับข้อมูลจาก Python MRM Bot ผ่าน doPost()
 *  - PASSWORD_SALT       : ค่า Salt สำหรับแฮชรหัสผ่านในชีต Users (แนะนำตั้งเป็นสตริงสุ่มยาวๆ)
 * ============================================================================
 */

const CONFIG = Object.freeze({
  TIMEZONE: 'Asia/Bangkok',
  DATE_TIME_FORMAT: 'yyyy-MM-dd HH:mm:ss',
  DATE_FORMAT: 'yyyy-MM-dd',
  USERS_SHEET_NAME: 'Users',
  HISTORY_SHEET_NAME: 'History',
  INSPECTION_SHEET_NAME: 'InspectionResults',
  PENDING_SHEET_NAME: 'PendingTasks',
  LOGS_SHEET_NAME: 'Logs',
  SESSION_TTL_SECONDS: 21600, // 6 ชั่วโมง
  COMPLETED_STATUS_KEYWORDS: ['เสร็จสิ้น', 'ดำเนินการแล้ว', 'ปิดงาน', 'พบข้อมูล', 'SUCCESS', 'DONE', 'COMPLETED'],
  DAILY_SYNC_HOUR: 8,
  DAILY_ALERT_HOUR: 8,
  DAILY_ALERT_MINUTE: 30
});

// ============================================================================
// 1. Property, Spreadsheet & Date/Time Utilities
// ============================================================================

function getProp_(key, fallback) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  return value !== null && value !== '' ? value : (fallback || '');
}

function getSpreadsheet_() {
  const ssId = getProp_('SPREADSHEET_ID', '');
  if (ssId) {
    return SpreadsheetApp.openById(ssId);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('กรุณาตั้งค่า Script Property ชื่อ SPREADSHEET_ID หรือผูก Script กับ Google Spreadsheet');
  }
  return active;
}

function nowBangkok_(format) {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, format || CONFIG.DATE_TIME_FORMAT);
}

function normalizeCode_(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function escapeHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// 2. Logging (Logs Sheet: A–E)
// ============================================================================

function logEvent_(level, functionName, message, detail) {
  try {
    const ss = getSpreadsheet_();
    let sheet = ss.getSheetByName(CONFIG.LOGS_SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(CONFIG.LOGS_SHEET_NAME);
      sheet.appendRow(['Timestamp', 'Level', 'FunctionName', 'Message', 'Detail']);
    }
    const detailStr = typeof detail === 'string'
      ? detail
      : (detail ? JSON.stringify(detail).slice(0, 4000) : '');
    sheet.appendRow([
      nowBangkok_(),
      String(level || 'INFO').toUpperCase(),
      String(functionName || ''),
      String(message || ''),
      detailStr
    ]);
  } catch (err) {
    console.error('[logEvent_ failed]', err);
  }
}

// ============================================================================
// 3. One-Click Spreadsheet Setup (รันฟังก์ชันนี้ครั้งแรกเพื่อสร้างชีตทั้ง 5 ชีต)
// ============================================================================

function setupSpreadsheet() {
  const ss = getSpreadsheet_();
  const schemas = [
    {
      name: CONFIG.USERS_SHEET_NAME,
      headers: ['Username', 'Password', 'FullName', 'Position', 'Role'],
      widths: [160, 260, 220, 200, 120]
    },
    {
      name: CONFIG.HISTORY_SHEET_NAME,
      headers: [
        'Timestamp', 'Username', 'SignerName', 'PEAMeter', 'SixDigit', 'CA',
        'Installation', 'CustomerName', 'Address', 'Product', 'AmpSize',
        'Phase', 'Wire', 'Volt', 'DefectReason', 'PdfUrl', 'TelegramStatus', 'SyncStatus'
      ],
      widths: [160, 120, 180, 140, 110, 150, 140, 200, 280, 140, 100, 80, 80, 90, 220, 240, 140, 140]
    },
    {
      name: CONFIG.INSPECTION_SHEET_NAME,
      headers: [
        'Timestamp', 'CA', 'PEAMeter', 'SixDigit', 'Installation',
        'CustomerName', 'Status', 'Remark', 'Source', 'SyncedAt'
      ],
      widths: [160, 150, 140, 110, 140, 200, 160, 260, 150, 160]
    },
    {
      name: CONFIG.PENDING_SHEET_NAME,
      headers: [
        'TaskID', 'CA', 'PEAMeter', 'SixDigit', 'CustomerName',
        'Address', 'DefectReason', 'Status', 'UpdatedAt', 'Detail', 'NotifiedAt'
      ],
      widths: [160, 150, 140, 110, 200, 260, 220, 150, 160, 260, 160]
    },
    {
      name: CONFIG.LOGS_SHEET_NAME,
      headers: ['Timestamp', 'Level', 'FunctionName', 'Message', 'Detail'],
      widths: [160, 90, 210, 280, 380]
    }
  ];

  schemas.forEach(function (schema) {
    let sheet = ss.getSheetByName(schema.name);
    if (!sheet) {
      sheet = ss.insertSheet(schema.name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(schema.headers);
    } else {
      sheet.getRange(1, 1, 1, schema.headers.length).setValues([schema.headers]);
    }
    const headerRange = sheet.getRange(1, 1, 1, schema.headers.length);
    headerRange
      .setBackground('#74045F')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setHorizontalAlignment('center');
    sheet.setFrozenRows(1);

    schema.widths.forEach(function (w, idx) {
      sheet.setColumnWidth(idx + 1, w);
    });
  });

  // ตั้งค่าข้อความ (@) ให้คอลัมน์รหัสเพื่อรักษาเลข 0 นำหน้า
  const historySheet = ss.getSheetByName(CONFIG.HISTORY_SHEET_NAME);
  historySheet.getRange('D:G').setNumberFormat('@');
  const inspSheet = ss.getSheetByName(CONFIG.INSPECTION_SHEET_NAME);
  inspSheet.getRange('B:E').setNumberFormat('@');
  const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
  pendingSheet.getRange('B:D').setNumberFormat('@');

  // สร้างชีตเสริมสำหรับ Mobile Web Agent และ AppSheet Map View
  if (typeof setupMobileAgentSheets_ === 'function') {
    setupMobileAgentSheets_();
  }

  logEvent_('INFO', 'setupSpreadsheet', 'สร้างและตั้งค่าชีตทั้งหมดเรียบร้อยแล้ว', {
    sheets: schemas.map(function (s) { return s.name; })
  });
}

// ============================================================================
// 4. Authentication & User Management (Users Sheet: A–E)
// ============================================================================

function hashPassword_(plainPassword) {
  const salt = getProp_('PASSWORD_SALT', 'PEA_MRM_DEFAULT_SALT_CHANGE_ME');
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + ':' + String(plainPassword),
    Utilities.Charset.UTF_8
  );
  const hex = digest.map(function (byte) {
    const v = byte < 0 ? byte + 256 : byte;
    return ('0' + v.toString(16)).slice(-2);
  }).join('');
  return 'sha256:' + hex;
}

/**
 * ฟังก์ชันสำหรับแอดมินเพิ่มผู้ใช้ใหม่ (เก็บรหัสผ่านแบบแฮช SHA-256 อัตโนมัติ)
 * ตัวอย่างการเรียกใน Apps Script Editor:
 *   createUser('somchai', 'StrongPass@2026', 'นายสมชาย ใจดี', 'ช่างไฟฟ้า ระดับ 6', 'ADMIN');
 */
function createUser(username, plainPassword, fullName, position, role) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.USERS_SHEET_NAME);
  if (!sheet) throw new Error('ไม่พบชีต Users กรุณารัน setupSpreadsheet() ก่อน');

  const hashed = hashPassword_(plainPassword);
  sheet.appendRow([
    normalizeCode_(username),
    hashed,
    String(fullName || '').trim(),
    String(position || '').trim(),
    String(role || 'USER').trim().toUpperCase()
  ]);
  logEvent_('INFO', 'createUser', 'เพิ่มผู้ใช้งานใหม่สำเร็จ: ' + username, { role: role || 'USER' });
}

/**
 * ช่วยแปลงรหัสผ่าน Plaintext ที่กรอกไว้ในชีต Users ให้เป็น SHA-256 hash ทั้งหมดในคลิกเดียว
 */
function hashAllPlaintextPasswords() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.USERS_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return;

  const range = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5);
  const values = range.getValues();
  let updated = 0;

  for (let i = 0; i < values.length; i++) {
    const pw = String(values[i][1] || '');
    if (pw && pw.indexOf('sha256:') !== 0) {
      values[i][1] = hashPassword_(pw);
      updated++;
    }
  }
  if (updated > 0) {
    range.setValues(values);
    logEvent_('INFO', 'hashAllPlaintextPasswords', 'แปลงรหัสผ่านเป็น SHA-256 แล้ว ' + updated + ' บัญชี', '');
  }
}

function authenticateUser(username, password) {
  try {
    const userKey = normalizeCode_(username).toLowerCase();
    const passStr = String(password || '');
    if (!userKey || !passStr) {
      return { ok: false, error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' };
    }

    const ss = getSpreadsheet_();
    const sheet = ss.getSheetByName(CONFIG.USERS_SHEET_NAME);
    if (!sheet || sheet.getLastRow() < 2) {
      return { ok: false, error: 'ยังไม่มีข้อมูลผู้ใช้งานในชีต Users' };
    }

    const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
    const candidateHash = hashPassword_(passStr);

    for (let i = 0; i < rows.length; i++) {
      const rowUser = normalizeCode_(rows[i][0]);
      const storedPass = String(rows[i][1] || '');
      if (rowUser.toLowerCase() === userKey) {
        const isMatch = storedPass.indexOf('sha256:') === 0
          ? storedPass === candidateHash
          : storedPass === passStr;
        if (!isMatch) {
          logEvent_('WARN', 'authenticateUser', 'รหัสผ่านไม่ถูกต้องสำหรับผู้ใช้: ' + rowUser, '');
          return { ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
        }

        const sessionToken = Utilities.getUuid();
        const userProfile = {
          username: rowUser,
          fullName: String(rows[i][2] || rowUser),
          position: String(rows[i][3] || ''),
          role: String(rows[i][4] || 'USER').toUpperCase()
        };
        CacheService.getScriptCache().put(
          'SESSION_' + sessionToken,
          JSON.stringify(userProfile),
          CONFIG.SESSION_TTL_SECONDS
        );

        logEvent_('INFO', 'authenticateUser', 'เข้าสู่ระบบสำเร็จ: ' + rowUser, { role: userProfile.role });
        return { ok: true, token: sessionToken, user: userProfile };
      }
    }

    return { ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
  } catch (err) {
    logEvent_('ERROR', 'authenticateUser', err.message, err.stack || '');
    return { ok: false, error: 'เกิดข้อผิดพลาดในการตรวจสอบสิทธิ์: ' + err.message };
  }
}

function verifySession_(sessionToken) {
  if (!sessionToken) {
    throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  }
  const raw = CacheService.getScriptCache().get('SESSION_' + sessionToken);
  if (!raw) {
    throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  }
  return JSON.parse(raw);
}

function logoutUser(sessionToken) {
  if (sessionToken) {
    CacheService.getScriptCache().remove('SESSION_' + sessionToken);
  }
  return { ok: true };
}

// ============================================================================
// 5. Web App Entry Points (doGet / doPost)
// ============================================================================

function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  if (params.action) {
    const expectedToken = getProp_('SYNC_API_TOKEN', '');
    if (!expectedToken || params.token !== expectedToken) {
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }
    if (params.action === 'fetchScsQueue') {
      return jsonResponse_(fetchScsCloseQueue_(params.limit || 100, params.feeder || ''));
    }
    if (params.action === 'listAgentCases') {
      return jsonResponse_(listAgentCases_({ feeder: params.feeder || '' }));
    }
    return jsonResponse_({ ok: false, error: 'Unsupported action: ' + params.action });
  }
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('ระบบแจ้งมิเตอร์ชำรุดและติดตามงาน MRM — กฟภ.')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * รับข้อมูลผลตรวจสอบจาก Python MRM Bot (mrm_bot.py) ผ่าน HTTP POST (JSON)
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: 'Empty request body' });
    }
    const body = JSON.parse(e.postData.contents);
    const expectedToken = getProp_('SYNC_API_TOKEN', '');
    if (!expectedToken || body.token !== expectedToken) {
      logEvent_('WARN', 'doPost', 'ปฏิเสธคำขอเนื่องจาก SYNC_API_TOKEN ไม่ถูกต้อง', '');
      return jsonResponse_({ ok: false, error: 'Unauthorized' });
    }

    if (body.action === 'ping') {
      return jsonResponse_({ ok: true, app: 'PEA Meter Data 70', version: '4.0', serverTime: nowBangkok_() });
    }

    if (body.action === 'get_image_base64') {
      return jsonResponse_(getMeterImageBase64_(body));
    }

    if (body.action === 'importScsExcel') {
      return jsonResponse_(importScsExcelRecords_(Array.isArray(body.records) ? body.records : []));
    }

    if (body.action === 'queueScsClose') {
      return jsonResponse_(queueScsBotCommand_(body.record || {}, 'SCS_AUTO_CLOSE'));
    }

    if (body.action === 'queueOpenScs') {
      return jsonResponse_(queueScsBotCommand_(body.record || {}, 'SCS_OPEN_NEW'));
    }

    if (body.action === 'pollBotQueue') {
      return jsonResponse_(pollBotQueue_());
    }

    if (body.action === 'updateBotQueueStatus') {
      return jsonResponse_(updateBotQueueStatus_(body));
    }

    if (body.action === 'healthCheck') {
      return jsonResponse_(getSystemHealthStatus_());
    }

    if (body.action === 'syncInspectionResults') {
      const records = Array.isArray(body.records) ? body.records : [];
      const inserted = appendInspectionResults_(records, body.source || 'mrm_bot');
      const syncResult = syncPendingTasksWithInspectionResults();
      return jsonResponse_({
        ok: true,
        inserted: inserted,
        updatedPending: syncResult.updatedCount
      });
    }

    if (body.action === 'fetchScsQueue') {
      return jsonResponse_(fetchScsCloseQueue_(body.limit || 100, body.feeder || ''));
    }

    if (body.action === 'markScsClosed') {
      const records = Array.isArray(body.records) ? body.records : [];
      return jsonResponse_(markScsClosedRecords_(records));
    }

    if (body.action === 'batchGenerateApprovalPdfs') {
      return jsonResponse_(batchGenerateYear70ApprovalPdfs(body.maxPerRun || 20));
    }

    if (body.action === 'listAgentCases') {
      return jsonResponse_(listAgentCases_(body.filters || {}));
    }

    if (body.action === 'upsertAgentCases') {
      return jsonResponse_(upsertAgentCases_(Array.isArray(body.records) ? body.records : []));
    }

    if (body.action === 'import_ucube_reports') {
      return jsonResponse_(importUcubeReports_(Array.isArray(body.records) ? body.records : []));
    }

    if (body.action === 'submitDecision') {
      return jsonResponse_(submitCaseDecision_(body));
    }

    if (body.action === 'submitFieldInspection') {
      return jsonResponse_(submitFieldInspectionResult_(body));
    }

    if (body.action === 'syncAppSheetResults') {
      return jsonResponse_(syncAppSheetFieldResultsToMaster());
    }

    if (body.action === 'enqueueAgentCommand') {
      return jsonResponse_(enqueueAgentCommand_(body));
    }

    if (body.action === 'pollAgentCommands') {
      return jsonResponse_(pollQueuedAgentCommands_(body.workerId || ''));
    }

    if (body.action === 'updateAgentCommandStatus') {
      return jsonResponse_(updateAgentCommandStatus_(body));
    }

    return jsonResponse_({ ok: false, error: 'Unsupported action: ' + body.action });
  } catch (err) {
    logEvent_('ERROR', 'doPost', err.message, err.stack || '');
    return jsonResponse_({ ok: false, error: err.message });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function appendInspectionResults_(records, sourceName) {
  if (!records.length) return 0;
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.INSPECTION_SHEET_NAME);
  if (!sheet) throw new Error('ไม่พบชีต ' + CONFIG.INSPECTION_SHEET_NAME);

  const syncedAt = nowBangkok_();
  const rows = records.map(function (r) {
    return [
      r.timestamp || syncedAt,
      normalizeCode_(r.ca),
      normalizeCode_(r.peaMeter),
      normalizeCode_(r.sixDigit),
      normalizeCode_(r.installation),
      String(r.customerName || ''),
      String(r.status || ''),
      String(r.remark || ''),
      String(sourceName || 'mrm_bot'),
      syncedAt
    ];
  });

  const startRow = sheet.getLastRow() + 1;
  const targetRange = sheet.getRange(startRow, 1, rows.length, rows[0].length);
  sheet.getRange(startRow, 2, rows.length, 4).setNumberFormat('@');
  targetRange.setValues(rows);

  logEvent_('INFO', 'appendInspectionResults_', 'นำเข้าผลตรวจสอบ ' + rows.length + ' รายการ', { source: sourceName });
  return rows.length;
}

// ============================================================================
// 6. Defect Report Submission -> PDF + Telegram + History + PendingTasks
// ============================================================================

function submitDefectReport(sessionToken, formData) {
  try {
    const user = verifySession_(sessionToken);
    const ts = nowBangkok_();

    const clean = {
      ca: normalizeCode_(formData.ca),
      peaMeter: normalizeCode_(formData.peaMeter),
      sixDigit: normalizeCode_(formData.sixDigit),
      installation: normalizeCode_(formData.installation),
      customerName: String(formData.customerName || '').trim(),
      address: String(formData.address || '').trim(),
      product: String(formData.product || '').trim(),
      ampSize: String(formData.ampSize || '').trim(),
      phase: String(formData.phase || '').trim(),
      wire: String(formData.wire || '').trim(),
      volt: String(formData.volt || '').trim(),
      defectReason: String(formData.defectReason || '').trim(),
      signerName: String(formData.signerName || user.fullName).trim()
    };

    if (!clean.ca || !clean.peaMeter || !clean.defectReason) {
      return { ok: false, error: 'กรุณากรอกหมายเลข CA, รหัส PEA มิเตอร์ และสาเหตุการชำรุดให้ครบถ้วน' };
    }

    // 1) สร้างไฟล์ PDF ใบขออนุมัติเปลี่ยนมิเตอร์ชำรุด
    const pdfUrl = generateDefectApprovalPdf_(clean, user, ts);

    // 2) ส่งแจ้งเตือน Telegram
    const telegramMsg = [
      '⚡ แจ้งมิเตอร์ชำรุด / ขอเปลี่ยนมิเตอร์ (กฟภ.)',
      '--------------------------------',
      '🕒 วันที่แจ้ง: ' + ts + ' (Asia/Bangkok)',
      '👤 ผู้แจ้ง: ' + user.fullName + (user.position ? ' (' + user.position + ')' : ''),
      '🔢 CA: ' + clean.ca,
      '📟 PEA มิเตอร์: ' + clean.peaMeter + (clean.sixDigit ? ' (6 หลัก: ' + clean.sixDigit + ')' : ''),
      '🏠 ผู้ใช้ไฟ: ' + (clean.customerName || '-'),
      '📍 ที่อยู่: ' + (clean.address || '-'),
      '🔧 มิเตอร์: ' + [clean.product, clean.ampSize, clean.phase, clean.wire, clean.volt].filter(Boolean).join(' / '),
      '⚠️ สาเหตุชำรุด: ' + clean.defectReason,
      '📄 ใบขออนุมัติ PDF: ' + (pdfUrl || 'ไม่ได้ตั้งค่า PDF_FOLDER_ID')
    ].join('\n');

    const telegramStatus = sendTelegramMessage_(telegramMsg);

    // 3) บันทึกลงชีต History (คอลัมน์ A–R)
    const ss = getSpreadsheet_();
    const historySheet = ss.getSheetByName(CONFIG.HISTORY_SHEET_NAME);
    if (!historySheet) throw new Error('ไม่พบชีต ' + CONFIG.HISTORY_SHEET_NAME);

    const historyRow = [
      ts,
      user.username,
      clean.signerName,
      clean.peaMeter,
      clean.sixDigit,
      clean.ca,
      clean.installation,
      clean.customerName,
      clean.address,
      clean.product,
      clean.ampSize,
      clean.phase,
      clean.wire,
      clean.volt,
      clean.defectReason,
      pdfUrl,
      telegramStatus,
      'รอดำเนินการ'
    ];
    const nextHistRow = historySheet.getLastRow() + 1;
    historySheet.getRange(nextHistRow, 4, 1, 4).setNumberFormat('@');
    historySheet.getRange(nextHistRow, 1, 1, historyRow.length).setValues([historyRow]);

    // 4) เพิ่มรายการลงชีต PendingTasks
    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    if (pendingSheet) {
      const taskId = 'PEA-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMddHHmmss');
      const nextPendRow = pendingSheet.getLastRow() + 1;
      pendingSheet.getRange(nextPendRow, 2, 1, 3).setNumberFormat('@');
      pendingSheet.getRange(nextPendRow, 1, 1, 11).setValues([[
        taskId,
        clean.ca,
        clean.peaMeter,
        clean.sixDigit,
        clean.customerName,
        clean.address,
        clean.defectReason,
        'รอดำเนินการ',
        ts,
        'สร้างรายการแจ้งมิเตอร์ชำรุดโดย ' + user.fullName,
        telegramStatus === 'SENT' ? ts : ''
      ]]);
    }

    logEvent_('INFO', 'submitDefectReport', 'บันทึกแจ้งมิเตอร์ชำรุดสำเร็จ CA: ' + clean.ca, {
      peaMeter: clean.peaMeter,
      telegramStatus: telegramStatus,
      pdfUrl: pdfUrl
    });

    return {
      ok: true,
      timestamp: ts,
      pdfUrl: pdfUrl,
      telegramStatus: telegramStatus
    };
  } catch (err) {
    logEvent_('ERROR', 'submitDefectReport', err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

function generateDefectApprovalPdf_(data, user, timestamp) {
  const folderId = getProp_('PDF_FOLDER_ID', '');
  if (!folderId) {
    return '';
  }
  const html = [
    '<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><style>',
    'body { font-family: "Sarabun", "TH Sarabun New", Arial, sans-serif; font-size: 14px; color: #111; line-height: 1.6; padding: 24px; }',
    'h1 { font-size: 20px; color: #74045F; text-align: center; margin-bottom: 4px; }',
    '.sub { text-align: center; color: #555; margin-bottom: 20px; }',
    'table { width: 100%; border-collapse: collapse; margin-top: 12px; }',
    'th, td { border: 1px solid #bbb; padding: 8px 10px; text-align: left; }',
    'th { width: 32%; background: #f7f2f6; }',
    '.sign { margin-top: 40px; text-align: right; }',
    '</style></head><body>',
    '<h1>บันทึกขออนุมัติเปลี่ยนมิเตอร์ชำรุด</h1>',
    '<div class="sub">การไฟฟ้าส่วนภูมิภาค (PEA) — วันที่ ' + escapeHtml_(timestamp) + ' (Asia/Bangkok)</div>',
    '<table>',
    '<tr><th>หมายเลขผู้ใช้ไฟ (CA)</th><td>' + escapeHtml_(data.ca) + '</td></tr>',
    '<tr><th>รหัส PEA มิเตอร์ / 6 หลัก</th><td>' + escapeHtml_(data.peaMeter) + ' / ' + escapeHtml_(data.sixDigit || '-') + '</td></tr>',
    '<tr><th>หมายเลขติดตั้ง (Installation)</th><td>' + escapeHtml_(data.installation || '-') + '</td></tr>',
    '<tr><th>ชื่อผู้ใช้ไฟ</th><td>' + escapeHtml_(data.customerName || '-') + '</td></tr>',
    '<tr><th>ที่อยู่ / สถานที่ใช้ไฟ</th><td>' + escapeHtml_(data.address || '-') + '</td></tr>',
    '<tr><th>ข้อมูลมิเตอร์ (ยี่ห้อ/แอมป์/เฟส/สาย/โวลต์)</th><td>' + escapeHtml_([data.product, data.ampSize, data.phase, data.wire, data.volt].filter(Boolean).join(' | ') || '-') + '</td></tr>',
    '<tr><th>สาเหตุการชำรุด</th><td>' + escapeHtml_(data.defectReason) + '</td></tr>',
    '</table>',
    '<div class="sign">',
    '<p>ลงชื่อ .................................................... ผู้รายงาน</p>',
    '<p>(' + escapeHtml_(data.signerName || user.fullName) + ')</p>',
    '<p>' + escapeHtml_(user.position || 'เจ้าหน้าที่การไฟฟ้าส่วนภูมิภาค') + '</p>',
    '</div></body></html>'
  ].join('');

  const fileName = 'PEA_Defect_' + data.ca + '_' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd_HHmmss') + '.pdf';
  const pdfBlob = Utilities.newBlob(html, 'text/html', fileName).getAs('application/pdf');
  const folder = DriveApp.getFolderById(folderId);
  const file = folder.createFile(pdfBlob);
  return file.getUrl();
}

// ============================================================================
// 7. Sync PendingTasks <-> InspectionResults & Daily Telegram Summary
// ============================================================================

function syncPendingTasksWithInspectionResults() {
  const fnName = 'syncPendingTasksWithInspectionResults';
  try {
    const ss = getSpreadsheet_();
    const inspSheet = ss.getSheetByName(CONFIG.INSPECTION_SHEET_NAME);
    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    if (!inspSheet || !pendingSheet) {
      throw new Error('ไม่พบชีต InspectionResults หรือ PendingTasks');
    }

    const inspLastRow = inspSheet.getLastRow();
    const pendingLastRow = pendingSheet.getLastRow();
    if (inspLastRow < 2 || pendingLastRow < 2) {
      return { ok: true, updatedCount: 0, message: 'ไม่มีข้อมูลเพียงพอสำหรับการซิงก์' };
    }

    // สร้างดัชนีผลตรวจสอบล่าสุดตาม CA, PEAMeter และ SixDigit
    const inspValues = inspSheet.getRange(2, 1, inspLastRow - 1, 10).getValues();
    const lookup = {};
    for (let i = 0; i < inspValues.length; i++) {
      const row = inspValues[i];
      const entry = {
        timestamp: String(row[0] || ''),
        ca: normalizeCode_(row[1]),
        peaMeter: normalizeCode_(row[2]),
        sixDigit: normalizeCode_(row[3]),
        status: String(row[6] || '').trim(),
        remark: String(row[7] || '').trim()
      };
      if (entry.ca) lookup['CA:' + entry.ca] = entry;
      if (entry.peaMeter) lookup['PEA:' + entry.peaMeter] = entry;
      if (entry.sixDigit) lookup['SIX:' + entry.sixDigit] = entry;
    }

    const pendingRange = pendingSheet.getRange(2, 1, pendingLastRow - 1, 11);
    const pendingValues = pendingRange.getValues();
    const nowStr = nowBangkok_();
    let updatedCount = 0;

    for (let i = 0; i < pendingValues.length; i++) {
      const ca = normalizeCode_(pendingValues[i][1]);
      const pea = normalizeCode_(pendingValues[i][2]);
      const six = normalizeCode_(pendingValues[i][3]);
      const currentStatus = String(pendingValues[i][7] || '').trim();

      const matched = (ca && lookup['CA:' + ca]) ||
        (pea && lookup['PEA:' + pea]) ||
        (six && lookup['SIX:' + six]) ||
        null;

      if (matched && matched.status && matched.status !== currentStatus) {
        pendingValues[i][7] = matched.status;
        pendingValues[i][8] = nowStr;
        pendingValues[i][9] = matched.remark
          ? ('ซิงก์จาก MRM: ' + matched.remark)
          : ('อัปเดตสถานะจากผลตรวจสอบ (' + matched.timestamp + ')');
        updatedCount++;
      }
    }

    if (updatedCount > 0) {
      pendingRange.setValues(pendingValues);
    }

    logEvent_('INFO', fnName, 'ซิงก์สถานะงานค้างเสร็จสิ้น อัปเดต ' + updatedCount + ' รายการ', '');
    return { ok: true, updatedCount: updatedCount, syncedAt: nowStr };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, updatedCount: 0, error: err.message };
  }
}

function sendDailyPendingSummaryToTelegram() {
  const fnName = 'sendDailyPendingSummaryToTelegram';
  try {
    syncPendingTasksWithInspectionResults();

    const ss = getSpreadsheet_();
    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    if (!pendingSheet || pendingSheet.getLastRow() < 2) {
      return { ok: true, pendingCount: 0, telegramStatus: 'NO_TASKS' };
    }

    const values = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, 11).getValues();
    const openTasks = values.filter(function (row) {
      const status = String(row[7] || '').trim();
      return !CONFIG.COMPLETED_STATUS_KEYWORDS.some(function (kw) {
        return status.toLowerCase().indexOf(kw.toLowerCase()) !== -1;
      });
    });

    const todayStr = nowBangkok_();
    const headerLines = [
      '📌 สรุปงานค้างตรวจสอบ/เปลี่ยนมิเตอร์ประจำวัน (กฟภ.)',
      '🕒 เวลา: ' + todayStr + ' (Asia/Bangkok)',
      '📋 งานค้างคงเหลือ: ' + openTasks.length + ' รายการ',
      '--------------------------------'
    ];

    if (openTasks.length === 0) {
      headerLines.push('✅ ไม่มีงานค้างคงเหลือในวันนี้');
    } else {
      const previewLimit = Math.min(openTasks.length, 15);
      for (let i = 0; i < previewLimit; i++) {
        const t = openTasks[i];
        headerLines.push(
          (i + 1) + '. CA: ' + t[1] + ' | PEA: ' + (t[2] || '-') + ' | ' + (t[4] || '-') + ' [' + (t[7] || 'รอดำเนินการ') + ']'
        );
      }
      if (openTasks.length > previewLimit) {
        headerLines.push('... และอีก ' + (openTasks.length - previewLimit) + ' รายการ (ดูทั้งหมดในชีต PendingTasks)');
      }
    }

    const telegramStatus = sendTelegramMessage_(headerLines.join('\n'));
    logEvent_('INFO', fnName, 'ส่งสรุปงานค้างรายวันเข้า Telegram: ' + telegramStatus, {
      openCount: openTasks.length
    });
    return { ok: true, pendingCount: openTasks.length, telegramStatus: telegramStatus };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

function sendTelegramMessage_(text) {
  const token = getProp_('TELEGRAM_BOT_TOKEN', '');
  const chatId = getProp_('TELEGRAM_CHAT_ID', '');
  if (!token || !chatId) {
    return 'SKIPPED';
  }
  try {
    const url = 'https://api.telegram.org/bot' + token + '/sendMessage';
    const resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        chat_id: chatId,
        text: String(text || '').slice(0, 4000)
      }),
      muteHttpExceptions: true
    });
    const code = resp.getResponseCode();
    if (code >= 200 && code < 300) {
      return 'SENT';
    }
    logEvent_('ERROR', 'sendTelegramMessage_', 'Telegram HTTP ' + code, resp.getContentText());
    return 'FAILED_' + code;
  } catch (err) {
    logEvent_('ERROR', 'sendTelegramMessage_', err.message, '');
    return 'ERROR';
  }
}

// ============================================================================
// 8. Dashboard & Manual Trigger Wrappers for Web App
// ============================================================================

function getDashboardData(sessionToken) {
  try {
    verifySession_(sessionToken);
    const ss = getSpreadsheet_();

    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    const historySheet = ss.getSheetByName(CONFIG.HISTORY_SHEET_NAME);

    let pendingTasks = [];
    if (pendingSheet && pendingSheet.getLastRow() >= 2) {
      const pRows = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, 11).getValues();
      pendingTasks = pRows.reverse().slice(0, 100).map(function (r) {
        return {
          taskId: String(r[0] || ''),
          ca: String(r[1] || ''),
          peaMeter: String(r[2] || ''),
          sixDigit: String(r[3] || ''),
          customerName: String(r[4] || ''),
          defectReason: String(r[6] || ''),
          status: String(r[7] || ''),
          updatedAt: String(r[8] || ''),
          detail: String(r[9] || '')
        };
      });
    }

    let recentHistory = [];
    if (historySheet && historySheet.getLastRow() >= 2) {
      const hRows = historySheet.getRange(2, 1, historySheet.getLastRow() - 1, 18).getValues();
      recentHistory = hRows.reverse().slice(0, 50).map(function (r) {
        return {
          timestamp: String(r[0] || ''),
          username: String(r[1] || ''),
          signerName: String(r[2] || ''),
          peaMeter: String(r[3] || ''),
          sixDigit: String(r[4] || ''),
          ca: String(r[5] || ''),
          customerName: String(r[7] || ''),
          defectReason: String(r[14] || ''),
          pdfUrl: String(r[15] || ''),
          telegramStatus: String(r[16] || '')
        };
      });
    }

    return { ok: true, pendingTasks: pendingTasks, recentHistory: recentHistory };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function triggerManualSync(sessionToken) {
  try {
    verifySession_(sessionToken);
    return syncPendingTasksWithInspectionResults();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function triggerDailyPendingAlert(sessionToken) {
  try {
    verifySession_(sessionToken);
    return sendDailyPendingSummaryToTelegram();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ============================================================================
// 9. Daily Time-Driven Triggers (Asia/Bangkok)
// ============================================================================

function installDailyTriggers() {
  removeAllTriggers();

  ScriptApp.newTrigger('syncPendingTasksWithInspectionResults')
    .timeBased()
    .inTimezone(CONFIG.TIMEZONE)
    .everyDays(1)
    .atHour(CONFIG.DAILY_SYNC_HOUR)
    .create();

  ScriptApp.newTrigger('sendDailyPendingSummaryToTelegram')
    .timeBased()
    .inTimezone(CONFIG.TIMEZONE)
    .everyDays(1)
    .atHour(CONFIG.DAILY_ALERT_HOUR)
    .nearMinute(CONFIG.DAILY_ALERT_MINUTE)
    .create();

  logEvent_('INFO', 'installDailyTriggers', 'ติดตั้ง Trigger รายวันสำเร็จ (Asia/Bangkok)', '');
}

function removeAllTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
}

function importScsExcelRecords_(records) {
  if (!records.length) return { ok: true, inserted: 0, updated: 0 };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const masterPhotos = getMasterMeterPhotosByPea_();
    const normalized = records.map(function (record) {
      const item = Object.assign({}, record);
      item.peaMeter = String(item.peaMeter || '').trim().replace(/^00+/, '');
      item.ca = String(item.ca || '').trim();
      item.sixDigit = String(item.sixDigit || '').trim();
      item.finalSource = 'SCS_CH1_EXCEL';
      item.sourceChannel = 'SCS_CH1_EXCEL';
      const importedPhotos = Array.isArray(item.meterPhotoUrls)
        ? item.meterPhotoUrls.filter(Boolean)
        : (item.meterPhotoUrl ? [item.meterPhotoUrl] : []);
      const sheetPhotos = masterPhotos[item.peaMeter] || [];
      item.meterPhotoUrls = Array.from(new Set(importedPhotos.concat(sheetPhotos).map(resolveAppSheetPhotoUrl_)));
      item.meterPhotoUrl = JSON.stringify(item.meterPhotoUrls);
      return item;
    }).filter(function (record) { return record.peaMeter; });
    const result = upsertAgentCases_(normalized);
    return Object.assign({ ok: true, source: 'SCS_CH1_EXCEL' }, result);
  } finally {
    lock.releaseLock();
  }
}

function getMasterMeterPhotosByPea_() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName('ข้อมูลมิเตอร์ งานปี 70 (ใหม่)') ||
    ss.getSheetByName('ข้อมูลมิเตอร์');
  const photosByPea = {};
  if (!sheet || sheet.getLastRow() < 2) return photosByPea;

  const rowCount = sheet.getLastRow() - 1;
  const peaValues = sheet.getRange(2, 1, rowCount, 1).getDisplayValues();
  const photoRange = sheet.getRange(2, 7, rowCount, 3);
  const photoValues = photoRange.getDisplayValues();
  const photoFormulas = photoRange.getFormulas();
  for (let i = 0; i < rowCount; i++) {
    const peaMeter = String(peaValues[i][0] || '').trim().replace(/^00+/, '');
    if (!peaMeter) continue;
    const photos = [0, 1, 2].map(function (col) {
      const displayed = String(photoValues[i][col] || '').trim();
      const formula = String((photoFormulas[i] || [])[col] || '');
      const formulaUrl = formula.match(/https?:\/\/[^"')]+/i);
      const image = displayed || (formulaUrl ? formulaUrl[0] : '');
      return image ? resolveAppSheetPhotoUrl_(image) : '';
    }).filter(Boolean);
    if (photos.length) photosByPea[peaMeter] = photos;
  }
  return photosByPea;
}

function resolveAppSheetPhotoUrl_(value) {
  const text = String(value || '').trim();
  if (!text || /^(https?:|data:)/i.test(text) || extractDriveFileId_(text)) return text;
  const folderId = getProp_('METER_PHOTO_FOLDER_ID', getProp_('PHOTO_FOLDER_ID', ''));
  if (!folderId) return text;
  const fileName = text.split(/[\\/]/).pop();
  const files = DriveApp.getFolderById(folderId).getFilesByName(fileName);
  return files.hasNext()
    ? 'https://drive.google.com/file/d/' + files.next().getId() + '/view'
    : text;
}

function queueScsBotCommand_(record, command) {
  const peaMeter = String(record.peaMeter || '').trim().replace(/^00+/, '');
  if (!peaMeter) return { ok: false, error: 'ต้องระบุหมายเลข PEA มิเตอร์' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = getSpreadsheet_();
    const master = ss.getSheetByName('ข้อมูลมิเตอร์ งานปี 70 (ใหม่)') ||
      ss.getSheetByName('ข้อมูลมิเตอร์');
    if (command === 'SCS_AUTO_CLOSE' && master && master.getLastRow() > 1) {
      const last = master.getLastRow();
      const peaValues = master.getRange(2, 1, last - 1, 1).getDisplayValues();
      const statusValues = master.getRange(2, 14, last - 1, 1).getDisplayValues();
      for (let i = 0; i < peaValues.length; i++) {
        if (String(peaValues[i][0] || '').trim().replace(/^00+/, '') === peaMeter &&
            String(statusValues[i][0] || '').indexOf('[SCS:') !== -1) {
          return { ok: true, skipped: true, reason: 'รายการนี้มีแท็ก SCS แล้ว' };
        }
      }
    }

    const agentSheet = getSpreadsheet_().getSheetByName(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME);
    if (command === 'SCS_AUTO_CLOSE' && agentSheet && agentSheet.getLastRow() > 1) {
      const agentRows = agentSheet.getRange(2, 1, agentSheet.getLastRow() - 1, AGENT_CASES_HEADERS.length).getValues();
      const caseId = String(record.caseId || '');
      for (let i = 0; i < agentRows.length; i++) {
        const row = agentRows[i];
        if ((caseId && String(row[0] || '') === caseId) ||
            String(row[4] || '').replace(/^00+/, '') === peaMeter) {
          if (String(row[35] || '').toUpperCase() === 'CLOSED') {
            return { ok: true, skipped: true, reason: 'รายการนี้ปิดงานใน AgentCases แล้ว' };
          }
          const now = nowBangkok_();
          const decision = String(record.decision || row[29] || 'NORMAL');
          const replacementNo = decision === 'DEFECTIVE'
            ? String(row[33] || 'REP-' + peaMeter.slice(-6))
            : String(row[33] || '');
          agentSheet.getRange(i + 2, 30, 1, 8).setValues([[
            decision,
            String(record.requestedBy || row[30] || ''),
            now,
            String(record.note || row[32] || ''),
            replacementNo,
            String(row[34] || ''),
            'QUEUED',
            String(record.scsTicketId || row[36] || '')
          ]]);
          break;
        }
      }
    }

    const sheet = ss.getSheetByName('BotQueue') || ss.insertSheet('BotQueue');
    const required = ['CreatedAt', 'Command', 'Argument', 'ChatId', 'Status', 'CompletedAt'];
    let lastCol = Math.max(sheet.getLastColumn(), required.length);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, required.length).setValues([required]);
      lastCol = required.length;
    }
    let headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    const index = {};
    headers.forEach(function (header, col) {
      if (header) index[String(header).trim().toLowerCase()] = col;
    });
    required.forEach(function (header) {
      const key = header.toLowerCase();
      if (index[key] === undefined) {
        lastCol++;
        sheet.getRange(1, lastCol).setValue(header);
        index[key] = lastCol - 1;
      }
    });
    headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];

    if (command === 'SCS_AUTO_CLOSE' && sheet.getLastRow() > 1) {
      const argsCol = index.argument + 1;
      const commandCol = index.command + 1;
      const statusCol = index.status + 1;
      const count = sheet.getLastRow() - 1;
      const commands = sheet.getRange(2, commandCol, count, 1).getDisplayValues();
      const arguments_ = sheet.getRange(2, argsCol, count, 1).getDisplayValues();
      const statuses = sheet.getRange(2, statusCol, count, 1).getDisplayValues();
      for (let i = 0; i < count; i++) {
        if (commands[i][0] === command && statuses[i][0] !== 'DONE' &&
            String(arguments_[i][0] || '').indexOf('"peaMeter":"' + peaMeter + '"') !== -1) {
          return { ok: true, queued: true, duplicate: true, peaMeter: peaMeter };
        }
      }
    }

    const queueId = 'SCSQ-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') +
      '-' + Math.floor(Math.random() * 9000 + 1000);
    const payload = Object.assign({}, record, { peaMeter: peaMeter, queueId: queueId });
    const row = new Array(lastCol).fill('');
    row[index.createdat] = nowBangkok_();
    row[index.command] = command;
    row[index.argument] = JSON.stringify(payload);
    row[index.status] = 'QUEUED';
    const nextRow = sheet.getLastRow() + 1;
    sheet.getRange(nextRow, index.argument + 1).setNumberFormat('@');
    sheet.getRange(nextRow, 1, 1, row.length).setValues([row]);
    return { ok: true, queued: true, queueId: queueId, status: 'QUEUED', peaMeter: peaMeter };
  } finally {
    lock.releaseLock();
  }
}

function pollBotQueue_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getSpreadsheet_().getSheetByName('BotQueue');
    if (!sheet || sheet.getLastRow() < 2) return { ok: true, command: null };
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const columns = {};
    headers.forEach(function (header, index) { columns[String(header).trim().toLowerCase()] = index + 1; });
    ['command', 'argument', 'status'].forEach(function (header) {
      if (!columns[header]) throw new Error('BotQueue ขาดหัวคอลัมน์ ' + header);
    });
    const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][columns.status - 1] || '').toUpperCase() !== 'QUEUED') continue;
      let payload = {};
      try { payload = JSON.parse(String(values[i][columns.argument - 1] || '{}')); } catch (e) {
        throw new Error('BotQueue แถว ' + (i + 2) + ' มี Argument JSON ไม่ถูกต้อง');
      }
      sheet.getRange(i + 2, columns.status).setValue('RUNNING');
      return {
        ok: true,
        command: String(values[i][columns.command - 1] || ''),
        payload: payload,
        rowNumber: i + 2,
        queueId: String(payload.queueId || '')
      };
    }
    return { ok: true, command: null };
  } finally {
    lock.releaseLock();
  }
}

function updateBotQueueStatus_(body) {
  const status = String(body.status || '').toUpperCase();
  if (!['DONE', 'ERROR', 'WAITING_OPERATOR'].includes(status)) {
    return { ok: false, error: 'สถานะ BotQueue ไม่ถูกต้อง' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getSpreadsheet_().getSheetByName('BotQueue');
    if (!sheet || !body.rowNumber || body.rowNumber < 2 || body.rowNumber > sheet.getLastRow()) {
      return { ok: false, error: 'ไม่พบแถว BotQueue' };
    }
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const columns = {};
    headers.forEach(function (header, index) { columns[String(header).trim().toLowerCase()] = index + 1; });
    if (!columns.status) throw new Error('BotQueue ขาดหัวคอลัมน์ Status');
    sheet.getRange(Number(body.rowNumber), columns.status).setValue(status);
    if (columns.completedat && status !== 'WAITING_OPERATOR') {
      sheet.getRange(Number(body.rowNumber), columns.completedat).setValue(nowBangkok_());
    }
  } finally {
    lock.releaseLock();
  }
  if (status === 'DONE' && body.command === 'SCS_AUTO_CLOSE') {
    const closed = markScsClosedRecords_([{
      ca: body.record && body.record.ca,
      peaMeter: body.record && body.record.peaMeter,
      ticketId: body.record && body.record.scsTicketId,
      status: 'ปิดงานแล้ว',
      timestamp: nowBangkok_()
    }]);
    if (!closed.ok) {
      const errorLock = LockService.getScriptLock();
      errorLock.waitLock(10000);
      try {
        const sheet = getSpreadsheet_().getSheetByName('BotQueue');
        if (sheet) {
          const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
            .map(function (header) { return String(header).trim().toLowerCase(); });
          const statusCol = headers.indexOf('status') + 1;
          const completedCol = headers.indexOf('completedat') + 1;
          if (statusCol > 0) sheet.getRange(Number(body.rowNumber), statusCol).setValue('ERROR');
          if (completedCol > 0) sheet.getRange(Number(body.rowNumber), completedCol).setValue(nowBangkok_());
        }
      } finally {
        errorLock.releaseLock();
      }
      return closed;
    }
  }
  return { ok: true, status: status };
}

function extractDriveFileId_(value) {
  const text = String(value || '');
  const match = text.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    text.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    text.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/) ||
    ( /^[a-zA-Z0-9_-]{10,}$/.test(text) ? [text, text] : null );
  return match ? match[1] : '';
}

function getMeterImageBase64_(request) {
  const folderId = getProp_('METER_PHOTO_FOLDER_ID', getProp_('PHOTO_FOLDER_ID', ''));
  if (!folderId) return { ok: false, error: 'กรุณาตั้งค่า Script Property METER_PHOTO_FOLDER_ID' };
  const folder = DriveApp.getFolderById(folderId);
  const requestedId = extractDriveFileId_(request.fileId || request.url);
  let file = null;
  if (requestedId) {
    const candidate = DriveApp.getFileById(requestedId);
    const parents = candidate.getParents();
    while (parents.hasNext()) {
      if (parents.next().getId() === folderId) {
        file = candidate;
        break;
      }
    }
  } else {
    let fileName = String(request.fileName || request.url || '').split(/[\\/]/).pop().split('?')[0];
    try { fileName = decodeURIComponent(fileName); } catch (e) {}
    if (!fileName) return { ok: false, error: 'ต้องระบุ fileId หรือ fileName' };
    const files = folder.getFilesByName(fileName);
    if (files.hasNext()) file = files.next();
  }
  if (!file) return { ok: false, error: 'ไม่พบรูปภาพในโฟลเดอร์ที่กำหนด' };
  if (file.getSize() > 5 * 1024 * 1024) return { ok: false, error: 'ไฟล์รูปใหญ่เกิน 5 MB สำหรับส่งผ่าน GAS' };
  const blob = file.getBlob();
  const contentType = blob.getContentType() || 'image/jpeg';
  return {
    ok: true,
    fileId: file.getId(),
    contentType: contentType,
    dataUrl: 'data:' + contentType + ';base64,' + Utilities.base64Encode(blob.getBytes())
  };
}
