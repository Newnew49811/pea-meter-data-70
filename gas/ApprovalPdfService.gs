/**
 * ============================================================================
 * ApprovalPdfService.gs — บริการออกใบขออนุมัติเปลี่ยนมิเตอร์ชำรุด (PDF) งานปี 70
 *
 * กติกาเหล็กที่บังคับใช้อย่างเข้มงวด:
 *  1. ป้องกันการทำงานซ้ำ (Idempotency): ข้ามทันทีหากคอลัมน์ C มีข้อความ "ออกใบขออนุมัติแล้ว"
 *  2. ห้ามเขียนทับคอลัมน์รูปภาพ G, H, I ในแท็บ "ข้อมูลมิเตอร์" เด็ดขาด
 *  3. รักษาเลข 0 นำหน้า (CA, รหัส 6 หลัก, เลข PEA) เป็น String เสมอ
 *  4. ใช้เขตเวลา Asia/Bangkok และข้อมูลลับผ่าน PropertiesService เท่านั้น
 * ============================================================================
 */

const APPROVAL_PDF_CONFIG = Object.freeze({
  METER_DATA_SHEET_NAME: 'ข้อมูลมิเตอร์',
  COL_STATUS_PDF: 3,      // คอลัมน์ C: สถานะออกใบขออนุมัติ
  COL_PDF_URL: 13,        // คอลัมน์ M: ลิงก์ไฟล์ PDF (ปรับให้ตรงชีตจริงได้ แต่ห้ามทับ G=7, H=8, I=9)
  PROTECTED_IMAGE_COLS: [7, 8, 9], // คอลัมน์ G, H, I (รูปภาพ — ห้ามเขียนทับเด็ดขาด)
  DONE_MARKER: 'ออกใบขออนุมัติแล้ว'
});

/**
 * ตรวจสอบความปลอดภัยก่อนเขียนลงคอลัมน์ใดๆ ในแท็บ ข้อมูลมิเตอร์
 */
function assertNotImageColumn_(colIndex) {
  if (APPROVAL_PDF_CONFIG.PROTECTED_IMAGE_COLS.indexOf(colIndex) !== -1) {
    throw new Error('กติกาเหล็ก: ไม่อนุญาตให้เขียนทับคอลัมน์รูปภาพ G (7), H (8), I (9)');
  }
}

/**
 * ตรวจสอบว่าแถวนี้เคยออกใบขออนุมัติ PDF แล้วหรือยัง (คอลัมน์ C)
 */
function isApprovalPdfAlreadyIssued_(colCValue) {
  return String(colCValue || '').indexOf(APPROVAL_PDF_CONFIG.DONE_MARKER) !== -1;
}

/**
 * ออกใบขออนุมัติ PDF แบบกลุ่มจากแท็บ "ข้อมูลมิเตอร์" โดยข้ามแถวที่คอลัมน์ C มี "ออกใบขออนุมัติแล้ว"
 * และไม่แตะคอลัมน์รูปภาพ G, H, I
 */
function batchGenerateYear70ApprovalPdfs(maxPerRun) {
  const fnName = 'batchGenerateYear70ApprovalPdfs';
  const limit = Number(maxPerRun) > 0 ? Number(maxPerRun) : 20;

  try {
    const ss = getSpreadsheet_();
    const sheet = ss.getSheetByName(APPROVAL_PDF_CONFIG.METER_DATA_SHEET_NAME);
    if (!sheet || sheet.getLastRow() < 2) {
      return { ok: true, processed: 0, skipped: 0, message: 'ไม่พบข้อมูลในแท็บ ' + APPROVAL_PDF_CONFIG.METER_DATA_SHEET_NAME };
    }

    assertNotImageColumn_(APPROVAL_PDF_CONFIG.COL_STATUS_PDF);
    assertNotImageColumn_(APPROVAL_PDF_CONFIG.COL_PDF_URL);

    const lastRow = sheet.getLastRow();
    const numCols = Math.max(sheet.getLastColumn(), 14);
    const values = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();

    let processed = 0;
    let skipped = 0;
    const issuedItems = [];

    for (let i = 0; i < values.length; i++) {
      if (processed >= limit) break;

      const row = values[i];
      const rowNum = i + 2;
      const colC = String(row[APPROVAL_PDF_CONFIG.COL_STATUS_PDF - 1] || '').trim();

      // กติกาเหล็ก Idempotency: ข้ามทันทีหากคอลัมน์ C มี "ออกใบขออนุมัติแล้ว"
      if (isApprovalPdfAlreadyIssued_(colC)) {
        skipped++;
        continue;
      }

      // อ่านข้อมูลจากคอลัมน์มาตรฐาน (ปรับดัชนีได้ตามหัวคอลัมน์จริง โดยไม่อ่าน/เขียนทับ G, H, I)
      const ca = normalizeCode_(row[0]);         // คอลัมน์ A: CA
      const peaMeter = normalizeCode_(row[1]);   // คอลัมน์ B: PEA มิเตอร์
      const sixDigit = normalizeCode_(row[3]);   // คอลัมน์ D: รหัส 6 หลัก
      const customerName = String(row[4] || '').trim(); // คอลัมน์ E: ชื่อผู้ใช้ไฟ
      const defectReason = String(row[5] || '').trim(); // คอลัมน์ F: สาเหตุชำรุด / หมายเหตุ
      const address = String(row[9] || '').trim();      // คอลัมน์ J: ที่อยู่ (ข้าม G, H, I)

      if (!ca || !defectReason) {
        skipped++;
        continue;
      }

      const ts = nowBangkok_();
      const pdfUrl = generateDefectApprovalPdf_(
        {
          ca: ca,
          peaMeter: peaMeter || '-',
          sixDigit: sixDigit,
          installation: '',
          customerName: customerName,
          address: address,
          product: '',
          ampSize: '',
          phase: '',
          wire: '',
          volt: '',
          defectReason: defectReason,
          signerName: 'ระบบอัตโนมัติงานมิเตอร์ ปี 70'
        },
        { fullName: 'ระบบอัตโนมัติงานมิเตอร์ ปี 70', position: 'การไฟฟ้าส่วนภูมิภาค' },
        ts
      );

      // เขียนเฉพาะคอลัมน์ C และคอลัมน์ M (ห้ามเขียนทั้งแถว เพื่อไม่ให้กระทบคอลัมน์รูปภาพ G, H, I!)
      sheet.getRange(rowNum, APPROVAL_PDF_CONFIG.COL_STATUS_PDF)
        .setValue(APPROVAL_PDF_CONFIG.DONE_MARKER + ' (' + ts + ')');
      if (pdfUrl) {
        sheet.getRange(rowNum, APPROVAL_PDF_CONFIG.COL_PDF_URL).setValue(pdfUrl);
      }

      processed++;
      issuedItems.push({ row: rowNum, ca: ca, peaMeter: peaMeter, pdfUrl: pdfUrl });
    }

    logEvent_('INFO', fnName, 'ออกใบขออนุมัติ PDF สำเร็จ ' + processed + ' รายการ (ข้าม ' + skipped + ')', {
      processed: processed,
      skipped: skipped
    });
    return { ok: true, processed: processed, skipped: skipped, items: issuedItems };
  } catch (err) {
    logEvent_('ERROR', fnName, err.message, err.stack || '');
    return { ok: false, error: err.message };
  }
}
