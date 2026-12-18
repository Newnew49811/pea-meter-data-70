/**
 * ============================================================================
 * ScsQueueBridge.gs — สะพานเชื่อมคิวปิดใบสั่งงานระหว่าง Google Sheets กับ scs_bot.py
 *
 * กติกาเหล็กที่บังคับใช้อย่างเข้มงวด:
 *  1. ป้องกันการทำงานซ้ำ (Idempotency): ข้ามรายการทันทีหากคอลัมน์ N มีข้อความ "[SCS:"
 *  2. ห้ามเขียนทับคอลัมน์รูปภาพ G, H, I ในแท็บ "ข้อมูลมิเตอร์" เด็ดขาด
 *  3. รักษาเลข 0 นำหน้า (CA, รหัส 6 หลัก, เลข PEA, TicketID) เป็น String เสมอ
 *  4. ระบบนี้ทำหน้าที่จัดคิวและบันทึกผลหลังผู้ใช้กดยืนยันปิดงานจริงด้วยตนเองเท่านั้น
 * ============================================================================
 */

const SCS_BRIDGE_CONFIG = Object.freeze({
  METER_DATA_SHEET_NAME: 'ข้อมูลมิเตอร์',
  YEAR_70_METER_DATA_SHEET_NAME: 'ข้อมูลมิเตอร์ งานปี 70 (ใหม่)',
  QUEUE_SHEET_NAME: 'ScsQueue',
  QUEUE_HEADERS: ['Timestamp', 'TicketID', 'CA', 'PEAMeter', 'CloseStatus', 'CloseRemark', 'Feeder', 'FeederLabel'],
  COL_SCS_STATUS: 14, // คอลัมน์ N: บันทึกสถานะปิดงาน SCS รูปแบบ [SCS: ...]
  PROTECTED_IMAGE_COLS: [7, 8, 9], // คอลัมน์ G, H, I (ห้ามเขียนทับเด็ดขาด)
  SCS_DONE_MARKER: '[SCS:'
});

function isScsAlreadyProcessed_(colNValue) {
  return String(colNValue || '').indexOf(SCS_BRIDGE_CONFIG.SCS_DONE_MARKER) !== -1;
}

/**
 * ส่งออกคิวใบสั่งงานที่พร้อมเตรียมปิดบน https://scs.pea.co.th
 * ดึงจากแท็บ "ข้อมูลมิเตอร์" (หรือ fallback ไป "PendingTasks") โดยข้ามแถวที่คอลัมน์ N มี "[SCS:"
 */
function feederLookupByCa_(ss) {
  const result = {};
  const agentSheet = ss.getSheetByName(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME);
  if (!agentSheet || agentSheet.getLastRow() < 2) return result;
  const rows = agentSheet.getRange(2, 1, agentSheet.getLastRow() - 1, AGENT_CASES_HEADERS.length).getValues();
  rows.forEach(function (row) {
    const ca = normalizeCode_(row[3]);
    const feeder = parseFeederCode_(row[49]) || parseFeederCode_(row[9]);
    if (ca && feeder) result[ca] = feeder;
  });
  return result;
}

function upsertScsQueueSheet_(queue) {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(SCS_BRIDGE_CONFIG.QUEUE_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SCS_BRIDGE_CONFIG.QUEUE_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SCS_BRIDGE_CONFIG.QUEUE_HEADERS);
    sheet.setFrozenRows(1);
  } else {
    sheet.getRange(1, 1, 1, SCS_BRIDGE_CONFIG.QUEUE_HEADERS.length)
      .setValues([SCS_BRIDGE_CONFIG.QUEUE_HEADERS]);
  }
  if (!queue.length) return;

  const existing = {};
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getDisplayValues().forEach(function (row, index) {
      const key = normalizeCode_(row[1]) || normalizeCode_(row[2]);
      if (key) existing[key] = index + 2;
    });
  }
  queue.forEach(function (item) {
    const row = [
      nowBangkok_(),
      normalizeCode_(item.ticketId),
      normalizeCode_(item.ca),
      normalizeCode_(item.peaMeter),
      String(item.closeStatus || ''),
      String(item.closeRemark || ''),
      parseFeederCode_(item.feeder),
      String(item.feederLabel || feederLabel_(item.feeder))
    ];
    const key = row[1] || row[2];
    const rowNumber = existing[key] || sheet.getLastRow() + 1;
    sheet.getRange(rowNumber, 2, 1, 3).setNumberFormat('@');
    sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
    existing[key] = rowNumber;
  });
}

function fetchScsCloseQueue_(limitCount, feederFilter) {
  const fnName = 'fetchScsCloseQueue_';
  const maxItems = Number(limitCount) > 0 ? Number(limitCount) : 100;
  const requestedFeeder = parseFeederCode_(feederFilter);

  try {
    const ss = getSpreadsheet_();
    const queue = [];
    const queuedCas = {};
    const queuedTickets = {};
    const meterSheet = ss.getSheetByName(SCS_BRIDGE_CONFIG.YEAR_70_METER_DATA_SHEET_NAME) ||
      ss.getSheetByName(SCS_BRIDGE_CONFIG.METER_DATA_SHEET_NAME);
    const feederByCa = feederLookupByCa_(ss);

    if (meterSheet && meterSheet.getLastRow() >= 2) {
      const lastRow = meterSheet.getLastRow();
      const numCols = Math.max(meterSheet.getLastColumn(), 14);
      const headers = meterSheet.getRange(1, 1, 1, numCols).getDisplayValues()[0];
      let feederCol = -1;
      let routeCol = -1;
      let scsStatusCol = SCS_BRIDGE_CONFIG.COL_SCS_STATUS - 1;
      headers.forEach(function (header, index) {
        const key = String(header || '').toLowerCase().replace(/[\s_-]+/g, '');
        if (['feeder', 'หัวสาย'].indexOf(key) !== -1) feederCol = index;
        if (['mru', 'routecode', 'สายจดหน่วย'].indexOf(key) !== -1) routeCol = index;
        if (['scsstatus', 'สถานะscs'].indexOf(key) !== -1) scsStatusCol = index;
      });
      const rows = meterSheet.getRange(2, 1, lastRow - 1, numCols).getValues();

      for (let i = 0; i < rows.length; i++) {
        if (queue.length >= maxItems) break;
        const row = rows[i];
        const colN = String(row[scsStatusCol] || '').trim();

        // กติกาเหล็ก Idempotency: ข้ามหากคอลัมน์ N มี "[SCS:"
        if (isScsAlreadyProcessed_(colN)) {
          continue;
        }

        const ca = normalizeCode_(row[0]);       // คอลัมน์ A: CA
        const peaMeter = normalizeCode_(row[1]); // คอลัมน์ B: PEA มิเตอร์
        const ticketId = normalizeCode_(row[10]); // คอลัมน์ K: เลขที่ใบสั่งงาน SCS (ถ้ามี)
        const closeStatus = String(row[11] || 'ดำเนินการแล้วเสร็จ').trim(); // คอลัมน์ L
        const closeRemark = String(row[5] || '').trim(); // คอลัมน์ F
        const feeder = parseFeederCode_(feederCol >= 0 ? row[feederCol] : '') ||
          parseFeederCode_(routeCol >= 0 ? row[routeCol] : '') || feederByCa[ca] || '';

        if (!ca && !ticketId) continue;
        if (requestedFeeder && feeder !== requestedFeeder) continue;

        queue.push({
          sheetRow: i + 2,
          ticketId: ticketId,
          ca: ca,
          peaMeter: peaMeter,
          closeStatus: closeStatus,
          closeRemark: closeRemark,
          feeder: feeder,
          feederLabel: feederLabel_(feeder)
        });
        if (ca) queuedCas[ca] = true;
        if (ticketId) queuedTickets[ticketId] = true;
      }
    }

    // รวมคิวที่สร้างจาก Mobile Agent/U-CUBE แม้ชีตข้อมูลมิเตอร์เดิมจะมีอยู่แล้ว
    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    if (pendingSheet && pendingSheet.getLastRow() >= 2) {
      const pRows = pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, 11).getValues();
      for (let i = 0; i < pRows.length; i++) {
        if (queue.length >= maxItems) break;
        const r = pRows[i];
        const status = String(r[7] || '').trim();
        const detail = String(r[9] || '').trim();
        const taskId = normalizeCode_(r[0]);
        const ca = normalizeCode_(r[1]);
        const ticketId = taskId;
        const feeder = feederByCa[ca] || '';
        if (detail.indexOf('SCS Agent') === -1 && status.indexOf('SCS') === -1 && status.indexOf('ตรวจหน้างาน') === -1) continue;
        if (requestedFeeder && feeder !== requestedFeeder) continue;
        if (isScsAlreadyProcessed_(detail) || queuedCas[ca] || queuedTickets[ticketId]) continue;
        const isCompleted = CONFIG.COMPLETED_STATUS_KEYWORDS.some(function (kw) {
          return status.toLowerCase().indexOf(kw.toLowerCase()) !== -1;
        });
        if (isCompleted) continue;

        queue.push({
          sheetRow: i + 2,
          source: 'PendingTasks',
          ticketId: ticketId,
          ca: ca,
          peaMeter: normalizeCode_(r[2]),
          closeStatus: 'ดำเนินการแล้วเสร็จ',
          closeRemark: [String(r[6] || '').trim(), detail].filter(Boolean).join(' | '),
          feeder: feeder,
          feederLabel: feederLabel_(feeder)
        });
        if (ca) queuedCas[ca] = true;
        if (ticketId) queuedTickets[ticketId] = true;
      }
    }

    upsertScsQueueSheet_(queue);
    logEvent_('INFO', fnName, 'ส่งออกคิวเตรียมปิดงาน SCS จำนวน ' + queue.length + ' รายการ', {
      feeder: requestedFeeder || 'ALL'
    });
    return { ok: true, count: queue.length, queue: queue };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message, queue: [] };
  }
}

/**
 * บันทึกสถานะหลังผู้ใช้ยืนยันปิดใบสั่งงาน SCS จริงด้วยตนเอง
 * เขียนเฉพาะคอลัมน์ N (รูปแบบ [SCS: <TicketID> | <Status> | <Timestamp>]) โดยไม่แตะคอลัมน์ G, H, I
 */
function markScsClosedRecords_(records) {
  const fnName = 'markScsClosedRecords_';
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: true, updated: 0, skipped: 0 };
    }

    if (SCS_BRIDGE_CONFIG.PROTECTED_IMAGE_COLS.indexOf(SCS_BRIDGE_CONFIG.COL_SCS_STATUS) !== -1) {
      throw new Error('กติกาเหล็ก: ไม่อนุญาตให้เขียนทับคอลัมน์รูปภาพ G, H, I');
    }

    const ss = getSpreadsheet_();
    const meterSheet = ss.getSheetByName(SCS_BRIDGE_CONFIG.YEAR_70_METER_DATA_SHEET_NAME) ||
      ss.getSheetByName(SCS_BRIDGE_CONFIG.METER_DATA_SHEET_NAME);
    const ts = nowBangkok_();
    let updated = 0;
    let skipped = 0;
    const newCloseRecords = [];
    const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
    const agentSheet = ss.getSheetByName(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME);
    const pendingRows = pendingSheet && pendingSheet.getLastRow() >= 2
      ? pendingSheet.getRange(2, 1, pendingSheet.getLastRow() - 1, 11).getValues()
      : [];
    const agentRows = agentSheet && agentSheet.getLastRow() >= 2
      ? agentSheet.getRange(2, 1, agentSheet.getLastRow() - 1, AGENT_CASES_HEADERS.length).getValues()
      : [];
    const caToRow = {};
    const colNValues = [];
    if (meterSheet && meterSheet.getLastRow() >= 2) {
      const lastRow = meterSheet.getLastRow();
      const caValues = meterSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
      const nValues = meterSheet.getRange(2, SCS_BRIDGE_CONFIG.COL_SCS_STATUS, lastRow - 1, 1).getValues();
      for (let i = 0; i < caValues.length; i++) {
        const key = normalizeCode_(caValues[i][0]).replace(/^00+/, '');
        if (key) caToRow[key] = i;
        colNValues[i] = nValues[i];
      }
    }

    records.forEach(function (rec) {
      const ca = normalizeCode_(rec.ca);
      const peaMeter = normalizeCode_(rec.peaMeter).replace(/^00+/, '');
      if (!ca && !peaMeter) {
        skipped++;
        return;
      }
      const marker = '[SCS: ' + (normalizeCode_(rec.ticketId) || 'CONFIRMED') +
        ' | ' + String(rec.status || 'ปิดงานแล้ว') + ' | ' + (rec.timestamp || ts) + ']';
      const idx = caToRow[peaMeter] !== undefined ? caToRow[peaMeter] : caToRow[ca];
      if (idx !== undefined && isScsAlreadyProcessed_(String((colNValues[idx] || [])[0] || ''))) {
        skipped++;
        return;
      }
      const alreadyClosedInAgent = agentRows.some(function (row) {
        return String(row[35] || '').toUpperCase() === 'CLOSED' &&
          ((ca && normalizeCode_(row[3]) === ca) ||
            (peaMeter && normalizeCode_(row[4]).replace(/^00+/, '') === peaMeter));
      });
      if (alreadyClosedInAgent) {
        skipped++;
        return;
      }
      let recordUpdated = false;
      if (idx !== undefined) {
        meterSheet.getRange(idx + 2, SCS_BRIDGE_CONFIG.COL_SCS_STATUS).setValue(marker);
        colNValues[idx][0] = marker;
        recordUpdated = true;
      }
      for (let i = 0; i < pendingRows.length; i++) {
        if (ca && normalizeCode_(pendingRows[i][1]) !== ca && normalizeCode_(pendingRows[i][2]).replace(/^00+/, '') !== peaMeter) continue;
        if (!ca && normalizeCode_(pendingRows[i][2]).replace(/^00+/, '') !== peaMeter) continue;
        const currentDetail = String(pendingRows[i][9] || '');
        if (isScsAlreadyProcessed_(currentDetail)) continue;
        pendingSheet.getRange(i + 2, 8).setValue(String(rec.status || 'ดำเนินการแล้วเสร็จ'));
        pendingSheet.getRange(i + 2, 10).setValue((currentDetail + ' ' + marker).trim());
        pendingRows[i][7] = String(rec.status || 'ดำเนินการแล้วเสร็จ');
        pendingRows[i][9] = (currentDetail + ' ' + marker).trim();
        recordUpdated = true;
      }
      for (let i = 0; i < agentRows.length; i++) {
        if ((ca && normalizeCode_(agentRows[i][3]) !== ca) &&
            (!peaMeter || normalizeCode_(agentRows[i][4]).replace(/^00+/, '') !== peaMeter)) continue;
        agentSheet.getRange(i + 2, 36).setValue('CLOSED');
        if (rec.ticketId) agentSheet.getRange(i + 2, 37).setNumberFormat('@').setValue(normalizeCode_(rec.ticketId));
        recordUpdated = true;
      }
      updateMasterScsStatus_(peaMeter, String(rec.status || 'ปิดงานแล้ว'));
      if (recordUpdated) {
        updated++;
        newCloseRecords.push(rec);
      }
      else skipped++;
    });

    // บันทึกเข้า InspectionResults และซิงก์ PendingTasks ด้วย
    appendInspectionResults_(newCloseRecords, 'scs_confirmed_close');
    const syncRes = syncPendingTasksWithInspectionResults();

    logEvent_('INFO', fnName, 'บันทึกผลปิดงาน SCS สำเร็จ ' + updated + ' แถว (ข้าม ' + skipped + ')', {
      updatedPending: syncRes.updatedCount
    });
    return { ok: true, updated: updated, skipped: skipped, updatedPending: syncRes.updatedCount };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  } finally {
    lock.releaseLock();
  }
}

function updateMasterScsStatus_(peaMeter, status) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName('ข้อมูลมิเตอร์ งานปี 70 (ใหม่)');
  if (!sheet || sheet.getLastRow() < 2) return;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const normalize = function (value) {
    return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
  };
  let peaCol = 0;
  let statusCol = 0;
  headers.forEach(function (header, i) {
    const key = normalize(header);
    if (['หมายเลขpea', 'peameter', 'peaมิเตอร์', 'รหัสมิเตอร์', 'เลขมิเตอร์'].some(function (a) {
      return key === normalize(a) || key.indexOf(normalize(a)) !== -1;
    })) peaCol = i + 1;
    if (['สถานะscs', 'scsstatus'].indexOf(key) !== -1) statusCol = i + 1;
  });
  if (!peaCol || !peaMeter) return;
  if (!statusCol) {
    statusCol = sheet.getLastColumn() + 1;
    sheet.getRange(1, statusCol).setValue('สถานะ SCS');
  }
  const values = sheet.getRange(2, peaCol, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    if (normalizeCode_(values[i][0]) === normalizeCode_(peaMeter)) {
      sheet.getRange(i + 2, statusCol).setValue(status);
      return;
    }
  }
}
