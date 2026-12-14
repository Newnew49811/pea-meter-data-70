#!/usr/bin/env python3
"""
AI Meter Anomaly Analyzer Agent (PEA Year 70)
วิเคราะห์สาเหตุความผิดปกติของมิเตอร์จาก 3 ปัจจัยหลัก:
  1) สถิติการใช้ไฟย้อนหลัง 3 เดือน (M-3, M-2, M-1, เดือนปัจจุบัน)
  2) รูปถ่ายหน้ามิเตอร์ (รองรับ Gemini Vision API เมื่อตั้งค่า GEMINI_API_KEY ใน .env — ไม่ฮาร์ดโค้ด)
  3) รหัสความผิดปกติ 06 / 07 / 09 และจำนวนเดือนที่ผิดปกติต่อเนื่อง (1, 2, 3 เดือน) + สาเหตุที่รายงานเข้ามา

ผลลัพธ์เบื้องต้นที่ส่งให้ผู้ใช้ตัดสินใจขั้นสุดท้าย (Human-in-the-Loop):
  - NORMAL        (ปกติ -> ส่งคิว SCS ปิดใบงาน)
  - DEFECTIVE     (ชำรุด -> ออกใบสับเปลี่ยนมิเตอร์ชำรุด + ส่งคิว SCS ปิดใบงาน)
  - FIELD_INSPECT (ออกไปตรวจสอบหน้างาน -> ปักหมุดลง "หมุดเทพๆ MAP")
"""

from __future__ import annotations

import base64
import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import urllib.parse
import urllib.request

ANOMALY_CODE_LABELS: dict[str, str] = {
    "05": "รหัส 05: มิเตอร์ห้อยเอียง",
    "06": "รหัส 06: หน่วยการใช้ไฟฟ้าลดลงผิดปกติ / ศูนย์หน่วย",
    "07": "รหัส 07: หน่วยการใช้ไฟฟ้าเพิ่มขึ้นผิดปกติ / ก้าวกระโดด",
    "09": "รหัส 09: มิเตอร์ผิดปกติ / หน้าปัดหรือการจดหน่วยผิดปกติ",
}


@dataclass
class MeterAnalysisInput:
    ca: str
    pea_meter: str = ""
    customer_name: str = ""
    anomaly_code: str = "06"
    anomaly_months: int = 1
    reported_reason: str = ""
    usage_m3: float = 0.0
    usage_m2: float = 0.0
    usage_m1: float = 0.0
    usage_current: float = 0.0
    meter_photo_path: str = ""
    meter_photo_url: str = ""
    photo_observation: str = ""


@dataclass
class MeterAnalysisResult:
    recommendation: str  # NORMAL | DEFECTIVE | FIELD_INSPECT
    recommendation_th: str
    confidence: int  # 0-100
    summary: str
    usage_insight: str
    photo_insight: str
    reason_insight: str
    risk_flags: list[str] = field(default_factory=list)
    engine: str = "rule_based"

    def to_dict(self) -> dict[str, Any]:
        return {
            "recommendation": self.recommendation,
            "recommendationTh": self.recommendation_th,
            "confidence": self.confidence,
            "summary": self.summary,
            "usageInsight": self.usage_insight,
            "photoInsight": self.photo_insight,
            "reasonInsight": self.reason_insight,
            "riskFlags": self.risk_flags,
            "engine": self.engine,
        }


REC_LABELS_TH = {
    "NORMAL": "ปกติ",
    "DEFECTIVE": "ชำรุด",
    "FIELD_INSPECT": "ออกไปตรวจสอบหน้างาน",
}


def _compute_usage_metrics(item: MeterAnalysisInput) -> tuple[float, float]:
    avg3m = round((item.usage_m3 + item.usage_m2 + item.usage_m1) / 3.0, 2)
    if avg3m <= 0:
        delta_pct = 0.0 if item.usage_current <= 0 else 100.0
    else:
        delta_pct = round(((item.usage_current - avg3m) / avg3m) * 100.0, 1)
    return avg3m, delta_pct


def _rule_based_analyze(item: MeterAnalysisInput) -> MeterAnalysisResult:
    code = str(item.anomaly_code or "06").strip().zfill(2)
    months = max(1, min(3, int(item.anomaly_months or 1)))
    reason_lower = (item.reported_reason or "").lower()
    photo_obs_lower = (item.photo_observation or "").lower()
    avg3m, delta_pct = _compute_usage_metrics(item)

    score_defective = 0
    score_field = 0
    score_normal = 0
    risk_flags: list[str] = []

    # 1) วิเคราะห์สถิติการใช้ไฟย้อนหลัง 3 เดือน
    if item.usage_current == 0 and avg3m >= 50:
        score_defective += 45 if months >= 2 else 30
        score_field += 25
        risk_flags.append(f"หน่วยปัจจุบันเป็น 0 kWh (เฉลี่ย 3 เดือน {avg3m:.1f} kWh)")
        usage_insight = (
            f"หน่วยการใช้ไฟลดเหลือ 0 kWh จากค่าเฉลี่ย 3 เดือน {avg3m:.1f} kWh "
            f"(ลดลง {delta_pct:.1f}%) ต่อเนื่อง {months} เดือน มีแนวโน้มมิเตอร์หยุดหมุน/ชำรุดหรือไม่มีการใช้ไฟ"
        )
    elif delta_pct <= -60 and avg3m >= 40:
        score_defective += 30 if months >= 2 else 15
        score_field += 40
        risk_flags.append(f"หน่วยลดฮวบ {delta_pct:.1f}% เทียบเฉลี่ย 3 เดือน")
        usage_insight = (
            f"หน่วยปัจจุบัน {item.usage_current:.1f} kWh ลดลง {abs(delta_pct):.1f}% "
            f"จากเฉลี่ย 3 เดือน ({avg3m:.1f} kWh) ควรตรวจสอบหน้ามิเตอร์และโหลดจริง"
        )
    elif delta_pct >= 120 and item.usage_current >= 100:
        score_field += 35
        score_normal += 25
        risk_flags.append(f"หน่วยพุ่งสูง +{delta_pct:.1f}% เทียบเฉลี่ย 3 เดือน")
        usage_insight = (
            f"หน่วยปัจจุบัน {item.usage_current:.1f} kWh เพิ่มขึ้น +{delta_pct:.1f}% "
            f"จากเฉลี่ย 3 เดือน ({avg3m:.1f} kWh) อาจมีการเพิ่มโหลดหรือจดหน่วยคลาดเคลื่อน"
        )
    elif abs(delta_pct) <= 25 and item.usage_current > 0:
        score_normal += 45
        usage_insight = (
            f"สถิติ 3 เดือน ({item.usage_m3:.0f}, {item.usage_m2:.0f}, {item.usage_m1:.0f} kWh) "
            f"ใกล้เคียงเดือนปัจจุบัน ({item.usage_current:.0f} kWh, ต่าง {delta_pct:+.1f}%) แนวโน้มปกติ"
        )
    else:
        score_field += 25
        usage_insight = (
            f"สถิติ 3 เดือนเฉลี่ย {avg3m:.1f} kWh เทียบเดือนปัจจุบัน {item.usage_current:.1f} kWh "
            f"({delta_pct:+.1f}%) ผิดปกติต่อเนื่อง {months} เดือน"
        )

    # 2) วิเคราะห์รหัสผิดปกติ 05 / 06 / 07 / 09 และจำนวนเดือน (1, 2, 3 เดือน)
    code_desc = ANOMALY_CODE_LABELS.get(code, f"รหัส {code}")
    defect_keywords = ["ชำรุด", "จอเสีย", "จอดับ", "ไม่หมุน", "ไหม้", "แตก", "ค้าง", "error", "blank", "damaged"]
    normal_keywords = ["บ้านปิด", "ไม่มีคนอยู่", "ย้ายออก", "หยุดกิจการ", "ฤดูกาล", "เพิ่มเครื่องปรับอากาศ", "เพิ่มโหลด", "ปกติ"]
    field_keywords = ["เข้าไม่ถึง", "สุนัขดุ", "ล็อกประตู", "สูง", "มัว", "ถ่ายไม่ชัด", "สงสัย", "ละเมิด", "ซีล"]

    if any(k in reason_lower for k in defect_keywords):
        score_defective += 45
        risk_flags.append("สาเหตุรายงานระบุอาการชำรุดชัดเจน")
    if any(k in reason_lower for k in normal_keywords):
        score_normal += 40
    if any(k in reason_lower for k in field_keywords):
        score_field += 40
        risk_flags.append("สาเหตุรายงานมีข้อจำกัดต้องตรวจหน้างาน")

    if code == "05":
        score_field += 35
        risk_flags.append("รหัส 05 มิเตอร์ห้อยเอียง ควรตรวจสอบฐานยึดและไม้แป้นหน้างาน")
    elif code == "09":
        score_defective += 25 if months >= 2 else 15
        score_field += 20
    elif code == "06":
        if months >= 3:
            score_defective += 30
            risk_flags.append("ผิดปกติรหัส 06 ต่อเนื่องครบ 3 เดือน")
        elif months == 2:
            score_field += 25
            score_defective += 15
        else:
            score_field += 15
    elif code == "07":
        if months >= 2:
            score_field += 30
        else:
            score_normal += 15
            score_field += 15

    reason_insight = f"{code_desc} ต่อเนื่อง {months} เดือน — รายงานสาเหตุ: {item.reported_reason or 'ไม่ระบุรายละเอียดเพิ่มเติม'}"

    # 3) วิเคราะห์รูปถ่ายหน้ามิเตอร์ (จากคำอธิบายภาพ/ลิงก์ภาพเมื่อไม่ใช้ Vision API)
    has_photo = bool(item.meter_photo_path or item.meter_photo_url)
    if any(k in photo_obs_lower for k in defect_keywords):
        score_defective += 45
        photo_insight = f"ภาพหน้ามิเตอร์บ่งชี้อาการชำรุดชัดเจน ({item.photo_observation})"
        risk_flags.append("ตรวจพบความผิดปกติจากภาพหน้ามิเตอร์")
    elif any(k in photo_obs_lower for k in ["ไม่ชัด", "มืด", "ไกล", "มัว", "บัง", "ไม่เห็น"]):
        score_field += 35
        photo_insight = f"ภาพหน้ามิเตอร์ไม่ชัดเจน ({item.photo_observation}) จำเป็นต้องออกไปตรวจหน้างาน"
        risk_flags.append("รูปหน้ามิเตอร์ไม่ชัดเจน")
    elif has_photo:
        photo_insight = "มีรูปถ่ายหน้ามิเตอร์แนบมาแล้ว (แนะนำตรวจสอบตัวเลขหน้าปัดเทียบหน่วยบิลก่อนยืนยัน)"
        if score_normal > score_defective and score_normal > score_field:
            score_normal += 10
    else:
        score_field += 25
        photo_insight = "ไม่พบรูปถ่ายหน้ามิเตอร์ในรายงาน MRM จึงควรออกไปตรวจสอบหน้างานเพื่อถ่ายภาพยืนยัน"
        risk_flags.append("ไม่มีรูปถ่ายหน้ามิเตอร์")

    # สรุปคำแนะนำเบื้องต้น
    scores = {
        "DEFECTIVE": score_defective,
        "FIELD_INSPECT": score_field,
        "NORMAL": score_normal,
    }
    best_rec = max(scores, key=lambda k: scores[k])
    total = max(1, sum(scores.values()))
    confidence = min(96, max(58, int(round((scores[best_rec] / total) * 100)) + 18))

    summary_map = {
        "DEFECTIVE": f"Agent ประเมินเบื้องต้น: มิเตอร์มีแนวโน้มชำรุด (รหัส {code}, {months} เดือน, เฉลี่ย {avg3m:.0f} -> {item.usage_current:.0f} kWh) แนะนำสร้างใบสับเปลี่ยนมิเตอร์ชำรุดและส่งคิว SCS",
        "FIELD_INSPECT": f"Agent ประเมินเบื้องต้น: ควรออกไปตรวจสอบหน้างาน (รหัส {code}, {months} เดือน) เพื่อยืนยันสภาพมิเตอร์และหน่วยจริงที่หน้างาน แนะนำปักหมุดลงหมุดเทพๆ (MAP)",
        "NORMAL": f"Agent ประเมินเบื้องต้น: แนวโน้มการใช้ไฟปกติ (รหัส {code}, {months} เดือน) แนะนำตรวจสอบยืนยันแล้วส่งคิว SCS เพื่อเตรียมปิดใบงาน",
    }

    return MeterAnalysisResult(
        recommendation=best_rec,
        recommendation_th=REC_LABELS_TH[best_rec],
        confidence=confidence,
        summary=summary_map[best_rec],
        usage_insight=usage_insight,
        photo_insight=photo_insight,
        reason_insight=reason_insight,
        risk_flags=risk_flags,
        engine="rule_based",
    )


def analyze_meter_case(item: MeterAnalysisInput, use_gemini: bool = True) -> MeterAnalysisResult:
    """
    วิเคราะห์เคสมิเตอร์ผิดปกติด้วย Rule-Based + (ถ้ามี GEMINI_API_KEY ใน env) เรียก Gemini Vision ช่วยตรวจรูปหน้ามิเตอร์
    """
    baseline = _rule_based_analyze(item)
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not use_gemini or not api_key:
        return baseline

    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    avg3m, delta_pct = _compute_usage_metrics(item)

    prompt = (
        "คุณคือ AI Agent ผู้เชี่ยวชาญงานตรวจสอบมิเตอร์ไฟฟ้า กฟภ. (PEA) "
        "กรุณาวิเคราะห์เคสนี้จากสถิติการใช้ไฟย้อนหลัง 3 เดือน, รูปถ่ายหน้ามิเตอร์ (ถ้ามี), "
        "และรหัสความผิดปกติ 05/06/07/09 แล้วตอบเป็น JSON เท่านั้นตามสคีมา:\n"
        '{"recommendation":"NORMAL|DEFECTIVE|FIELD_INSPECT","confidence":0-100,'
        '"summary":"สรุปสั้นภาษาไทย","usageInsight":"วิเคราะห์สถิติ 3 เดือน",'
        '"photoInsight":"วิเคราะห์รูปหน้ามิเตอร์","reasonInsight":"วิเคราะห์สาเหตุรหัส 05/06/07/09",'
        '"riskFlags":["ข้อสังเกต1"]}\n\n'
        f"ข้อมูลเคส:\n"
        f"- CA: {item.ca}, PEA มิเตอร์: {item.pea_meter}, ผู้ใช้ไฟ: {item.customer_name}\n"
        f"- รหัสผิดปกติ: {item.anomaly_code} ต่อเนื่อง {item.anomaly_months} เดือน\n"
        f"- สาเหตุที่รายงานเข้ามา: {item.reported_reason}\n"
        f"- สถิติ 3 เดือน (kWh): M-3={item.usage_m3}, M-2={item.usage_m2}, M-1={item.usage_m1}, "
        f"เดือนปัจจุบัน={item.usage_current} (เฉลี่ย 3 เดือน={avg3m}, เปลี่ยนแปลง={delta_pct:+.1f}%)\n"
        f"- ข้อสังเกตภาพ: {item.photo_observation or 'ดูจากภาพแนบ (ถ้ามี)'}"
    )

    parts: list[dict[str, Any]] = [{"text": prompt}]

    # แนบภาพหน้ามิเตอร์เป็น base64 หากมีไฟล์ในเครื่อง
    if item.meter_photo_path and Path(item.meter_photo_path).is_file():
        img_bytes = Path(item.meter_photo_path).read_bytes()
        mime = "image/png" if item.meter_photo_path.lower().endswith(".png") else "image/jpeg"
        parts.append({
            "inline_data": {
                "mime_type": mime,
                "data": base64.b64encode(img_bytes).decode("ascii"),
            }
        })

    try:
        query = urllib.parse.urlencode({"key": api_key})
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?{query}"
        req_body = json.dumps(
            {
                "contents": [{"parts": parts}],
                "generationConfig": {
                    "temperature": 0.2,
                    "responseMimeType": "application/json",
                },
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=req_body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            if resp.status != 200:
                return baseline
            data = json.loads(resp.read().decode("utf-8"))
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(text)
        rec = str(parsed.get("recommendation", baseline.recommendation)).upper()
        if rec not in REC_LABELS_TH:
            rec = baseline.recommendation

        return MeterAnalysisResult(
            recommendation=rec,
            recommendation_th=REC_LABELS_TH[rec],
            confidence=max(1, min(100, int(parsed.get("confidence", baseline.confidence)))),
            summary=str(parsed.get("summary") or baseline.summary),
            usage_insight=str(parsed.get("usageInsight") or baseline.usage_insight),
            photo_insight=str(parsed.get("photoInsight") or baseline.photo_insight),
            reason_insight=str(parsed.get("reasonInsight") or baseline.reason_insight),
            risk_flags=list(parsed.get("riskFlags") or baseline.risk_flags),
            engine=f"gemini:{model_name}",
        )
    except Exception:
        return baseline
