/**
 * PEA Meter Data 70 - Google Apps Script Backend v3.5
 * Timezone: Asia/Bangkok
 *
 * Deploy this file as the GAS Web App backend. Keep G (7), H (8), I (9)
 * of "ข้อมูลมิเตอร์" read-only.
 */

const V35_CONFIG = Object.freeze({
  VERSION: 'v3.5',
  TIMEZONE: 'Asia/Bangkok',
  MASTER_SHEET: 'ข้อมูลมิเตอร์',
  MASTER_HEADERS: [
    'PEA', 'ขนาดมิเตอร์', 'สถานะปัญหา', 'วันที่ดำเนินการ', 'หน่วย',
    'ผลการตรวจสอบ', 'รูปภาพ 1', 'รูปภาพ 2', 'รูปภาพ 3',
    'ข้อมูลผู้ใช้ไฟ', 'แป้นชำรุด', 'ชนิดไม้แป้น', 'ลงสายใหม่',
    'หมายเหตุ/PDF/สถานะ SCS', 'สาเหตุที่ชำรุด', 'ผู้ลงชื่อ',
    'ผลิตภัณฑ์', 'เฟส', 'สาย', 'โวลท์', 'พิกัด'
  ],
  MAP_PIN_HEADERS: ['PEA', 'CA', 'Latitude', 'Longitude', 'Unit', 'Reason', 'UpdatedAt'],
  BOT_QUEUE_HEADERS: ['CreatedAt', 'Command', 'Argument', 'ChatId', 'Status', 'CompletedAt']
});

function getV35Prop_(key, fallback) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  return value !== null && value !== '' ? value : (fallback || '');
}

function getV35Spreadsheet_() {
  var id = getV35Prop_('SPREADSHEET_ID', '');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function v35Now_() {
  return Utilities.formatDate(new Date(), V35_CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function v35Text_(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/^0+(?=\d)/, '');
}

function v35Json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function v35NormalizeHeader_(value) {
  return String(value || '').trim().toLowerCase();
}

function v35HeaderIndexMap_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var map = {};
  headers.forEach(function (header, index) {
    if (header) map[v35NormalizeHeader_(header)] = index;
  });
  return map;
}

function v35GetOrCreateSheet_(name, headers) {
  var ss = getV35Spreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
  } else {
    var map = v35HeaderIndexMap_(sheet);
    headers.forEach(function (header) {
      if (!map[v35NormalizeHeader_(header)]) {
        // Header lookup intentionally uses a separate 0-based map.
      }
    });
  }
  sheet.setFrozenRows(1);
  return sheet;
}

function v35EnsureHeaders_(sheet, requiredHeaders) {
  var lastCol = Math.max(sheet.getLastColumn(), requiredHeaders.length);
  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    if (headers[i]) map[v35NormalizeHeader_(headers[i])] = i;
  }
  var nextCol = headers.length + 1;
  requiredHeaders.forEach(function (header) {
    if (!map[v35NormalizeHeader_(header)]) {
      sheet.getRange(1, nextCol).setValue(header);
      map[v35NormalizeHeader_(header)] = nextCol - 1;
      nextCol++;
    }
  });
  return v35HeaderIndexMap_(sheet);
}

function v35SetTextColumns_(sheet, map, names) {
  names.forEach(function (name) {
    var key = v35NormalizeHeader_(name);
    if (map[key] !== undefined) {
      sheet.getRange(2, map[key] + 1, Math.max(1, sheet.getMaxRows() - 1), 1).setNumberFormat('@');
    }
  });
}

function v35ReadMasterRows_() {
  var sheet = getV35Spreadsheet_().getSheetByName(V35_CONFIG.MASTER_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lastRow = sheet.getLastRow();
  var headers = sheet.getRange(1, 1, 1, 21).getDisplayValues()[0];
  var values = sheet.getRange(2, 1, lastRow - 1, 21).getDisplayValues();
  return values.map(function (row) {
    var item = {};
    headers.forEach(function (header, index) {
      item[header] = row[index];
    });
    return item;
  });
}

function v35Authorized_(body) {
  var token = getV35Prop_('SYNC_API_TOKEN', '');
  return token && body && body.token === token;
}

function doGet(e) {
  var action = e && e.parameter ? e.parameter.action : '';
  if (action === 'ping') {
    var token = e.parameter.token || '';
    if (!v35Authorized_({ token: token })) {
      return v35Json_({ ok: false, error: 'Unauthorized' });
    }
    return v35Json_({ ok: true, app: 'PEA Meter Data 70', version: V35_CONFIG.VERSION, timezone: V35_CONFIG.TIMEZONE });
  }
  return v35Json_({ ok: false, error: 'Unsupported action' });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return v35Json_({ ok: false, error: 'Empty request body' });
    }
    var body = JSON.parse(e.postData.contents);
    if (!v35Authorized_(body)) {
      return v35Json_({ ok: false, error: 'Unauthorized' });
    }

    var action = String(body.action || body.command || '').toLowerCase();
    if (action === 'ping') {
      return v35Json_({ ok: true, app: 'PEA Meter Data 70', version: V35_CONFIG.VERSION, timezone: V35_CONFIG.TIMEZONE });
    }
    if (action === 'sync_all') {
      return v35Json_({ ok: true, version: V35_CONFIG.VERSION, rows: v35ReadMasterRows_() });
    }
    if (action === 'save_decision') {
      return v35Json_(saveDecisionV35_(body));
    }
    if (action === 'open_new_scs') {
      return v35Json_(openNewScsV35_(body));
    }
    if (action === 'queue_bot') {
      return v35Json_(enqueueBotCommandV35_(body));
    }
    if (action === 'upsert_map_pin') {
      return v35Json_(upsertMapPinV35_(body));
    }
    return v35Json_({ ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    return v35Json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function findMasterRowByPea_(sheet, pea) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var target = v35Text_(pea);
  var values = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  for (var i = 0; i < values.length; i++) {
    if (v35Text_(values[i][0]) === target) return i + 2;
  }
  return -1;
}

function saveDecisionV35_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getV35Spreadsheet_().getSheetByName(V35_CONFIG.MASTER_SHEET);
    if (!sheet) throw new Error('ไม่พบแท็บ ' + V35_CONFIG.MASTER_SHEET);
    var pea = v35Text_(body.pea || body.PEA);
    var row = findMasterRowByPea_(sheet, pea);
    if (row < 0) throw new Error('ไม่พบเลข PEA: ' + pea);
    var statusCell = sheet.getRange(row, 3);
    var status = String(statusCell.getDisplayValue() || '');
    if (status.indexOf('ออกใบขออนุมัติแล้ว') !== -1) {
      return { ok: true, pea: pea, skipped: true, reason: 'approval_already_created' };
    }
    statusCell.setValue(String(body.status || body.decision || '').trim());
    return { ok: true, pea: pea, skipped: false };
  } finally {
    lock.releaseLock();
  }
}

function openNewScsV35_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getV35Spreadsheet_().getSheetByName(V35_CONFIG.MASTER_SHEET);
    if (!sheet) throw new Error('ไม่พบแท็บ ' + V35_CONFIG.MASTER_SHEET);
    var pea = v35Text_(body.pea || body.PEA);
    var row = findMasterRowByPea_(sheet, pea);
    if (row < 0) throw new Error('ไม่พบเลข PEA: ' + pea);
    var noteCell = sheet.getRange(row, 14);
    var note = String(noteCell.getDisplayValue() || '');
    if (note.indexOf('[SCS:') !== -1) {
      return { ok: true, pea: pea, skipped: true, reason: 'scs_already_closed' };
    }
    var type = String(body.close_type || body.type || 'ZWD').trim();
    var ticket = String(body.ticket_id || body.ticket || '').trim();
    var stamp = '[SCS:' + type + ':' + (ticket || '') + ']';
    noteCell.setValue((note ? note + '\n' : '') + stamp);
    return { ok: true, pea: pea, skipped: false, ticket: ticket };
  } finally {
    lock.releaseLock();
  }
}

function enqueueBotCommandV35_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = v35GetOrCreateSheet_('BotQueue', V35_CONFIG.BOT_QUEUE_HEADERS);
    var map = v35EnsureHeaders_(sheet, V35_CONFIG.BOT_QUEUE_HEADERS);
    v35SetTextColumns_(sheet, map, ['Argument', 'ChatId']);
    var values = {};
    values.createdat = v35Now_();
    values.command = String(body.command || body.Command || '').trim();
    values.argument = String(body.argument || body.pea || body.PEA || '').trim();
    values.chatid = String(body.chat_id || body.chatId || '').trim();
    values.status = 'QUEUED';
    values.completedat = '';
    var row = [ '', '', '', '', '', '' ];
    ['createdat', 'command', 'argument', 'chatid', 'status', 'completedat'].forEach(function (key) {
      var index = map[key];
      if (index !== undefined) row[index] = values[key];
    });
    sheet.appendRow(row);
    return { ok: true, queued: true, status: 'QUEUED' };
  } finally {
    lock.releaseLock();
  }
}

function upsertMapPinV35_(payload) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = v35GetOrCreateSheet_('MapPins', V35_CONFIG.MAP_PIN_HEADERS);
    var map = v35EnsureHeaders_(sheet, V35_CONFIG.MAP_PIN_HEADERS);
    v35SetTextColumns_(sheet, map, ['PEA', 'CA']);
    var pea = v35Text_(payload.pea || payload.PEA);
    var ca = v35Text_(payload.ca || payload.CA);
    var foundRow = -1;
    var lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      var values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getDisplayValues();
      for (var i = 0; i < values.length; i++) {
        var rowPea = map.pea !== undefined ? v35Text_(values[i][map.pea]) : '';
        var rowCa = map.ca !== undefined ? v35Text_(values[i][map.ca]) : '';
        if ((pea && rowPea === pea) || (ca && rowCa === ca)) {
          foundRow = i + 2;
          break;
        }
      }
    }
    var rowValues = {};
    rowValues.pea = pea;
    rowValues.ca = ca;
    rowValues.latitude = payload.latitude !== undefined ? String(payload.latitude) : '';
    rowValues.longitude = payload.longitude !== undefined ? String(payload.longitude) : '';
    rowValues.unit = payload.unit || '';
    rowValues.reason = payload.reason || '';
    rowValues.updatedat = v35Now_();
    var row = new Array(sheet.getLastColumn()).fill('');
    Object.keys(rowValues).forEach(function (key) {
      var index = map[key];
      if (index !== undefined) row[index] = rowValues[key];
    });
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { ok: true, pea: pea, updated: foundRow > 0 };
  } finally {
    lock.releaseLock();
  }
}
