import * as XLSX from "xlsx";
import type { AnomalyCode, AnomalyMonths, MeterAgentCase } from "../types/agent";
import { analyzeCaseRuleBased, computeAvgAndDelta } from "./aiAgentAnalyzer";
import { parseFeederCode } from "./feeder";

const HEADER_ALIASES: Record<string, string[]> = {
  ca: ["ca", "หมายเลขผู้ใช้ไฟ", "บัญชีแสดงสัญญา", "contractaccount", "canumber"],
  peaMeter: ["pea", "peameter", "รหัสมิเตอร์", "เลขมิเตอร์", "meterno"],
  sixDigit: ["sixdigit", "6หลัก", "เลข6หลัก", "serial"],
  installation: ["installation", "หมายเลขติดตั้ง", "รหัสติดตั้ง"],
  customerName: ["customername", "ชื่อผู้ใช้ไฟ", "ชื่อ-สกุล", "ชื่อลูกค้า"],
  address: ["address", "ที่อยู่", "สถานที่ใช้ไฟ"],
  routeCode: ["route", "routecode", "สายจดหน่วย", "mru"],
  feeder: ["feeder", "หัวสาย"],
  meterBrand: ["product", "brand", "meterbrand", "ยี่ห้อ", "รุ่นมิเตอร์"],
  ampSize: ["amp", "ampsize", "ขนาดแอมป์", "ขนาดมิเตอร์"],
  phaseWireVolt: ["phase", "เฟส", "phasewirevolt"],
  anomalyCode: ["anomalycode", "code", "รหัสผิดปกติ", "รหัส", "im01code", "reasoncode"],
  anomalyMonths: ["anomalymonths", "months", "จำนวนเดือน", "เดือนผิดปกติ"],
  reportedReason: ["reportedreason", "reason", "สาเหตุ", "หมายเหตุ", "remark"],
  usageM3: ["usagem3", "m3", "m-3", "ย้อนหลัง3เดือน"],
  usageM2: ["usagem2", "m2", "m-2", "ย้อนหลัง2เดือน"],
  usageM1: ["usagem1", "m1", "m-1", "ย้อนหลัง1เดือน"],
  usageCurrent: ["usagecurrent", "current", "หน่วยปัจจุบัน", "หน่วยเดือนนี้", "kwh"],
  meterPhotoUrl: ["meterphotourl", "photo", "รูปถ่าย", "รูปมิเตอร์", "imageurl"],
  latitude: ["latitude", "lat", "ละติจูด"],
  longitude: ["longitude", "lng", "lon", "ลองจิจูด"],
  latLong: ["latlong", "พิกัด", "gps"],
};

function matchKey(header: string): string | null {
  const norm = header.toLowerCase().replace(/[\s_-]+/g, "");
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((a) => norm === a || norm.includes(a))) {
      return field;
    }
  }
  return null;
}

function normalizeTextCode(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

function parseAnomalyCode(val: unknown): AnomalyCode | null {
  const digits = String(val ?? "").replace(/\D+/g, "");
  const code = digits.slice(-2).padStart(2, "0");
  if (code === "05" || code === "06" || code === "07" || code === "09") return code;
  return null;
}

function parseAnomalyMonths(val: unknown): AnomalyMonths {
  const num = Math.round(Number(String(val ?? "1").replace(/[^\d.]/g, "")) || 1);
  if (num <= 1) return 1;
  if (num === 2) return 2;
  return 3;
}

function parseNum(val: unknown): number {
  const n = Number(String(val ?? "0").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function parseCoords(
  latVal: unknown,
  lngVal: unknown,
  latLongVal: unknown
): { lat: number | null; lng: number | null; latLong: string } {
  const lat = Number(String(latVal ?? "").trim());
  const lng = Number(String(lngVal ?? "").trim());
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return { lat, lng, latLong: `${lat.toFixed(6)},${lng.toFixed(6)}` };
  }
  const m = String(latLongVal ?? "").match(/(-?\d+\.\d+)\s*[,\s]\s*(-?\d+\.\d+)/);
  if (m) {
    const la = Number(m[1]);
    const ln = Number(m[2]);
    return { lat: la, lng: ln, latLong: `${la.toFixed(6)},${ln.toFixed(6)}` };
  }
  return { lat: null, lng: null, latLong: "" };
}

export async function parseIm01SpreadsheetFile(
  file: File,
  allowedCodes: AnomalyCode[],
  allowedMonths: AnomalyMonths[]
): Promise<MeterAgentCase[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", raw: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
    raw: false,
    defval: "",
  });

  const nowStr = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" });
  const results: MeterAgentCase[] = [];

  for (const row of rows) {
    const mapped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const fk = matchKey(k);
      if (fk && mapped[fk] === undefined) mapped[fk] = v;
    }

    const ca = normalizeTextCode(mapped.ca);
    if (!ca) continue;

    const code = parseAnomalyCode(mapped.anomalyCode ?? "06");
    if (!code || !allowedCodes.includes(code)) continue;

    const months = parseAnomalyMonths(mapped.anomalyMonths ?? 1);
    if (!allowedMonths.includes(months)) continue;

    const usageM3 = parseNum(mapped.usageM3);
    const usageM2 = parseNum(mapped.usageM2);
    const usageM1 = parseNum(mapped.usageM1);
    const usageCurrent = parseNum(mapped.usageCurrent);
    const { avg3m } = computeAvgAndDelta(usageM3, usageM2, usageM1, usageCurrent);
    const coords = parseCoords(mapped.latitude, mapped.longitude, mapped.latLong);
    const meterPhotoUrl = normalizeTextCode(mapped.meterPhotoUrl);
    const reportedReason = normalizeTextCode(mapped.reportedReason);

    const aiDetails = analyzeCaseRuleBased({
      ca,
      peaMeter: normalizeTextCode(mapped.peaMeter),
      customerName: normalizeTextCode(mapped.customerName),
      anomalyCode: code,
      anomalyMonths: months,
      reportedReason,
      usageM3,
      usageM2,
      usageM1,
      usageCurrent,
      meterPhotoUrl,
    });

    results.push({
      caseId: `MRM-${code}-${ca}`,
      createdAt: nowStr,
      updatedAt: nowStr,
      ca,
      peaMeter: normalizeTextCode(mapped.peaMeter),
      sixDigit: normalizeTextCode(mapped.sixDigit),
      installation: normalizeTextCode(mapped.installation),
      customerName: normalizeTextCode(mapped.customerName) || "ไม่ระบุชื่อผู้ใช้ไฟ",
      address: normalizeTextCode(mapped.address),
      routeCode: normalizeTextCode(mapped.routeCode),
      feeder: parseFeederCode(mapped.feeder) || parseFeederCode(mapped.routeCode),
      meterBrand: normalizeTextCode(mapped.meterBrand),
      ampSize: normalizeTextCode(mapped.ampSize),
      phaseWireVolt: normalizeTextCode(mapped.phaseWireVolt),
      anomalyCode: code,
      anomalyMonths: months,
      reportedReason: reportedReason || `รายงานความผิดปกติรหัส ${code}`,
      usageM3,
      usageM2,
      usageM1,
      usageCurrent,
      avg3m,
      meterPhotoUrl,
      latitude: coords.lat,
      longitude: coords.lng,
      latLong: coords.latLong,
      aiRecommendation: aiDetails.recommendation,
      aiConfidence: aiDetails.confidence,
      aiSummary: aiDetails.summary,
      aiDetails,
      userDecision: "PENDING",
      decisionBy: "",
      decisionAt: "",
      decisionNote: "",
      replacementDocNo: "",
      replacementPdfUrl: "",
      scsQueueStatus: "NONE",
      scsTicketId: "",
      fieldStatus: "NONE",
      fieldResult: "",
      fieldReading: null,
      fieldNote: "",
      fieldPhotoUrl: "",
      fieldInspectedBy: "",
      fieldInspectedAt: "",
      finalSource: "MRM_FILE_IMPORT",
    });
  }

  return results;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * ส่งออกหมุดเทพๆ เป็นไฟล์ KML สำหรับเปิดใน Google My Maps / Google Earth
 */
export function exportSuperPinsKml(cases: MeterAgentCase[]): void {
  const pinned = cases.filter(
    (c) =>
      (c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE") &&
      c.latitude !== null &&
      c.longitude !== null
  );

  const placemarks = pinned
    .map((c) => {
      const title = `[${c.anomalyCode}/${c.anomalyMonths}ด.] ${c.customerName} (CA ${c.ca})`;
      const desc = [
        `หัวสาย: ${c.feeder || c.routeCode || "-"}`,
        `CA: ${c.ca} | PEA: ${c.peaMeter} (6 หลัก: ${c.sixDigit || "-"})`,
        `ที่อยู่: ${c.address}`,
        `รหัสผิดปกติ: ${c.anomalyCode} (${c.anomalyMonths} เดือน) — ${c.reportedReason}`,
        `สถิติ 3 เดือน: ${c.usageM3}, ${c.usageM2}, ${c.usageM1} → เดือนนี้ ${c.usageCurrent} kWh`,
        `ผลวิเคราะห์ AI: ${c.aiSummary}`,
        `สถานะหน้างาน: ${c.fieldResult || "รอตรวจสอบ"}`,
      ].join("\n");
      return `    <Placemark>
      <name>${escapeXml(title)}</name>
      <description>${escapeXml(desc)}</description>
      <Point>
        <coordinates>${c.longitude},${c.latitude},0</coordinates>
      </Point>
    </Placemark>`;
    })
    .join("\n");

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>หมุดเทพๆ — ตรวจสอบมิเตอร์ผิดปกติ กฟภ. (05/06/07/09)</name>
${placemarks}
  </Document>
</kml>`;

  const blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `PEA_SuperPins_MAP_${new Date().toISOString().slice(0, 10)}.kml`;
  a.click();
  URL.revokeObjectURL(url);
}
