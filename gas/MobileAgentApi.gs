/**
 * ============================================================================
 * MobileAgentApi.gs — API & AppSheet Bridge สำหรับ Mobile Web Browser Agent
 * รองรับเวิร์กโฟลว์ครบวงจร:
 *   MRM (06/07/09, 1-3 เดือน) -> AI Agent วิเคราะห์ -> ผู้ใช้ตัดสินใจ
 *   -> [ชำรุด: ใบสับเปลี่ยนมิเตอร์ + คิว SCS]
 *   -> [ปกติ: คิว SCS]
 *   -> [ตรวจสอบหน้างาน: หมุดเทพๆ MAP + AppSheet / Web Form]
 *   -> อัปเดต Google Sheets ครบทุกแท็บ
 *
 * กติกาเหล็กปี 70 ที่บังคับใช้อย่างเข้มงวด:
 *  1. ห้ามเขียนทับคอลัมน์รูปภาพ G (7), H (8), I (9) ในแท็บ "ข้อมูลมิเตอร์"
 *  2. ป้องกันทำงานซ้ำ: ข้าม PDF หากคอลัมน์ C มี "ออกใบขออนุมัติแล้ว" และข้าม SCS หากคอลัมน์ N มี "[SCS:"
 *  3. รักษาเลข 0 นำหน้า (CA, SixDigit, PEAMeter, Installation, TicketID) เป็น Text (@) เสมอ
 *  4. เขตเวลา Asia/Bangkok และไม่ฮาร์ดโค้ดข้อมูลลับใดๆ
 * ============================================================================
 */

const MOBILE_AGENT_CONFIG = Object.freeze({
  CASES_SHEET_NAME: 'AgentCases',
  MAP_PINS_SHEET_NAME: 'FieldMapPins',
  MAP_PINS_EXPORT_SHEET_NAME: 'MapPins',
  COMMANDS_SHEET_NAME: 'AgentCommands',
  PROTECTED_IMAGE_COLS: [7, 8, 9]
});

const AGENT_CASES_HEADERS = [
  'CaseID',             // 1  (A)
  'CreatedAt',          // 2  (B)
  'UpdatedAt',          // 3  (C)
  'CA',                 // 4  (D) @Text
  'PEAMeter',           // 5  (E) @Text
  'SixDigit',           // 6  (F) @Text
  'Installation',       // 7  (G) @Text
  'CustomerName',       // 8  (H)
  'Address',            // 9  (I)
  'RouteCode',          // 10 (J)
  'MeterBrand',         // 11 (K)
  'AmpSize',            // 12 (L)
  'PhaseWireVolt',      // 13 (M)
  'AnomalyCode',        // 14 (N) 06 / 07 / 09
  'AnomalyMonths',      // 15 (O) 1 / 2 / 3
  'ReportedReason',     // 16 (P)
  'UsageM3',            // 17 (Q)
  'UsageM2',            // 18 (R)
  'UsageM1',            // 19 (S)
  'UsageCurrent',       // 20 (T)
  'Avg3M',              // 21 (U)
  'MeterPhotoUrl',      // 22 (V)
  'Latitude',           // 23 (W)
  'Longitude',          // 24 (X)
  'LatLong',            // 25 (Y) AppSheet LatLong format: "lat,lng"
  'AiRecommendation',   // 26 (Z) NORMAL / DEFECTIVE / FIELD_INSPECT
  'AiConfidence',       // 27 (AA)
  'AiSummary',          // 28 (AB)
  'AiDetailsJson',      // 29 (AC)
  'UserDecision',       // 30 (AD) PENDING / NORMAL / DEFECTIVE / FIELD_INSPECT
  'DecisionBy',         // 31 (AE)
  'DecisionAt',         // 32 (AF)
  'DecisionNote',       // 33 (AG)
  'ReplacementDocNo',   // 34 (AH)
  'ReplacementPdfUrl',  // 35 (AI)
  'ScsQueueStatus',     // 36 (AJ) NONE / QUEUED / PREPARED / CLOSED
  'ScsTicketId',        // 37 (AK) @Text
  'FieldStatus',        // 38 (AL) NONE / PINNED / INSPECTED
  'FieldResult',        // 39 (AM)
  'FieldReading',       // 40 (AN)
  'FieldNote',          // 41 (AO)
  'FieldPhotoUrl',      // 42 (AP)
  'FieldInspectedBy',   // 43 (AQ)
  'FieldInspectedAt',   // 44 (AR)
  'FinalSource',        // 45 (AS) INITIAL_ANALYSIS / WEB_FIELD / APPSHEET_FIELD
  'AnomalyGroup',       // 46 (AT) MONTHLY_7D / ABNORMAL_OVER_1M
  'ReceivedAt',         // 47 (AU)
  'SlaDueDate',         // 48 (AV)
  'BaseboardWorkType',  // 49 (AW) ปรับปรุง M2 / ปรับปรุง M4
  'Feeder',             // 50 (AX) ACHM00–ACHM09
  'SourceChannel',      // 51 (AY) SCS_CH1_EXCEL / UCUBE
  'UcubeType',          // 52 (AZ) NL1 / NL2
  'DaysOutstanding',    // 53 (BA)
  'ScsStatus'           // 54 (BB)
];

const FIELD_MAP_PINS_HEADERS = [
  'PinID',              // 1  (A)
  'CaseID',             // 2  (B)
  'CA',                 // 3  (C) @Text
  'PEAMeter',           // 4  (D) @Text
  'SixDigit',           // 5  (E) @Text
  'CustomerName',       // 6  (F)
  'Address',            // 7  (G)
  'AnomalyCode',        // 8  (H)
  'AnomalyMonths',      // 9  (I)
  'ReportedReason',     // 10 (J)
  'AiSummary',          // 11 (K)
  'Latitude',           // 12 (L)
  'Longitude',          // 13 (M)
  'LatLong',            // 14 (N) AppSheet Map View column ("lat,lng")
  'GoogleMapsUrl',      // 15 (O)
  'MeterPhotoUrl',      // 16 (P)
  'PinStatus',          // 17 (Q) รอตรวจสอบ / กำลังตรวจสอบ / ตรวจแล้ว-ปกติ / ตรวจแล้ว-ชำรุด
  'FieldResult',        // 18 (R) ปกติ / ชำรุด / จดหน่วยคลาดเคลื่อน / ละเมิดการใช้ไฟ / ไม่พบผู้ใช้ไฟ
  'ActualReading',      // 19 (S)
  'SealIntact',         // 20 (T) ปกติ / ชำรุด
  'FieldNote',          // 21 (U)
  'FieldPhotoUrl',      // 22 (V)
  'InspectedBy',        // 23 (W)
  'InspectedAt',        // 24 (X)
  'UpdatedVia',         // 25 (Y) WebBrowser / AppSheet
  'SyncedToMaster',     // 26 (Z) YES / NO
  'BaseboardWorkType',  // 27 (AA)
  'AnomalyGroup',       // 28 (AB)
  'ReceivedAt',         // 29 (AC)
  'SlaDueDate',         // 30 (AD)
  'Feeder'              // 31 (AE) ACHM00–ACHM09
];

const AGENT_COMMANDS_HEADERS = [
  'CommandID',          // 1 (A)
  'CreatedAt',          // 2 (B)
  'CommandType',        // 3 (C) PULL_UCUBE_REPORTS / RUN_SCS_PREPARE / SYNC_SHEETS
  'PayloadJson',        // 4 (D)
  'RequestedBy',        // 5 (E)
  'Status',             // 6 (F) QUEUED / RUNNING / DONE / ERROR
  'WorkerId',           // 7 (G)
  'UpdatedAt',          // 8 (H)
  'ResultMessage'       // 9 (I)
];

/**
 * สร้างหรืออัปเดตหัวตารางชีตทั้ง 3 แท็บสำหรับ Mobile Agent & AppSheet
 */
function setupMobileAgentSheets_() {
  const ss = getSpreadsheet_();
  const defs = [
    {
      name: MOBILE_AGENT_CONFIG.CASES_SHEET_NAME,
      headers: AGENT_CASES_HEADERS,
      textCols: ['D:G', 'N:N', 'AK:AK', 'AX:AX']
    },
    {
      name: MOBILE_AGENT_CONFIG.MAP_PINS_SHEET_NAME,
      headers: FIELD_MAP_PINS_HEADERS,
      textCols: ['C:E', 'H:H', 'AE:AE']
    },
    {
      name: MOBILE_AGENT_CONFIG.MAP_PINS_EXPORT_SHEET_NAME,
      headers: FIELD_MAP_PINS_HEADERS,
      textCols: ['C:E', 'H:H', 'AE:AE']
    },
    {
      name: MOBILE_AGENT_CONFIG.COMMANDS_SHEET_NAME,
      headers: AGENT_COMMANDS_HEADERS,
      textCols: ['A:A']
    }
  ];

  defs.forEach(function (def) {
    let sh = ss.getSheetByName(def.name);
    if (!sh) {
      sh = ss.insertSheet(def.name);
    }
    if (sh.getLastRow() === 0) {
      sh.appendRow(def.headers);
    } else {
      sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
    }
    sh.getRange(1, 1, 1, def.headers.length)
      .setBackground('#74045F')
      .setFontColor('#FFFFFF')
      .setFontWeight('bold')
      .setHorizontalAlignment('center');
    sh.setFrozenRows(1);

    def.textCols.forEach(function (colRange) {
      sh.getRange(colRange).setNumberFormat('@');
    });
  });

  logEvent_('INFO', 'setupMobileAgentSheets_', 'ตั้งค่าชีต AgentCases, FieldMapPins, MapPins และ AgentCommands สำเร็จ', '');
  return { ok: true };
}

function getOrCreateMobileSheet_(sheetName, headers) {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(sheetName);
  if (!sh) {
    setupMobileAgentSheets_();
    sh = ss.getSheetByName(sheetName);
  }
  if (sh.getLastRow() === 0 && headers) {
    sh.appendRow(headers);
  } else if (headers) {
    const headerValues = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), headers.length)).getDisplayValues()[0];
    headers.forEach(function (header, index) {
      if (!String(headerValues[index] || '').trim()) {
        sh.getRange(1, index + 1).setValue(header);
      }
    });
  }
  return sh;
}

function formatLatLong_(lat, lng) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!isFinite(latNum) || !isFinite(lngNum) || (latNum === 0 && lngNum === 0)) {
    return '';
  }
  return latNum.toFixed(6) + ',' + lngNum.toFixed(6);
}

function parseFeederCode_(value) {
  const text = String(value || '').trim().toUpperCase();
  const match = text.match(/^ACHM[0-9]{2}/) || text.match(/\(ACHM[0-9]{2}\)$/);
  return match ? match[0].replace(/[()]/g, '') : '';
}

function feederLabel_(value) {
  const code = parseFeederCode_(value);
  return code ? 'หัวสาย ' + Number(code.slice(4)) + ' (' + code + ')' : '';
}

function feederFromRecord_(record) {
  return parseFeederCode_(record && record.feeder) ||
    parseFeederCode_(record && record.routeCode) ||
    parseFeederCode_(record && record.mru) ||
    '';
}

function rowToCaseObject_(row) {
  let aiDetails = {};
  try {
    aiDetails = row[28] ? JSON.parse(String(row[28])) : {};
  } catch (e) {
    aiDetails = {};
  }
  let meterPhotoUrls = [];
  try {
    const storedPhotos = String(row[21] || '');
    meterPhotoUrls = storedPhotos.charAt(0) === '[' ? JSON.parse(storedPhotos) : (storedPhotos ? [storedPhotos] : []);
  } catch (e) {
    meterPhotoUrls = row[21] ? [String(row[21])] : [];
  }
  return {
    caseId: String(row[0] || ''),
    createdAt: String(row[1] || ''),
    updatedAt: String(row[2] || ''),
    ca: normalizeCode_(row[3]),
    peaMeter: normalizeCode_(row[4]),
    sixDigit: normalizeCode_(row[5]),
    installation: normalizeCode_(row[6]),
    customerName: String(row[7] || ''),
    address: String(row[8] || ''),
    routeCode: String(row[9] || ''),
    feeder: parseFeederCode_(row[49]) || parseFeederCode_(row[9]),
    meterBrand: String(row[10] || ''),
    ampSize: String(row[11] || ''),
    phaseWireVolt: String(row[12] || ''),
    anomalyCode: normalizeCode_(row[13]),
    anomalyMonths: Number(row[14] || 1),
    reportedReason: String(row[15] || ''),
    usageM3: Number(row[16] || 0),
    usageM2: Number(row[17] || 0),
    usageM1: Number(row[18] || 0),
    usageCurrent: Number(row[19] || 0),
    avg3m: Number(row[20] || 0),
    meterPhotoUrl: meterPhotoUrls[0] || '',
    meterPhotoUrls: meterPhotoUrls,
    latitude: row[22] !== '' && row[22] !== null ? Number(row[22]) : null,
    longitude: row[23] !== '' && row[23] !== null ? Number(row[23]) : null,
    latLong: String(row[24] || ''),
    aiRecommendation: String(row[25] || 'FIELD_INSPECT'),
    aiConfidence: Number(row[26] || 0),
    aiSummary: String(row[27] || ''),
    aiDetails: aiDetails,
    userDecision: String(row[29] || 'PENDING'),
    decisionBy: String(row[30] || ''),
    decisionAt: String(row[31] || ''),
    decisionNote: String(row[32] || ''),
    replacementDocNo: String(row[33] || ''),
    replacementPdfUrl: String(row[34] || ''),
    scsQueueStatus: String(row[35] || 'NONE'),
    scsTicketId: normalizeCode_(row[36]),
    fieldStatus: String(row[37] || 'NONE'),
    fieldResult: String(row[38] || ''),
    fieldReading: row[39] !== '' && row[39] !== null ? Number(row[39]) : null,
    fieldNote: String(row[40] || ''),
    fieldPhotoUrl: String(row[41] || ''),
    fieldInspectedBy: String(row[42] || ''),
    fieldInspectedAt: String(row[43] || ''),
    finalSource: String(row[44] || ''),
    anomalyGroup: String(row[45] || ''),
    receivedAt: String(row[46] || ''),
    slaDueDate: String(row[47] || ''),
    baseboardWorkType: String(row[48] || ''),
    sourceChannel: String(row[50] || ''),
    ucubeType: String(row[51] || ''),
    daysOutstanding: Number(row[52] || 0),
    scsStatus: String(row[53] || '')
  };
}

/**
 * ซิงก์รายการมิเตอร์จากชีตหลัก ("งานตรวจสอบมิเตอร์ชำรุดปี 70" / "ข้อมูลมิเตอร์ งานปี 70 (ใหม่)" / "ข้อมูลมิเตอร์")
 * เข้าสู่แท็บ AgentCases แบบอ่านอย่างเดียวจากชีตหลัก (ไม่แตะต้องและไม่เขียนทับคอลัมน์รูปภาพ G, H, I เด็ดขาด)
 */
function syncMasterSheetToAgentCases_() {
  const fnName = 'syncMasterSheetToAgentCases_';
  try {
    const ss = getSpreadsheet_();
    const masterSheet =
      ss.getSheetByName('งานตรวจสอบมิเตอร์ชำรุดปี 70') ||
      ss.getSheetByName('ข้อมูลมิเตอร์ งานปี 70 (ใหม่)') ||
      ss.getSheetByName('ข้อมูลมิเตอร์');
    if (!masterSheet || masterSheet.getLastRow() < 2) {
      return { ok: true, inserted: 0, updated: 0, sourceSheet: '' };
    }

    const lastRow = masterSheet.getLastRow();
    const lastCol = Math.max(1, masterSheet.getLastColumn());
    const allVals = masterSheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    const allFormulas = masterSheet.getRange(1, 1, lastRow, lastCol).getFormulas();
    const headers = allVals[0];
    const norm = function (v) {
      return String(v || '').toLowerCase().replace(/[\s_.-]+/g, '');
    };
    const findIdx = function (aliases) {
      for (let c = 0; c < headers.length; c++) {
        const cur = norm(headers[c]);
        if (!cur) continue;
        for (let a = 0; a < aliases.length; a++) {
          const target = norm(aliases[a]);
          if (cur === target || cur.indexOf(target) !== -1) return c;
        }
      }
      return -1;
    };

    const idxNo = findIdx(['no', 'ลำดับ']);
    const idxMru = findIdx(['mru', 'สายจดหน่วย', 'สาย']);
    const idxPea = findIdx(['peaมิเตอร์', 'หมายเลขpea', 'peameter', 'pea']);
    const idxSix = findIdx(['หมายเลข6หลัก', 'รหัส6หลัก', 'sixdigit']);
    const idxCa = findIdx(['ca', 'หมายเลขผู้ใช้ไฟ', 'เลขที่สัญญา']);
    const idxInst = findIdx(['การติดตั้ง', 'installation']);
    const idxName = findIdx(['ชื่อ', 'ชื่อสกุลผู้ใช้ไฟ', 'customername', 'ข้อมูลผู้ใช้ไฟ']);
    const idxAddr = findIdx(['ที่อยู่', 'address']);
    const idxReason = findIdx(['สาเหตุที่รายงานผิดปกติ', 'สาเหตุที่ชำรุด', 'สถานะปัญหา', 'reason']);
    const idxUnit = findIdx(['หน่วยจดครั้งหลัง', 'หน่วย', 'usagecurrent']);
    const idxLat = findIdx(['lat', 'latitude']);
    const idxLng = findIdx(['long', 'lng', 'longitude']);
    const idxResult = findIdx(['ผลการตรวจสอบ', 'ผลตรวจหน้างาน']);

    const today = nowBangkok_('yyyy-MM-dd');
    const slaDue = Utilities.formatDate(
      new Date(new Date().getTime() + 7 * 86400000),
      CONFIG.TIMEZONE,
      'yyyy-MM-dd'
    );

    const records = [];
    for (let r = 1; r < allVals.length; r++) {
      const row = allVals[r];
      const ca = idxCa >= 0 ? normalizeCode_(row[idxCa]) : '';
      const pea = idxPea >= 0 ? normalizeCode_(row[idxPea]) : '';
      if (!ca && !pea) continue;

      const noStr = idxNo >= 0 ? normalizeCode_(row[idxNo]) : String(r);
      const mru = idxMru >= 0 ? normalizeCode_(row[idxMru]) : '';
      const six = idxSix >= 0 ? normalizeCode_(row[idxSix]) : '';
      const inst = idxInst >= 0 ? normalizeCode_(row[idxInst]) : '';
      const customerName = idxName >= 0 ? String(row[idxName] || '').trim() : '';
      const address = idxAddr >= 0 ? String(row[idxAddr] || '').trim() : '';
      const rawReason = idxReason >= 0 ? String(row[idxReason] || '').trim() : '';
      const rawUnit = idxUnit >= 0 ? String(row[idxUnit] || '').replace(/,/g, '').trim() : '';
      const rawLat = idxLat >= 0 ? String(row[idxLat] || '').trim() : '';
      const rawLng = idxLng >= 0 ? String(row[idxLng] || '').trim() : '';
      const rawResult = idxResult >= 0 ? String(row[idxResult] || '').trim() : '';
      const photoUrls = [6, 7, 8].map(function (photoCol) {
        const displayed = String(row[photoCol] || '').trim();
        if (displayed) return displayed;
        const formula = String((allFormulas[r] || [])[photoCol] || '');
        const formulaUrl = formula.match(/https?:\/\/[^"')]+/i);
        return formulaUrl ? formulaUrl[0] : '';
      }).filter(Boolean);

      const codeMatch = rawReason.match(/\b(05|06|07|09)\b/);
      const anomalyCode = codeMatch ? codeMatch[1] : '09';
      const reportedReason = rawReason || ('รายการตรวจสอบมิเตอร์ชำรุดปี 70 ลำดับที่ ' + noStr + (mru ? ' (สาย ' + mru + ')' : ''));
      const usageCur = rawUnit && isFinite(Number(rawUnit)) ? Number(rawUnit) : 0;

      records.push({
        caseId: 'MASTER-' + anomalyCode + '-' + (ca || pea),
        ca: ca || pea,
        peaMeter: pea,
        sixDigit: six,
        installation: inst,
        customerName: customerName,
        address: address,
        routeCode: mru,
        feeder: parseFeederCode_(mru),
        anomalyCode: anomalyCode,
        anomalyMonths: 1,
        reportedReason: reportedReason,
        usageCurrent: usageCur,
        meterPhotoUrl: JSON.stringify(photoUrls),
        meterPhotoUrls: photoUrls,
        latitude: rawLat !== '' && isFinite(Number(rawLat)) ? Number(rawLat) : '',
        longitude: rawLng !== '' && isFinite(Number(rawLng)) ? Number(rawLng) : '',
        aiRecommendation: 'FIELD_INSPECT',
        aiConfidence: 78,
        aiSummary: 'เคสจากชีตหลักปี 70 สาย ' + (mru || '-') + ' (' + (pea || ca) + ') — แนะนำตรวจสอบหน้างานหรือดึงสถิติ MRM เพิ่มเติม',
        fieldResult: rawResult,
        finalSource: 'MASTER_SHEET_SYNC',
        anomalyGroup: 'MONTHLY_7D',
        receivedAt: today,
        slaDueDate: slaDue
      });
    }

    const res = upsertAgentCases_(records);
    logEvent_('INFO', fnName, 'ซิงก์ข้อมูลจากชีตหลัก ' + masterSheet.getName() + ' เข้า AgentCases สำเร็จ', JSON.stringify(res));
    return {
      ok: true,
      sourceSheet: masterSheet.getName(),
      totalMasterRows: records.length,
      inserted: res.inserted || 0,
      updated: res.updated || 0,
      serverTime: nowBangkok_()
    };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

/**
 * ดึงรายการเคสทั้งหมดพร้อมคิวคำสั่งงานล่าสุดสำหรับ Mobile Web Browser Agent
 */
function listAgentCases_(filters) {
  const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME, AGENT_CASES_HEADERS);
  const cases = [];
  if (sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, AGENT_CASES_HEADERS.length).getValues();
    for (let i = rows.length - 1; i >= 0; i--) {
      const c = rowToCaseObject_(rows[i]);
      if (!c.caseId && !c.ca) continue;
      if (filters && filters.anomalyCode && filters.anomalyCode !== 'ALL' && c.anomalyCode !== String(filters.anomalyCode)) {
        continue;
      }
      if (filters && filters.decision && filters.decision !== 'ALL' && c.userDecision !== String(filters.decision)) {
        continue;
      }
      const requestedFeeder = parseFeederCode_(filters && filters.feeder);
      if (requestedFeeder && parseFeederCode_(c.feeder || c.routeCode) !== requestedFeeder) continue;
      cases.push(c);
    }
  }

  const cmdSh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.COMMANDS_SHEET_NAME, AGENT_COMMANDS_HEADERS);
  const commands = [];
  if (cmdSh.getLastRow() >= 2) {
    const cRows = cmdSh.getRange(2, 1, cmdSh.getLastRow() - 1, AGENT_COMMANDS_HEADERS.length).getValues();
    const start = Math.max(0, cRows.length - 20);
    for (let j = cRows.length - 1; j >= start; j--) {
      let payload = {};
      try { payload = cRows[j][3] ? JSON.parse(String(cRows[j][3])) : {}; } catch (e) {}
      commands.push({
        commandId: String(cRows[j][0] || ''),
        createdAt: String(cRows[j][1] || ''),
        commandType: String(cRows[j][2] || ''),
        payload: payload,
        requestedBy: String(cRows[j][4] || ''),
        status: String(cRows[j][5] || ''),
        workerId: String(cRows[j][6] || ''),
        updatedAt: String(cRows[j][7] || ''),
        resultMessage: String(cRows[j][8] || '')
      });
    }
  }

  return {
    ok: true,
    serverTime: nowBangkok_(),
    timezone: CONFIG.TIMEZONE,
    cases: cases,
    commands: commands
  };
}

/**
 * นำเข้า/อัปเดตรายการเคสจาก MRM IM01 Agent (06/07/09, 1-3 เดือน) หรือจากไฟล์บนมือถือ
 */
function upsertAgentCases_(records) {
  const fnName = 'upsertAgentCases_';
  try {
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: true, inserted: 0, updated: 0 };
    }
    const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME, AGENT_CASES_HEADERS);
    const ts = nowBangkok_();

    const existingMap = {};
    if (sh.getLastRow() >= 2) {
      const idVals = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
      for (let i = 0; i < idVals.length; i++) {
        const cid = normalizeCode_(idVals[i][0]);
        const ca = normalizeCode_(idVals[i][3]);
        const pea = normalizeCode_(idVals[i][4]);
        if (cid) existingMap['ID:' + cid] = i + 2;
        if (ca) existingMap['CA:' + ca] = i + 2;
        if (pea) existingMap['PEA:' + pea] = i + 2;
      }
    }

    let inserted = 0;
    let updated = 0;

    records.forEach(function (rec) {
      const ca = normalizeCode_(rec.ca);
      if (!ca) return;
      const anomalyCode = normalizeCode_(rec.anomalyCode || '06').padStart(2, '0');
      const months = Number(rec.anomalyMonths || 1);
      const caseId = normalizeCode_(rec.caseId) || ('MRM-' + anomalyCode + '-' + ca);

      const m3 = Number(rec.usageM3 || 0);
      const m2 = Number(rec.usageM2 || 0);
      const m1 = Number(rec.usageM1 || 0);
      const cur = Number(rec.usageCurrent || 0);
      const avg3m = rec.avg3m !== undefined && rec.avg3m !== null
        ? Number(rec.avg3m)
        : Math.round(((m3 + m2 + m1) / 3) * 10) / 10;

      const lat = rec.latitude !== undefined && rec.latitude !== null && rec.latitude !== '' ? Number(rec.latitude) : '';
      const lng = rec.longitude !== undefined && rec.longitude !== null && rec.longitude !== '' ? Number(rec.longitude) : '';
      const latLong = formatLatLong_(lat, lng);

      const peaMeter = normalizeCode_(rec.peaMeter);
      const existingRow = existingMap['ID:' + caseId] || (peaMeter ? existingMap['PEA:' + peaMeter] : null) || existingMap['CA:' + ca];
      if (existingRow) {
        // อัปเดตเฉพาะข้อมูลจาก MRM + AI วิเคราะห์เบื้องต้น โดยไม่ทับการตัดสินใจหรือผลตรวจหน้างานที่มีอยู่แล้ว
        const curRow = sh.getRange(existingRow, 1, 1, AGENT_CASES_HEADERS.length).getValues()[0];
        curRow[2] = ts;
        curRow[3] = ca || normalizeCode_(curRow[3]);
        curRow[4] = peaMeter || normalizeCode_(curRow[4]);
        curRow[5] = normalizeCode_(rec.sixDigit) || normalizeCode_(curRow[5]);
        curRow[6] = normalizeCode_(rec.installation) || normalizeCode_(curRow[6]);
        curRow[7] = String(rec.customerName || curRow[7] || '');
        curRow[8] = String(rec.address || curRow[8] || '');
        curRow[9] = String(rec.routeCode || curRow[9] || '');
        curRow[10] = String(rec.meterBrand || curRow[10] || '');
        curRow[11] = String(rec.ampSize || curRow[11] || '');
        curRow[12] = String(rec.phaseWireVolt || curRow[12] || '');
        curRow[13] = anomalyCode;
        curRow[14] = months;
        curRow[15] = String(rec.reportedReason || curRow[15] || '');
        curRow[16] = m3;
        curRow[17] = m2;
        curRow[18] = m1;
        curRow[19] = cur;
        curRow[20] = avg3m;
        curRow[21] = Array.isArray(rec.meterPhotoUrls)
          ? JSON.stringify(rec.meterPhotoUrls)
          : String(rec.meterPhotoUrl || curRow[21] || '');
        if (lat !== '') curRow[22] = lat;
        if (lng !== '') curRow[23] = lng;
        if (latLong) curRow[24] = latLong;
        if (rec.aiRecommendation) curRow[25] = String(rec.aiRecommendation);
        if (rec.aiConfidence !== undefined) curRow[26] = Number(rec.aiConfidence);
        if (rec.aiSummary) curRow[27] = String(rec.aiSummary);
        if (rec.aiDetails) curRow[28] = typeof rec.aiDetails === 'string' ? rec.aiDetails : JSON.stringify(rec.aiDetails);
        if (rec.anomalyGroup) curRow[45] = String(rec.anomalyGroup);
        if (rec.receivedAt) curRow[46] = String(rec.receivedAt);
        if (rec.slaDueDate) curRow[47] = String(rec.slaDueDate);
        if (rec.baseboardWorkType) curRow[48] = String(rec.baseboardWorkType);
        curRow[49] = feederFromRecord_(rec) || parseFeederCode_(curRow[49]) || parseFeederCode_(curRow[9]);
        if (rec.sourceChannel) curRow[50] = String(rec.sourceChannel);
        if (rec.ucubeType) curRow[51] = String(rec.ucubeType);
        if (rec.daysOutstanding !== undefined) curRow[52] = Number(rec.daysOutstanding || 0);
        if (rec.scsStatus) curRow[53] = String(rec.scsStatus);

        sh.getRange(existingRow, 4, 1, 4).setNumberFormat('@');
        sh.getRange(existingRow, 14, 1, 1).setNumberFormat('@');
        sh.getRange(existingRow, 1, 1, AGENT_CASES_HEADERS.length).setValues([curRow]);
        updated++;
      } else {
        const newRow = [
          caseId,
          ts,
          ts,
          ca,
          peaMeter,
          normalizeCode_(rec.sixDigit),
          normalizeCode_(rec.installation),
          String(rec.customerName || ''),
          String(rec.address || ''),
          String(rec.routeCode || ''),
          String(rec.meterBrand || ''),
          String(rec.ampSize || ''),
          String(rec.phaseWireVolt || ''),
          anomalyCode,
          months,
          String(rec.reportedReason || ''),
          m3,
          m2,
          m1,
          cur,
          avg3m,
          Array.isArray(rec.meterPhotoUrls) ? JSON.stringify(rec.meterPhotoUrls) : String(rec.meterPhotoUrl || ''),
          lat,
          lng,
          latLong,
          String(rec.aiRecommendation || 'FIELD_INSPECT'),
          Number(rec.aiConfidence || 75),
          String(rec.aiSummary || ''),
          rec.aiDetails ? (typeof rec.aiDetails === 'string' ? rec.aiDetails : JSON.stringify(rec.aiDetails)) : '{}',
          String(rec.userDecision || 'PENDING'),
          String(rec.decisionBy || ''),
          String(rec.decisionAt || ''),
          String(rec.decisionNote || ''),
          String(rec.replacementDocNo || ''),
          String(rec.replacementPdfUrl || ''),
          String(rec.scsQueueStatus || 'NONE'),
          normalizeCode_(rec.scsTicketId),
          String(rec.fieldStatus || 'NONE'),
          String(rec.fieldResult || ''),
          '',
          '',
          '',
          '',
          '',
          String(rec.finalSource || 'MRM_IMPORT'),
          String(rec.anomalyGroup || ''),
          String(rec.receivedAt || ''),
          String(rec.slaDueDate || ''),
          String(rec.baseboardWorkType || ''),
          feederFromRecord_(rec),
          String(rec.sourceChannel || ''),
          String(rec.ucubeType || ''),
          Number(rec.daysOutstanding || 0),
          String(rec.scsStatus || '')
        ];
        const nextRow = sh.getLastRow() + 1;
        sh.getRange(nextRow, 4, 1, 4).setNumberFormat('@');
        sh.getRange(nextRow, 14, 1, 1).setNumberFormat('@');
        sh.getRange(nextRow, 37, 1, 1).setNumberFormat('@');
        sh.getRange(nextRow, 1, 1, AGENT_CASES_HEADERS.length).setValues([newRow]);
        existingMap['ID:' + caseId] = nextRow;
        existingMap['CA:' + ca] = nextRow;
        if (peaMeter) existingMap['PEA:' + peaMeter] = nextRow;
        inserted++;
      }
    });

    logEvent_('INFO', fnName, 'นำเข้า/อัปเดตเคส AgentCases สำเร็จ (ใหม่ ' + inserted + ', อัปเดต ' + updated + ')', '');
    return { ok: true, inserted: inserted, updated: updated, serverTime: ts };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

function importUcubeReports_(records) {
  const fnName = 'importUcubeReports_';
  try {
    const ts = nowBangkok_();
    const seen = {};
    const accepted = [];
    (records || []).forEach(function (record) {
      const peaMeter = normalizeCode_(record.peaMeter);
      if (!peaMeter || seen[peaMeter]) return;
      const anomalyCode = normalizeCode_(record.anomalyCode || '').padStart(2, '0');
      const anomalyMonths = Math.max(1, Number(record.anomalyMonths || 1));
      const anomalyGroup = String(record.anomalyGroup || (
        anomalyMonths > 1 && ['05', '06', '07', '09'].indexOf(anomalyCode) !== -1
          ? 'ABNORMAL_OVER_1M'
          : 'MONTHLY_7D'
      )).toUpperCase();
      if (anomalyGroup === 'ABNORMAL_OVER_1M' &&
          (anomalyMonths <= 1 || ['05', '06', '07', '09'].indexOf(anomalyCode) === -1)) return;
      seen[peaMeter] = true;
      const receivedAt = String(record.receivedAt || ts).slice(0, 10);
      const slaDueDate = String(record.slaDueDate || Utilities.formatDate(
        new Date(new Date(receivedAt + 'T00:00:00+07:00').getTime() + 7 * 86400000),
        CONFIG.TIMEZONE,
        'yyyy-MM-dd'
      ));
      accepted.push(Object.assign({}, record, {
        caseId: String(record.caseId || 'UCUBE-' + (anomalyCode || '00') + '-' + peaMeter),
        peaMeter: peaMeter,
        anomalyCode: anomalyCode || '05',
        anomalyMonths: anomalyMonths,
        reportedReason: String(record.reportedReason || record.anomalyReason || record.remark || ''),
        usageCurrent: parseFloat(String(record.usageCurrent !== undefined ? record.usageCurrent : record.unitUsage || 0).replace(/,/g, '')) || 0,
        anomalyGroup: anomalyGroup,
        feeder: feederFromRecord_(record),
        sourceChannel: 'UCUBE',
        ucubeType: anomalyGroup === 'ABNORMAL_OVER_1M' ? 'NL2' : 'NL1',
        daysOutstanding: Number(record.daysOutstanding || 0),
        receivedAt: receivedAt,
        slaDueDate: slaDueDate,
        finalSource: 'UCUBE_IMPORT'
      }));
    });
    const masterResult = writeUcubeRecordsToMeterSheet_(accepted);
    const agentResult = upsertAgentCases_(accepted);
    if (!agentResult.ok) throw new Error(agentResult.error || 'AgentCases import failed');

    if (masterResult.inserted > 0) {
      const lines = accepted.slice(0, 20).map(function (r) {
        return '• PEA ' + r.peaMeter + ' / รหัส ' + r.anomalyCode + ' — ' + getSlaBadgeText_(r.slaDueDate);
      });
      sendTelegramMessage_([
        '📥 รับรายงาน U-CUBE (' + masterResult.inserted + ' รายการใหม่)',
        'MONTHLY_7D / ABNORMAL_OVER_1M • กำหนดตรวจภายใน 7 วัน',
        lines.join('\n'),
        accepted.length > 20 ? 'และอีก ' + (accepted.length - 20) + ' รายการ' : ''
      ].filter(Boolean).join('\n'));
    }
    return {
      ok: true,
      inserted: masterResult.inserted,
      duplicates: masterResult.duplicates,
      updated: agentResult.updated,
      agentInserted: agentResult.inserted,
      serverTime: ts
    };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

function writeUcubeRecordsToMeterSheet_(records) {
  const ss = getSpreadsheet_();
  const sheetName = 'ข้อมูลมิเตอร์ งานปี 70 (ใหม่)';
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'CA', 'หมายเลข PEA', 'สถานะ', 'รหัส 6 หลัก', 'Installation', 'ชื่อผู้ใช้ไฟ',
      'รูปหน้ามิเตอร์', 'รูปที่ 2', 'รูปที่ 3', 'ที่อยู่', 'วันที่รับเรื่อง',
      'sla_due_date', 'รหัสผิดปกติ', 'กลุ่มรายงาน', 'รอบบิล', 'หน่วยใช้ไฟ',
      'สาเหตุผิดปกติ', 'รูปมิเตอร์ URL'
    ]);
  }
  const fields = {
    ca: ['CA', ['หมายเลขผู้ใช้ไฟ', 'รหัสผู้ใช้ไฟ']],
    peaMeter: ['หมายเลข PEA', ['PEAMeter', 'PEA มิเตอร์', 'รหัสมิเตอร์', 'เลขมิเตอร์']],
    sixDigit: ['รหัส 6 หลัก', ['SixDigit', 'เลข 6 หลัก']],
    installation: ['Installation', ['หมายเลขติดตั้ง']],
    customerName: ['ชื่อผู้ใช้ไฟ', ['CustomerName', 'ชื่อลูกค้า']],
    address: ['ที่อยู่', ['Address', 'สถานที่ใช้ไฟ']],
    receivedAt: ['วันที่รับเรื่อง', ['ReceivedAt', 'วันที่รับรายงาน']],
    slaDueDate: ['sla_due_date', ['SlaDueDate', 'กำหนดตรวจเสร็จ', 'วันครบกำหนด SLA']],
    anomalyCode: ['รหัสผิดปกติ', ['AnomalyCode']],
    anomalyGroup: ['กลุ่มรายงาน', ['AnomalyGroup', 'ReportGroup']],
    billingMonth: ['รอบบิล', ['BillingMonth', 'เดือน']],
    unitUsage: ['หน่วยใช้ไฟ', ['UnitUsage', 'kWh']],
    anomalyReason: ['สาเหตุผิดปกติ', ['AnomalyReason', 'สาเหตุ', 'หมายเหตุ']],
    meterPhotoUrl: ['รูปมิเตอร์ URL', ['MeterPhotoUrl', 'ImageUrl']],
    routeCode: ['MRU', ['RouteCode', 'MRU', 'สายจดหน่วย']],
    feeder: ['Feeder', ['หัวสาย']]
  };
  const headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getDisplayValues()[0];
  const normalize = function (value) {
    return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
  };
  const columns = {};
  Object.keys(fields).forEach(function (key) {
    const entry = fields[key];
    for (let i = 0; i < headers.length; i++) {
      const current = normalize(headers[i]);
      if ([entry[0]].concat(entry[1]).some(function (alias) {
        return current === normalize(alias) || current.indexOf(normalize(alias)) !== -1;
      })) {
        columns[key] = i + 1;
        break;
      }
    }
    if (!columns[key]) {
      columns[key] = sheet.getLastColumn() + 1;
      sheet.getRange(1, columns[key]).setValue(entry[0]);
      headers.push(entry[0]);
    }
  });
  const peaCol = columns.peaMeter;
  const existing = {};
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, peaCol, sheet.getLastRow() - 1, 1).getDisplayValues().forEach(function (r) {
      if (r[0]) existing[normalizeCode_(r[0])] = true;
    });
  }
  let inserted = 0;
  let duplicates = 0;
  records.forEach(function (record) {
    const peaMeter = normalizeCode_(record.peaMeter);
    if (!peaMeter || existing[peaMeter]) {
      duplicates++;
      return;
    }
    const rowNum = sheet.getLastRow() + 1;
    Object.keys(columns).forEach(function (key) {
      const col = columns[key];
      if (SCS_BRIDGE_CONFIG.PROTECTED_IMAGE_COLS.indexOf(col) !== -1) return;
      const value = key === 'feeder'
        ? feederFromRecord_(record)
        : (record[key] === undefined || record[key] === null ? '' : record[key]);
      if (['ca', 'peaMeter', 'sixDigit', 'installation'].indexOf(key) !== -1) {
        sheet.getRange(rowNum, col).setNumberFormat('@');
      }
      sheet.getRange(rowNum, col).setValue(value);
    });
    existing[peaMeter] = true;
    inserted++;
  });
  return { inserted: inserted, duplicates: duplicates };
}

function getSlaBadgeText_(dueDate) {
  const parts = String(dueDate || '').slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return 'กำหนดตรวจภายใน 7 วัน';
  const today = nowBangkok_('yyyy-MM-dd').split('-').map(Number);
  const days = Math.ceil((Date.UTC(parts[0], parts[1] - 1, parts[2]) -
    Date.UTC(today[0], today[1] - 1, today[2])) / 86400000);
  if (days < 0) return 'เกินกำหนด ' + Math.abs(days) + ' วัน';
  if (days < 2) return 'เร่งด่วน < 2 วัน';
  return 'เหลือ ' + days + ' วัน';
}

/**
 * บันทึกการตัดสินใจของผู้ใช้ (NORMAL / DEFECTIVE / FIELD_INSPECT) และแยกเส้นทางอัตโนมัติ:
 *  - DEFECTIVE     -> สร้างใบสับเปลี่ยนมิเตอร์ชำรุด (PDF กันซ้ำ) + ส่งเข้าคิว SCS Agent + อัปเดตชีต
 *  - FIELD_INSPECT -> สร้างหมุดเทพๆ ในแท็บ FieldMapPins (พร้อมใช้บนเว็บ MAP และ AppSheet)
 *  - NORMAL        -> ส่งเข้าคิว SCS Agent เพื่อเตรียมปิดใบงาน + อัปเดตชีต
 */
function submitCaseDecision_(payload) {
  const fnName = 'submitCaseDecision_';
  try {
    const caseId = normalizeCode_(payload.caseId);
    const caInput = normalizeCode_(payload.ca);
    const decision = String(payload.decision || '').trim().toUpperCase();
    const decisionBy = String(payload.decisionBy || 'ผู้ปฏิบัติงานผ่านมือถือ').trim();
    const decisionNote = String(payload.decisionNote || '').trim();
    const baseboardWorkType = String(payload.baseboardWorkType || '').trim();

    if (['NORMAL', 'DEFECTIVE', 'FIELD_INSPECT'].indexOf(decision) === -1) {
      return { ok: false, error: 'ค่าการตัดสินใจไม่ถูกต้อง (ต้องเป็น NORMAL, DEFECTIVE หรือ FIELD_INSPECT)' };
    }

    const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME, AGENT_CASES_HEADERS);
    const rowIdx = findAgentCaseRow_(sh, caseId, caInput);
    if (rowIdx === -1) {
      return { ok: false, error: 'ไม่พบเคสที่ระบุในแท็บ AgentCases: ' + (caseId || caInput) };
    }

    const row = sh.getRange(rowIdx, 1, 1, AGENT_CASES_HEADERS.length).getValues()[0];
    const c = rowToCaseObject_(row);
    const ts = nowBangkok_();

    row[2] = ts;            // UpdatedAt
    row[29] = decision;     // UserDecision
    row[30] = decisionBy;   // DecisionBy
    row[31] = ts;           // DecisionAt
    row[32] = decisionNote; // DecisionNote
    row[44] = 'INITIAL_ANALYSIS';
    if (decision === 'FIELD_INSPECT') {
      row[48] = ['ปรับปรุง M2', 'ปรับปรุง M4'].indexOf(baseboardWorkType) !== -1
        ? baseboardWorkType
        : 'ปรับปรุง M2';
    }

    let replacementDocNo = c.replacementDocNo;
    let replacementPdfUrl = c.replacementPdfUrl;
    let scsQueueStatus = c.scsQueueStatus;
    let pinCreated = false;

    if (decision === 'DEFECTIVE') {
      // 1) สร้างใบสับเปลี่ยนมิเตอร์ชำรุด (PDF กันซ้ำ)
      if (!replacementDocNo) {
        replacementDocNo = 'REP-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + c.ca.slice(-4);
      }
      if (!replacementPdfUrl) {
        replacementPdfUrl = generateDefectApprovalPdf_(
          {
            ca: c.ca,
            peaMeter: c.peaMeter || '-',
            sixDigit: c.sixDigit,
            installation: c.installation,
            customerName: c.customerName,
            address: c.address,
            product: c.meterBrand,
            ampSize: c.ampSize,
            phase: c.phaseWireVolt,
            wire: '',
            volt: '',
            defectReason: '[รหัส ' + c.anomalyCode + ' / ' + c.anomalyMonths + ' เดือน] ' +
              (decisionNote || c.aiSummary || c.reportedReason || 'มิเตอร์ชำรุดจากการวิเคราะห์'),
            signerName: decisionBy
          },
          { fullName: decisionBy, position: 'ผู้ตรวจสอบข้อมูลมิเตอร์ กฟภ.' },
          ts
        );
      }
      row[33] = replacementDocNo;
      row[34] = replacementPdfUrl;

      // 2) ส่งเข้าคิว SCS Agent เพื่อเตรียมปิดใบงาน (บังคับหยุดรอผู้ใช้ยืนยันปิดจริงใน scs.pea.co.th)
      scsQueueStatus = 'QUEUED';
      row[35] = scsQueueStatus;
      enqueuePendingTaskForScs_(c, 'ชำรุด-รอสับเปลี่ยนและปิดงาน SCS', decisionNote || c.aiSummary, ts);

      // 3) บันทึกลง History + InspectionResults + อัปเดตแท็บข้อมูลมิเตอร์อย่างปลอดภัย (ไม่ทับ G, H, I)
      appendInspectionResults_([{
        timestamp: ts,
        ca: c.ca,
        peaMeter: c.peaMeter,
        sixDigit: c.sixDigit,
        installation: c.installation,
        customerName: c.customerName,
        status: 'ชำรุด (สร้างใบสับเปลี่ยน ' + replacementDocNo + ' + ส่งคิว SCS)',
        remark: decisionNote || c.aiSummary
      }], 'mobile_agent_decision');
      safeUpdateMasterMeterSheet_(c.ca, 'ออกใบขออนุมัติแล้ว (' + ts + ')', replacementPdfUrl);

    } else if (decision === 'NORMAL') {
      // ปกติ -> ส่งตรงให้ SCS Agent เตรียมปิดใบงาน
      scsQueueStatus = 'QUEUED';
      row[35] = scsQueueStatus;
      enqueuePendingTaskForScs_(c, 'ปกติ-รอปิดใบงาน SCS', decisionNote || c.aiSummary || 'ตรวจสอบแล้วมิเตอร์ปกติ', ts);

      appendInspectionResults_([{
        timestamp: ts,
        ca: c.ca,
        peaMeter: c.peaMeter,
        sixDigit: c.sixDigit,
        installation: c.installation,
        customerName: c.customerName,
        status: 'ปกติ (ส่งคิว SCS ปิดใบงาน)',
        remark: decisionNote || c.aiSummary
      }], 'mobile_agent_decision');

    } else if (decision === 'FIELD_INSPECT') {
      // ออกไปตรวจสอบหน้างาน -> ปักหมุดลงแท็บ FieldMapPins ("หมุดเทพๆ MAP" + AppSheet)
      row[37] = 'PINNED';
      c.baseboardWorkType = row[48];
      upsertFieldMapPin_(c, decisionNote, ts);
      pinCreated = true;

      appendInspectionResults_([{
        timestamp: ts,
        ca: c.ca,
        peaMeter: c.peaMeter,
        sixDigit: c.sixDigit,
        installation: c.installation,
        customerName: c.customerName,
        status: 'ส่งตรวจสอบหน้างาน (ปักหมุดแผนที่แล้ว)',
        remark: decisionNote || c.aiSummary
      }], 'mobile_agent_decision');
    }

    sh.getRange(rowIdx, 1, 1, AGENT_CASES_HEADERS.length).setValues([row]);
    syncPendingTasksWithInspectionResults();

    logEvent_('INFO', fnName, 'บันทึกการตัดสินใจ ' + decision + ' สำหรับ CA: ' + c.ca, {
      replacementDocNo: replacementDocNo,
      scsQueueStatus: scsQueueStatus,
      pinCreated: pinCreated
    });

    return {
      ok: true,
      caseId: c.caseId,
      ca: c.ca,
      decision: decision,
      replacementDocNo: replacementDocNo,
      replacementPdfUrl: replacementPdfUrl,
      scsQueueStatus: scsQueueStatus,
      pinCreated: pinCreated,
      baseboardWorkType: c.baseboardWorkType || '',
      updatedAt: ts
    };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

/**
 * บันทึกผลการตรวจสอบหน้างาน (จากเว็บเบราว์เซอร์มือถือ หรือซิงก์จาก AppSheet)
 * พร้อมอัปเดตเข้า AgentCases, FieldMapPins, InspectionResults, PendingTasks
 * และส่งต่อไปสร้างใบสับเปลี่ยน/คิว SCS อัตโนมัติตามผลตรวจจริง
 */
function submitFieldInspectionResult_(payload) {
  const fnName = 'submitFieldInspectionResult_';
  try {
    const caseId = normalizeCode_(payload.caseId);
    const caInput = normalizeCode_(payload.ca);
    const fieldResult = String(payload.fieldResult || '').trim(); // ปกติ | ชำรุด | จดหน่วยคลาดเคลื่อน | ละเมิดการใช้ไฟ
    const actualReading = payload.actualReading !== undefined && payload.actualReading !== null && payload.actualReading !== ''
      ? Number(payload.actualReading)
      : '';
    const sealIntact = payload.sealIntact === false ? 'ชำรุด' : 'ปกติ';
    const fieldNote = String(payload.fieldNote || '').trim();
    const fieldPhotoUrl = String(payload.fieldPhotoUrl || '').trim();
    const baseboardWorkType = String(payload.baseboardWorkType || '').trim();
    const inspectedBy = String(payload.inspectedBy || 'ช่างภาคสนาม').trim();
    const updatedVia = String(payload.updatedVia || 'WebBrowser').trim();
    const ts = nowBangkok_();

    if (!fieldResult) {
      return { ok: false, error: 'กรุณาระบุผลการตรวจสอบหน้างาน' };
    }

    const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.CASES_SHEET_NAME, AGENT_CASES_HEADERS);
    const rowIdx = findAgentCaseRow_(sh, caseId, caInput);
    if (rowIdx === -1) {
      return { ok: false, error: 'ไม่พบเคสในแท็บ AgentCases: ' + (caseId || caInput) };
    }

    const row = sh.getRange(rowIdx, 1, 1, AGENT_CASES_HEADERS.length).getValues()[0];
    const c = rowToCaseObject_(row);
    const selectedBaseboardWorkType = ['ปรับปรุง M2', 'ปรับปรุง M4'].indexOf(baseboardWorkType) !== -1
      ? baseboardWorkType
      : (c.baseboardWorkType || '');

    const isDefective = fieldResult.indexOf('ชำรุด') !== -1 || fieldResult.indexOf('ละเมิด') !== -1;
    let replacementDocNo = c.replacementDocNo;
    let replacementPdfUrl = c.replacementPdfUrl;

    row[2] = ts;
    if (payload.latitude && payload.longitude) {
      row[22] = Number(payload.latitude);
      row[23] = Number(payload.longitude);
      row[24] = formatLatLong_(payload.latitude, payload.longitude);
      c.latitude = Number(payload.latitude);
      c.longitude = Number(payload.longitude);
      c.latLong = row[24];
    }
    row[37] = 'INSPECTED';
    row[38] = fieldResult;
    row[39] = actualReading;
    row[40] = fieldNote;
    if (fieldPhotoUrl) row[41] = fieldPhotoUrl;
    row[42] = inspectedBy;
    row[43] = ts;
    row[44] = updatedVia === 'AppSheet' ? 'APPSHEET_FIELD' : 'WEB_FIELD';
    if (selectedBaseboardWorkType) row[48] = selectedBaseboardWorkType;
    c.baseboardWorkType = selectedBaseboardWorkType;
    const scsRemark = [
      fieldResult,
      'หน่วยจริง: ' + (actualReading === '' ? '-' : actualReading),
      'ซีล: ' + sealIntact,
      selectedBaseboardWorkType ? 'งานไม้แป้น: ' + selectedBaseboardWorkType : '',
      fieldNote
    ].filter(Boolean).join(' | ');

    // ส่งต่อเส้นทางหลังตรวจหน้างานเสร็จ
    if (isDefective) {
      if (!replacementDocNo) {
        replacementDocNo = 'REP-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + c.ca.slice(-4);
      }
      if (!replacementPdfUrl) {
        replacementPdfUrl = generateDefectApprovalPdf_(
          {
            ca: c.ca,
            peaMeter: c.peaMeter || '-',
            sixDigit: c.sixDigit,
            installation: c.installation,
            customerName: c.customerName,
            address: c.address,
            product: c.meterBrand,
            ampSize: c.ampSize,
            phase: c.phaseWireVolt,
            wire: '',
            volt: '',
            defectReason: '[ผลตรวจหน้างาน: ' + fieldResult + '] เลขหน่วย ' + (actualReading || '-') + ' | ' + fieldNote,
            signerName: inspectedBy
          },
          { fullName: inspectedBy, position: 'ช่างตรวจสอบมิเตอร์ภาคสนาม' },
          ts
        );
      }
      row[33] = replacementDocNo;
      row[34] = replacementPdfUrl;
      row[35] = 'QUEUED';
      enqueuePendingTaskForScs_(c, 'ตรวจหน้างาน-ชำรุด (รอปิดงาน SCS)', scsRemark, ts);
      safeUpdateMasterMeterSheet_(c.ca, 'ออกใบขออนุมัติแล้ว (' + ts + ')', replacementPdfUrl);
    } else {
      row[35] = 'QUEUED';
      enqueuePendingTaskForScs_(c, 'ตรวจหน้างาน-ปกติ (รอปิดงาน SCS)', scsRemark, ts);
    }

    sh.getRange(rowIdx, 1, 1, AGENT_CASES_HEADERS.length).setValues([row]);

    // อัปเดตแท็บ FieldMapPins ด้วย (ให้ AppSheet และ MAP เห็นสถานะล่าสุดตรงกัน)
    updateFieldMapPinResult_(c.caseId, c.ca, {
      pinStatus: isDefective ? 'ตรวจแล้ว-ชำรุด' : 'ตรวจแล้ว-ปกติ',
      fieldResult: fieldResult,
      actualReading: actualReading,
      sealIntact: sealIntact,
      fieldNote: fieldNote,
      fieldPhotoUrl: fieldPhotoUrl,
      inspectedBy: inspectedBy,
      inspectedAt: ts,
      updatedVia: updatedVia,
      baseboardWorkType: selectedBaseboardWorkType
    });

    // อัปเดตชีต InspectionResults และ PendingTasks
    appendInspectionResults_([{
      timestamp: ts,
      ca: c.ca,
      peaMeter: c.peaMeter,
      sixDigit: c.sixDigit,
      installation: c.installation,
      customerName: c.customerName,
      status: 'ตรวจหน้างานแล้ว: ' + fieldResult,
      remark: scsRemark
    }], updatedVia === 'AppSheet' ? 'appsheet_field_inspection' : 'web_field_inspection');
    updateMasterMeterFieldResult_(c, {
      fieldResult: fieldResult,
      actualReading: actualReading,
      fieldNote: fieldNote,
      inspectedBy: inspectedBy,
      inspectedAt: ts,
      baseboardWorkType: selectedBaseboardWorkType,
      latLong: c.latLong
    });
    syncPendingTasksWithInspectionResults();

    logEvent_('INFO', fnName, 'บันทึกผลตรวจหน้างานสำเร็จ CA: ' + c.ca + ' (' + fieldResult + ')', {
      via: updatedVia,
      replacementDocNo: replacementDocNo
    });

    return {
      ok: true,
      caseId: c.caseId,
      ca: c.ca,
      fieldResult: fieldResult,
      replacementDocNo: replacementDocNo,
      replacementPdfUrl: replacementPdfUrl,
      scsQueueStatus: 'QUEUED',
      inspectedAt: ts
    };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

/**
 * ซิงก์แถวที่ช่างบันทึกผ่าน AppSheet ในแท็บ FieldMapPins (SyncedToMaster != YES) กลับเข้า AgentCases & ชีตหลัก
 * สามารถตั้ง Time-driven Trigger ทุก 5-10 นาที หรือเรียกผ่านปุ่มบนเว็บเบราว์เซอร์ได้
 */
function syncAppSheetFieldResultsToMaster() {
  const fnName = 'syncAppSheetFieldResultsToMaster';
  try {
    const pinSh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.MAP_PINS_SHEET_NAME, FIELD_MAP_PINS_HEADERS);
    if (pinSh.getLastRow() < 2) {
      return { ok: true, synced: 0 };
    }
    const rows = pinSh.getRange(2, 1, pinSh.getLastRow() - 1, FIELD_MAP_PINS_HEADERS.length).getValues();
    let synced = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const fieldResult = String(r[17] || '').trim();
      const syncedFlag = String(r[25] || '').trim().toUpperCase();
      if (!fieldResult || syncedFlag === 'YES') continue;

      const res = submitFieldInspectionResult_({
        caseId: normalizeCode_(r[1]),
        ca: normalizeCode_(r[2]),
        fieldResult: fieldResult,
        actualReading: r[18],
        sealIntact: String(r[19] || '') !== 'ชำรุด',
        fieldNote: String(r[20] || ''),
        fieldPhotoUrl: String(r[21] || ''),
        baseboardWorkType: String(r[26] || ''),
        inspectedBy: String(r[22] || 'AppSheet Field Tech'),
        updatedVia: 'AppSheet'
      });

      if (res.ok) {
        pinSh.getRange(i + 2, 26).setValue('YES');
        synced++;
      }
    }

    logEvent_('INFO', fnName, 'ซิงก์ผลตรวจจาก AppSheet สำเร็จ ' + synced + ' รายการ', '');
    return { ok: true, synced: synced };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}

/**
 * คิวคำสั่งงานระหว่าง Mobile Web Browser -> Office PC Agent Bridge (python_bot/mobile_agent_bridge.py)
 */
function enqueueAgentCommand_(payload) {
  const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.COMMANDS_SHEET_NAME, AGENT_COMMANDS_HEADERS);
  const ts = nowBangkok_();
  const cmdId = 'CMD-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + Math.floor(Math.random() * 900 + 100);
  const cmdType = String(payload.commandType || 'SYNC_SHEETS').trim().toUpperCase();
  const requestedBy = String(payload.requestedBy || 'Mobile Browser User').trim();
  const cmdPayload = payload.payload || {};

  sh.appendRow([
    cmdId,
    ts,
    cmdType,
    JSON.stringify(cmdPayload),
    requestedBy,
    'QUEUED',
    '',
    ts,
    'รอคอมพิวเตอร์สำนักงาน (Office Agent Bridge) รับงาน'
  ]);
  logEvent_('INFO', 'enqueueAgentCommand_', 'สร้างคำสั่งงาน Agent: ' + cmdType, { cmdId: cmdId });
  return { ok: true, commandId: cmdId, status: 'QUEUED', createdAt: ts };
}

function pollQueuedAgentCommands_(workerId) {
  const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.COMMANDS_SHEET_NAME, AGENT_COMMANDS_HEADERS);
  const items = [];
  if (sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, AGENT_COMMANDS_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][5] || '').toUpperCase() === 'QUEUED') {
        let p = {};
        try { p = rows[i][3] ? JSON.parse(String(rows[i][3])) : {}; } catch (e) {}
        items.push({
          rowNum: i + 2,
          commandId: String(rows[i][0] || ''),
          createdAt: String(rows[i][1] || ''),
          commandType: String(rows[i][2] || ''),
          payload: p,
          requestedBy: String(rows[i][4] || '')
        });
      }
    }
  }
  return { ok: true, workerId: String(workerId || ''), count: items.length, commands: items };
}

function updateAgentCommandStatus_(payload) {
  const sh = getOrCreateMobileSheet_(MOBILE_AGENT_CONFIG.COMMANDS_SHEET_NAME, AGENT_COMMANDS_HEADERS);
  const cmdId = normalizeCode_(payload.commandId);
  if (!cmdId || sh.getLastRow() < 2) {
    return { ok: false, error: 'ไม่พบ CommandID: ' + cmdId };
  }
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (normalizeCode_(ids[i][0]) === cmdId) {
      const rowNum = i + 2;
      sh.getRange(rowNum, 6, 1, 4).setValues([[
        String(payload.status || 'DONE').toUpperCase(),
        String(payload.workerId || ''),
        nowBangkok_(),
        String(payload.resultMessage || '')
      ]]);
      return { ok: true, commandId: cmdId };
    }
  }
  return { ok: false, error: 'ไม่พบ CommandID: ' + cmdId };
}

// ============================================================================
// Internal Helpers (Strict PEA Year 70 Guardrails)
// ============================================================================

function findAgentCaseRow_(sheet, caseId, ca) {
  if (sheet.getLastRow() < 2) return -1;
  const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  for (let i = 0; i < vals.length; i++) {
    if (caseId && normalizeCode_(vals[i][0]) === caseId) return i + 2;
  }
  for (let i = 0; i < vals.length; i++) {
    if (ca && normalizeCode_(vals[i][3]) === ca) return i + 2;
  }
  return -1;
}

function upsertFieldMapPin_(c, note, ts) {
  upsertMapPinInSheet_(MOBILE_AGENT_CONFIG.MAP_PINS_SHEET_NAME, c, note, ts);
  upsertMapPinInSheet_(MOBILE_AGENT_CONFIG.MAP_PINS_EXPORT_SHEET_NAME, c, note, ts);
}

function upsertMapPinInSheet_(sheetName, c, note, ts) {
  const pinSh = getOrCreateMobileSheet_(sheetName, FIELD_MAP_PINS_HEADERS);
  const lat = c.latitude !== null ? c.latitude : '';
  const lng = c.longitude !== null ? c.longitude : '';
  const latLong = formatLatLong_(lat, lng);
  const gmapsUrl = latLong ? ('https://www.google.com/maps?q=' + latLong) : '';
  const pinId = 'PIN-' + c.ca;

  let foundRow = -1;
  if (pinSh.getLastRow() >= 2) {
    const ids = pinSh.getRange(2, 1, pinSh.getLastRow() - 1, 3).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (normalizeCode_(ids[i][1]) === c.caseId || normalizeCode_(ids[i][2]) === c.ca) {
        foundRow = i + 2;
        break;
      }
    }
  }

  const pinRow = [
    pinId,
    c.caseId,
    c.ca,
    c.peaMeter,
    c.sixDigit,
    c.customerName,
    c.address,
    c.anomalyCode,
    c.anomalyMonths,
    c.reportedReason,
    note || c.aiSummary,
    lat,
    lng,
    latLong,
    gmapsUrl,
    c.meterPhotoUrl,
    'รอตรวจสอบ',
    '',
    '',
    'ปกติ',
    '',
    '',
    '',
    '',
    'WebBrowser',
    'NO',
    c.baseboardWorkType || '',
    c.anomalyGroup || '',
    c.receivedAt || '',
    c.slaDueDate || '',
    parseFeederCode_(c.feeder || c.routeCode)
  ];

  if (foundRow > 0) {
    pinSh.getRange(foundRow, 3, 1, 3).setNumberFormat('@');
    pinSh.getRange(foundRow, 8, 1, 1).setNumberFormat('@');
    pinSh.getRange(foundRow, 1, 1, 17).setValues([pinRow.slice(0, 17)]);
    pinSh.getRange(foundRow, 27, 1, 4).setValues([pinRow.slice(26, 30)]);
    pinSh.getRange(foundRow, 31).setNumberFormat('@').setValue(pinRow[30]);
  } else {
    const nextRow = pinSh.getLastRow() + 1;
    pinSh.getRange(nextRow, 3, 1, 3).setNumberFormat('@');
    pinSh.getRange(nextRow, 8, 1, 1).setNumberFormat('@');
    pinSh.getRange(nextRow, 31).setNumberFormat('@');
    pinSh.getRange(nextRow, 1, 1, FIELD_MAP_PINS_HEADERS.length).setValues([pinRow]);
  }
}

function updateFieldMapPinResult_(caseId, ca, data) {
  updateMapPinResultInSheet_(MOBILE_AGENT_CONFIG.MAP_PINS_SHEET_NAME, caseId, ca, data);
  updateMapPinResultInSheet_(MOBILE_AGENT_CONFIG.MAP_PINS_EXPORT_SHEET_NAME, caseId, ca, data);
}

function updateMapPinResultInSheet_(sheetName, caseId, ca, data) {
  const pinSh = getOrCreateMobileSheet_(sheetName, FIELD_MAP_PINS_HEADERS);
  if (pinSh.getLastRow() < 2) return;
  const ids = pinSh.getRange(2, 1, pinSh.getLastRow() - 1, 3).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (normalizeCode_(ids[i][1]) === caseId || normalizeCode_(ids[i][2]) === ca) {
      const rowNum = i + 2;
      pinSh.getRange(rowNum, 17, 1, 10).setValues([[
        data.pinStatus,
        data.fieldResult,
        data.actualReading,
        data.sealIntact,
        data.fieldNote,
        data.fieldPhotoUrl,
        data.inspectedBy,
        data.inspectedAt,
        data.updatedVia,
        'YES'
      ]]);
      pinSh.getRange(rowNum, 27).setValue(data.baseboardWorkType || '');
      return;
    }
  }
}

function enqueuePendingTaskForScs_(c, statusLabel, remark, ts) {
  const ss = getSpreadsheet_();
  const pendingSheet = ss.getSheetByName(CONFIG.PENDING_SHEET_NAME);
  if (!pendingSheet) return;
  const taskId = c.scsTicketId || ('SCS-Q-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMddHHmmss') + '-' + c.ca.slice(-4));
  const nextRow = pendingSheet.getLastRow() + 1;
  pendingSheet.getRange(nextRow, 2, 1, 3).setNumberFormat('@');
  pendingSheet.getRange(nextRow, 1, 1, 11).setValues([[
    taskId,
    c.ca,
    c.peaMeter,
    c.sixDigit,
    c.customerName,
    c.address,
    '[รหัส ' + c.anomalyCode + '/' + c.anomalyMonths + 'ด.] ' + (remark || c.reportedReason),
    statusLabel,
    ts,
    'ส่งเข้าคิว SCS Agent จาก Mobile Web Agent',
    ''
  ]]);
}

/**
 * อัปเดตสถานะใบขออนุมัติในแท็บ "ข้อมูลมิเตอร์" อย่างปลอดภัย:
 * - ห้ามเขียนทับคอลัมน์รูปภาพ G (7), H (8), I (9) เด็ดขาด
 * - ข้ามทันทีหากคอลัมน์ C มีข้อความ "ออกใบขออนุมัติแล้ว"
 */
function safeUpdateMasterMeterSheet_(ca, colCValue, pdfUrl) {
  const ss = getSpreadsheet_();
  const meterSheet = ss.getSheetByName('ข้อมูลมิเตอร์');
  if (!meterSheet || meterSheet.getLastRow() < 2) return;

  assertNotImageColumn_(APPROVAL_PDF_CONFIG.COL_STATUS_PDF);
  assertNotImageColumn_(APPROVAL_PDF_CONFIG.COL_PDF_URL);

  const lastRow = meterSheet.getLastRow();
  const caVals = meterSheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < caVals.length; i++) {
    if (normalizeCode_(caVals[i][0]) === ca) {
      const rowNum = i + 2;
      const existingC = String(meterSheet.getRange(rowNum, APPROVAL_PDF_CONFIG.COL_STATUS_PDF).getValue() || '');
      if (isApprovalPdfAlreadyIssued_(existingC)) {
        return; // กติกาเหล็ก Idempotency: ห้ามออกซ้ำ
      }
      // เขียนเฉพาะเซลล์คอลัมน์ C และ M ไม่แตะ G, H, I เด็ดขาด
      meterSheet.getRange(rowNum, APPROVAL_PDF_CONFIG.COL_STATUS_PDF).setValue(colCValue);
      if (pdfUrl) {
        meterSheet.getRange(rowNum, APPROVAL_PDF_CONFIG.COL_PDF_URL).setValue(pdfUrl);
      }
      return;
    }
  }
}

function updateMasterMeterFieldResult_(c, result) {
  const ss = getSpreadsheet_();
  const sheet =
    ss.getSheetByName('งานตรวจสอบมิเตอร์ชำรุดปี 70') ||
    ss.getSheetByName('ข้อมูลมิเตอร์ งานปี 70 (ใหม่)') ||
    ss.getSheetByName('ข้อมูลมิเตอร์');
  if (!sheet || sheet.getLastRow() < 2) return false;
  const headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0];
  const normalize = function (value) {
    return String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
  };
  const findCol = function (aliases) {
    for (let i = 0; i < headers.length; i++) {
      const current = normalize(headers[i]);
      if (aliases.some(function (alias) {
        return current === normalize(alias) || current.indexOf(normalize(alias)) !== -1;
      })) return i + 1;
    }
    return 0;
  };
  const peaCol = findCol(['หมายเลข PEA', 'PEAMeter', 'PEA มิเตอร์', 'รหัสมิเตอร์', 'เลขมิเตอร์']);
  if (!peaCol) throw new Error('ไม่พบคอลัมน์หมายเลข PEA ในชีตหลักสำหรับอัปเดตผลตรวจ');
  const fields = [
    { key: 'fieldResult', header: 'ผลตรวจหน้างาน' },
    { key: 'actualReading', header: 'เลขหน่วยตรวจจริง' },
    { key: 'fieldNote', header: 'หมายเหตุผลตรวจ' },
    { key: 'inspectedBy', header: 'ผู้ตรวจหน้างาน' },
    { key: 'inspectedAt', header: 'วันที่ตรวจหน้างาน' },
    { key: 'baseboardWorkType', header: 'งานไม้แป้น' },
    { key: 'latLong', header: 'พิกัดตรวจหน้างาน' }
  ];
  const columns = {};
  fields.forEach(function (field) {
    let col = findCol([field.header, field.key]);
    if (!col) {
      col = sheet.getLastColumn() + 1;
      sheet.getRange(1, col).setValue(field.header);
      headers.push(field.header);
    }
    columns[field.key] = col;
  });
  const peaValues = sheet.getRange(2, peaCol, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < peaValues.length; i++) {
    if (normalizeCode_(peaValues[i][0]) !== normalizeCode_(c.peaMeter)) continue;
    fields.forEach(function (field) {
      const col = columns[field.key];
      if (SCS_BRIDGE_CONFIG.PROTECTED_IMAGE_COLS.indexOf(col) !== -1) return;
      sheet.getRange(i + 2, col).setValue(result[field.key] === undefined ? '' : result[field.key]);
    });
    return true;
  }
  logEvent_('WARN', 'updateMasterMeterFieldResult_', 'ไม่พบหมายเลข PEA ในชีตหลัก: ' + c.peaMeter, '');
  return false;
}
