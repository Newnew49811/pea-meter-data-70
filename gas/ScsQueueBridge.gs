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
function fetchScsCloseQueue_(limitCount) {
  const fnName = 'fetchScsCloseQueue_';
  const maxItems = Number(limitCount) > 0 ? Number(limitCount) : 100;

  try {
    const ss = getSpreadsheet_();
    const queue = [];
    const queuedCas = {};
    const queuedTickets = {};
    const meterSheet = ss.getSheetByName(SCS_BRIDGE_CONFIG.METER_DATA_SHEET_NAME);

    if (meterSheet && meterSheet.getLastRow() >= 2) {
      const lastRow = meterSheet.getLastRow();
      const numCols = Math.max(meterSheet.getLastColumn(), 14);
      const rows = meterSheet.getRange(2, 1, lastRow - 1, numCols).getValues();

      for (let i = 0; i < rows.length; i++) {
        if (queue.length >= maxItems) break;
        const row = rows[i];
        const colN = String(row[SCS_BRIDGE_CONFIG.COL_SCS_STATUS - 1] || '').trim();

        // กติกาเหล็ก Idempotency: ข้ามหากคอลัมน์ N มี "[SCS:"
        if (isScsAlreadyProcessed_(colN)) {
          continue;
        }

        const ca = normalizeCode_(row[0]);       // คอลัมน์ A: CA
        const peaMeter = normalizeCode_(row[1]); // คอลัมน์ B: PEA มิเตอร์
        const ticketId = normalizeCode_(row[10]); // คอลัมน์ K: เลขที่ใบสั่งงาน SCS (ถ้ามี)
        const closeStatus = String(row[11] || 'ดำเนินการแล้วเสร็จ').trim(); // คอลัมน์ L
        const closeRemark = String(row[5] || '').trim(); // คอลัมน์ F

        if (!ca && !ticketId) continue;

        queue.push({
          sheetRow: i + 2,
          ticketId: ticketId,
          ca: ca,
          peaMeter: peaMeter,
          closeStatus: closeStatus,
          closeRemark: closeRemark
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
        if (detail.indexOf('SCS Agent') === -1 && status.indexOf('SCS') === -1 && status.indexOf('ตรวจหน้างาน') === -1) continue;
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
          closeRemark: [String(r[6] || '').trim(), detail].filter(Boolean).join(' | ')
        });
        if (ca) queuedCas[ca] = true;
        if (ticketId) queuedTickets[ticketId] = true;
      }
    }

    logEvent_('INFO', fnName, 'ส่งออกคิวเตรียมปิดงาน SCS จำนวน ' + queue.length + ' รายการ', '');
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
  try {
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: true, updated: 0, skipped: 0 };
    }

    if (SCS_BRIDGE_CONFIG.PROTECTED_IMAGE_COLS.indexOf(SCS_BRIDGE_CONFIG.COL_SCS_STATUS) !== -1) {
      throw new Error('กติกาเหล็ก: ไม่อนุญาตให้เขียนทับคอลัมน์รูปภาพ G, H, I');
    }

    const ss = getSpreadsheet_();
    const meterSheet = ss.getSheetByName(SCS_BRIDGE_CONFIG.METER_DATA_SHEET_NAME);
    const ts = nowBangkok_();
    let updated = 0;
    let skipped = 0;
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
        const key = normalizeCode_(caValues[i][0]);
        if (key) caToRow[key] = i;
        colNValues[i] = nValues[i];
      }
    }

    records.forEach(function (rec) {
      const ca = normalizeCode_(rec.ca);
      if (!ca) {
        skipped++;
        return;
      }
      const marker = '[SCS: ' + (normalizeCode_(rec.ticketId) || 'CONFIRMED') +
        ' | ' + String(rec.status || 'ปิดงานแล้ว') + ' | ' + (rec.timestamp || ts) + ']';
      let recordUpdated = false;
      const idx = caToRow[ca];
      if (idx !== undefined) {
        const currentN = String((colNValues[idx] || [])[0] || '');
        if (!isScsAlreadyProcessed_(currentN)) {
          meterSheet.getRange(idx + 2, SCS_BRIDGE_CONFIG.COL_SCS_STATUS).setValue(marker);
          colNValues[idx][0] = marker;
          recordUpdated = true;
        }
      }
      for (let i = 0; i < pendingRows.length; i++) {
        if (normalizeCode_(pendingRows[i][1]) !== ca) continue;
        const currentDetail = String(pendingRows[i][9] || '');
        if (isScsAlreadyProcessed_(currentDetail)) continue;
        pendingSheet.getRange(i + 2, 8).setValue(String(rec.status || 'ดำเนินการแล้วเสร็จ'));
        pendingSheet.getRange(i + 2, 10).setValue((currentDetail + ' ' + marker).trim());
        pendingRows[i][7] = String(rec.status || 'ดำเนินการแล้วเสร็จ');
        pendingRows[i][9] = (currentDetail + ' ' + marker).trim();
        recordUpdated = true;
      }
      for (let i = 0; i < agentRows.length; i++) {
        if (normalizeCode_(agentRows[i][3]) !== ca) continue;
        agentSheet.getRange(i + 2, 36).setValue('CLOSED');
        if (rec.ticketId) agentSheet.getRange(i + 2, 37).setNumberFormat('@').setValue(normalizeCode_(rec.ticketId));
        recordUpdated = true;
      }
      updateMasterScsStatus_(normalizeCode_(rec.peaMeter), String(rec.status || 'ปิดงานแล้ว'));
      if (recordUpdated) updated++;
      else skipped++;
    });

    // บันทึกเข้า InspectionResults และซิงก์ PendingTasks ด้วย
    appendInspectionResults_(records, 'scs_confirmed_close');
    const syncRes = syncPendingTasksWithInspectionResults();

    logEvent_('INFO', fnName, 'บันทึกผลปิดงาน SCS สำเร็จ ' + updated + ' แถว (ข้าม ' + skipped + ')', {
      updatedPending: syncRes.updatedCount
    });
    return { ok: true, updated: updated, skipped: skipped, updatedPending: syncRes.updatedCount };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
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
