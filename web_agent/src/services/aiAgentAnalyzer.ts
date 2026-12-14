import type {
  AiAnalysisDetails,
  AiRecommendation,
  AnomalyCode,
  AnomalyMonths,
  MeterAgentCase,
} from "../types/agent";

export const ANOMALY_CODE_DESC: Record<AnomalyCode, string> = {
  "05": "รหัส 05: มิเตอร์ห้อยเอียง",
  "06": "รหัส 06: หน่วยการใช้ไฟลดลงผิดปกติ / ศูนย์หน่วย",
  "07": "รหัส 07: หน่วยการใช้ไฟเพิ่มขึ้นผิดปกติ / ก้าวกระโดด",
  "09": "รหัส 09: มิเตอร์ผิดปกติ / หน้าปัดหรือการจดหน่วยผิดปกติ",
};

export const REC_LABELS_TH: Record<AiRecommendation, string> = {
  NORMAL: "ปกติ",
  DEFECTIVE: "ชำรุด",
  FIELD_INSPECT: "ออกไปตรวจสอบหน้างาน",
};

export function computeAvgAndDelta(
  m3: number,
  m2: number,
  m1: number,
  current: number
): { avg3m: number; deltaPct: number } {
  const avg3m = Math.round(((m3 + m2 + m1) / 3) * 10) / 10;
  const deltaPct =
    avg3m <= 0
      ? current <= 0
        ? 0
        : 100
      : Math.round(((current - avg3m) / avg3m) * 1000) / 10;
  return { avg3m, deltaPct };
}

export interface AnalyzeCaseInput {
  ca: string;
  peaMeter: string;
  customerName: string;
  anomalyCode: AnomalyCode;
  anomalyMonths: AnomalyMonths;
  reportedReason: string;
  usageM3: number;
  usageM2: number;
  usageM1: number;
  usageCurrent: number;
  meterPhotoUrl: string;
  photoObservation?: string;
}

/**
 * วิเคราะห์สาเหตุความผิดปกติเบื้องต้นด้วย Rule-Based Multi-Factor Engine ภาษาไทย
 * ใช้ร่วมกันทั้ง 3 ปัจจัย: สถิติย้อนหลัง 3 เดือน + รูปถ่ายหน้ามิเตอร์ + สาเหตุรหัส 05/06/07/09 (1-3 เดือน)
 */
export function analyzeCaseRuleBased(input: AnalyzeCaseInput): AiAnalysisDetails {
  const { avg3m, deltaPct } = computeAvgAndDelta(
    input.usageM3,
    input.usageM2,
    input.usageM1,
    input.usageCurrent
  );
  const code = input.anomalyCode;
  const months = input.anomalyMonths;
  const reasonLower = (input.reportedReason || "").toLowerCase();
  const photoObsLower = (input.photoObservation || "").toLowerCase();

  let scoreDefective = 0;
  let scoreField = 0;
  let scoreNormal = 0;
  const riskFlags: string[] = [];

  // 1) สถิติการใช้ไฟย้อนหลัง 3 เดือน
  let usageInsight = "";
  if (input.usageCurrent === 0 && avg3m >= 50) {
    scoreDefective += months >= 2 ? 45 : 30;
    scoreField += 25;
    riskFlags.push(`หน่วยเดือนนี้เป็น 0 kWh (เฉลี่ย 3 เดือน ${avg3m.toLocaleString()} kWh)`);
    usageInsight = `หน่วยลดเหลือ 0 kWh จากเฉลี่ย 3 เดือน ${avg3m.toLocaleString()} kWh (${deltaPct}%) ต่อเนื่อง ${months} เดือน มีแนวโน้มมิเตอร์หยุดทำงาน/ชำรุด`;
  } else if (deltaPct <= -60 && avg3m >= 40) {
    scoreDefective += months >= 2 ? 30 : 15;
    scoreField += 40;
    riskFlags.push(`หน่วยลดฮวบ ${deltaPct}% เทียบเฉลี่ย 3 เดือน`);
    usageInsight = `หน่วยปัจจุบัน ${input.usageCurrent.toLocaleString()} kWh ลดลง ${Math.abs(deltaPct)}% จากเฉลี่ย ${avg3m.toLocaleString()} kWh ควรตรวจสอบหน้างานและสภาพมิเตอร์`;
  } else if (deltaPct >= 120 && input.usageCurrent >= 100) {
    scoreField += 35;
    scoreNormal += 25;
    riskFlags.push(`หน่วยพุ่งสูง +${deltaPct}% เทียบเฉลี่ย 3 เดือน`);
    usageInsight = `หน่วยปัจจุบัน ${input.usageCurrent.toLocaleString()} kWh เพิ่มขึ้น +${deltaPct}% จากเฉลี่ย ${avg3m.toLocaleString()} kWh อาจเพิ่มเครื่องใช้ไฟฟ้าหรือจดหน่วยคลาดเคลื่อน`;
  } else if (Math.abs(deltaPct) <= 25 && input.usageCurrent > 0) {
    scoreNormal += 45;
    usageInsight = `สถิติ 3 เดือน (${input.usageM3}, ${input.usageM2}, ${input.usageM1} kWh) สอดคล้องกับเดือนปัจจุบัน (${input.usageCurrent} kWh, ต่าง ${deltaPct >= 0 ? "+" : ""}${deltaPct}%) แนวโน้มปกติ`;
  } else {
    scoreField += 25;
    usageInsight = `เฉลี่ย 3 เดือน ${avg3m.toLocaleString()} kWh เทียบปัจจุบัน ${input.usageCurrent.toLocaleString()} kWh (${deltaPct >= 0 ? "+" : ""}${deltaPct}%) ผิดปกติต่อเนื่อง ${months} เดือน`;
  }

  // 2) รหัส 06 / 07 / 09 + จำนวนเดือน + สาเหตุที่รายงานเข้ามา
  const defectKeywords = ["ชำรุด", "จอเสีย", "จอดับ", "ไม่หมุน", "ไหม้", "แตก", "ค้าง", "error", "blank", "น้ำเข้า"];
  const normalKeywords = ["บ้านปิด", "ไม่มีคนอยู่", "ย้ายออก", "หยุดกิจการ", "ฤดูกาล", "เพิ่มแอร์", "เพิ่มเครื่องปรับอากาศ", "เพิ่มโหลด", "ปกติ"];
  const fieldKeywords = ["เข้าไม่ถึง", "สุนัขดุ", "ล็อกประตู", "สูง", "มัว", "ถ่ายไม่ชัด", "สงสัย", "ละเมิด", "ซีล"];

  if (defectKeywords.some((k) => reasonLower.includes(k))) {
    scoreDefective += 45;
    riskFlags.push("สาเหตุรายงานระบุอาการมิเตอร์ชำรุดชัดเจน");
  }
  if (normalKeywords.some((k) => reasonLower.includes(k))) {
    scoreNormal += 40;
  }
  if (fieldKeywords.some((k) => reasonLower.includes(k))) {
    scoreField += 40;
    riskFlags.push("พบข้อจำกัดการเข้าถึง/ภาพไม่ชัด ต้องตรวจหน้างาน");
  }

  if (code === "05") {
    scoreField += 35;
    riskFlags.push("รหัส 05 มิเตอร์ห้อยเอียง ควรตรวจสอบฐานยึดและไม้แป้นหน้างาน");
  } else if (code === "09") {
    scoreDefective += months >= 2 ? 25 : 15;
    scoreField += 20;
  } else if (code === "06") {
    if (months >= 3) {
      scoreDefective += 30;
      riskFlags.push("รหัส 06 ผิดปกติต่อเนื่องครบ 3 เดือน");
    } else if (months === 2) {
      scoreField += 25;
      scoreDefective += 15;
    } else {
      scoreField += 15;
    }
  } else if (code === "07") {
    if (months >= 2) {
      scoreField += 30;
    } else {
      scoreNormal += 15;
      scoreField += 15;
    }
  }

  const reasonInsight = `${ANOMALY_CODE_DESC[code]} ต่อเนื่อง ${months} เดือน — สาเหตุจาก MRM: "${input.reportedReason || "ไม่ระบุเพิ่มเติม"}"`;

  // 3) รูปถ่ายหน้ามิเตอร์
  let photoInsight = "";
  const hasPhoto = Boolean(input.meterPhotoUrl && input.meterPhotoUrl.trim());
  if (defectKeywords.some((k) => photoObsLower.includes(k))) {
    scoreDefective += 45;
    photoInsight = `ตรวจพบร่องรอยชำรุดจากรูปถ่ายหน้ามิเตอร์ (${input.photoObservation})`;
    riskFlags.push("รูปหน้ามิเตอร์แสดงอาการชำรุด");
  } else if (["ไม่ชัด", "มืด", "ไกล", "มัว", "บัง", "ไม่เห็น"].some((k) => photoObsLower.includes(k))) {
    scoreField += 35;
    photoInsight = `รูปถ่ายหน้ามิเตอร์ไม่ชัดเจน (${input.photoObservation}) ควรออกไปตรวจและถ่ายภาพใหม่ที่หน้างาน`;
    riskFlags.push("รูปหน้ามิเตอร์ไม่ชัดเจน");
  } else if (hasPhoto) {
    photoInsight = input.photoObservation
      ? `รูปถ่ายหน้ามิเตอร์: ${input.photoObservation}`
      : "มีรูปถ่ายหน้ามิเตอร์แนบจาก MRM แล้ว สามารถกดซูมตรวจตัวเลขหน้าปัดเทียบหน่วยบิลก่อนตัดสินใจ";
    if (scoreNormal > scoreDefective && scoreNormal > scoreField) {
      scoreNormal += 10;
    }
  } else {
    scoreField += 25;
    photoInsight = "ไม่พบรูปถ่ายหน้ามิเตอร์ในรายงาน แนะนำออกไปตรวจสอบหน้างานพร้อมถ่ายภาพยืนยัน";
    riskFlags.push("ไม่มีรูปถ่ายหน้ามิเตอร์");
  }

  const entries: Array<[AiRecommendation, number]> = [
    ["DEFECTIVE", scoreDefective],
    ["FIELD_INSPECT", scoreField],
    ["NORMAL", scoreNormal],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const recommendation = entries[0][0];
  const total = Math.max(1, scoreDefective + scoreField + scoreNormal);
  const confidence = Math.min(96, Math.max(58, Math.round((entries[0][1] / total) * 100) + 18));

  const summaryMap: Record<AiRecommendation, string> = {
    DEFECTIVE: `Agent ประเมินเบื้องต้น: มีแนวโน้มชำรุด (รหัส ${code} ต่อเนื่อง ${months} เดือน, เฉลี่ย ${avg3m} → ${input.usageCurrent} kWh) แนะนำอนุมัติสร้างใบสับเปลี่ยนมิเตอร์ชำรุดและส่งคิว SCS`,
    FIELD_INSPECT: `Agent ประเมินเบื้องต้น: ควรออกไปตรวจสอบหน้างาน (รหัส ${code}, ${months} เดือน) เพื่อยืนยันสภาพมิเตอร์และเลขหน่วยจริง แนะนำส่งปักหมุดลง "หมุดเทพๆ (MAP)"`,
    NORMAL: `Agent ประเมินเบื้องต้น: แนวโน้มมิเตอร์ปกติ (รหัส ${code}, ${months} เดือน) แนะนำตรวจสอบยืนยันแล้วส่งให้ SCS Agent เตรียมปิดใบงาน`,
  };

  return {
    recommendation,
    recommendationTh: REC_LABELS_TH[recommendation],
    confidence,
    summary: summaryMap[recommendation],
    usageInsight,
    photoInsight,
    reasonInsight,
    riskFlags,
    engine: "PEA Rule-Based Agent",
  };
}

/**
 * เรียก Gemini API (รองรับ Vision เมื่อรูปเป็น Data URL) หากผู้ใช้กรอก API Key ส่วนตัวในหน้าตั้งค่า
 * หากไม่ได้กรอกหรือเกิดข้อผิดพลาด จะใช้ Rule-Based Engine ทันที
 */
export async function analyzeCaseWithOptionalGemini(
  meterCase: MeterAgentCase,
  geminiApiKey: string,
  geminiModel = "gemini-2.5-flash"
): Promise<AiAnalysisDetails> {
  const baseline = analyzeCaseRuleBased({
    ca: meterCase.ca,
    peaMeter: meterCase.peaMeter,
    customerName: meterCase.customerName,
    anomalyCode: meterCase.anomalyCode,
    anomalyMonths: meterCase.anomalyMonths,
    reportedReason: meterCase.reportedReason,
    usageM3: meterCase.usageM3,
    usageM2: meterCase.usageM2,
    usageM1: meterCase.usageM1,
    usageCurrent: meterCase.usageCurrent,
    meterPhotoUrl: meterCase.meterPhotoUrl,
    photoObservation: meterCase.photoObservation,
  });

  const apiKey = geminiApiKey.trim();
  if (!apiKey) return baseline;

  const { avg3m, deltaPct } = computeAvgAndDelta(
    meterCase.usageM3,
    meterCase.usageM2,
    meterCase.usageM1,
    meterCase.usageCurrent
  );

  const prompt = [
    "คุณคือ AI Agent ผู้เชี่ยวชาญวิเคราะห์มิเตอร์ไฟฟ้าผิดปกติ กฟภ. (PEA)",
    "กรุณาวิเคราะห์จากสถิติการใช้ไฟย้อนหลัง 3 เดือน, รูปถ่ายหน้ามิเตอร์ (ถ้ามี), และสาเหตุรหัส 05/06/07/09 แล้วตอบเป็น JSON เท่านั้น:",
    '{"recommendation":"NORMAL|DEFECTIVE|FIELD_INSPECT","confidence":0-100,"summary":"...","usageInsight":"...","photoInsight":"...","reasonInsight":"...","riskFlags":["..."]}',
    `CA: ${meterCase.ca} | PEA: ${meterCase.peaMeter} | ผู้ใช้ไฟ: ${meterCase.customerName}`,
    `รหัสผิดปกติ: ${meterCase.anomalyCode} ต่อเนื่อง ${meterCase.anomalyMonths} เดือน | สาเหตุ: ${meterCase.reportedReason}`,
    `สถิติ 3 เดือน (kWh): M-3=${meterCase.usageM3}, M-2=${meterCase.usageM2}, M-1=${meterCase.usageM1}, เดือนนี้=${meterCase.usageCurrent} (เฉลี่ย=${avg3m}, เปลี่ยนแปลง=${deltaPct}%)`,
    `คำอธิบายภาพหน้ามิเตอร์: ${meterCase.photoObservation || "ตรวจสอบจากภาพที่แนบ"}`,
  ].join("\n");

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];

  if (meterCase.meterPhotoUrl.startsWith("data:image/")) {
    const match = meterCase.meterPhotoUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match && !match[1].includes("svg")) {
      parts.push({
        inline_data: {
          mime_type: match[1],
          data: match[2],
        },
      });
    }
  }

  try {
    const model = geminiModel.trim() || "gemini-2.5-flash";
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      }
    );
    if (!resp.ok) return baseline;

    const json = await resp.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return baseline;

    const parsed = JSON.parse(rawText);
    const rec = String(parsed.recommendation || baseline.recommendation).toUpperCase() as AiRecommendation;
    const safeRec: AiRecommendation =
      rec === "NORMAL" || rec === "DEFECTIVE" || rec === "FIELD_INSPECT"
        ? rec
        : baseline.recommendation;

    return {
      recommendation: safeRec,
      recommendationTh: REC_LABELS_TH[safeRec],
      confidence: Math.min(100, Math.max(1, Number(parsed.confidence || baseline.confidence))),
      summary: String(parsed.summary || baseline.summary),
      usageInsight: String(parsed.usageInsight || baseline.usageInsight),
      photoInsight: String(parsed.photoInsight || baseline.photoInsight),
      reasonInsight: String(parsed.reasonInsight || baseline.reasonInsight),
      riskFlags: Array.isArray(parsed.riskFlags) ? parsed.riskFlags.map(String) : baseline.riskFlags,
      engine: `Gemini Vision (${model})`,
    };
  } catch {
    return baseline;
  }
}
