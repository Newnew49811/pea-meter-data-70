#!/usr/bin/env python3
"""
PEA MRM IM01 (รหัส 06, 07, 09 | 1, 2, 3 เดือน) & Full Detail Extraction Agent
สำหรับรันบนคอมพิวเตอร์สำนักงานร่วมกับ Mobile Web Browser Agent

หน้าที่หลัก:
  1. ดึงรายการรายงานมิเตอร์ผิดปกติจาก https://mrm.pea.co.th (รหัส 06, 07, 09 | ผิดปกติ 1, 2, 3 เดือน)
     หรืออ่านจากไฟล์ Excel/CSV ที่ Export จาก MRM (--mode import-file)
  2. นำข้อมูลไปค้นหารายละเอียดครบทั้ง 6 หมวดต่อ CA:
     - ข้อมูลผู้ใช้ไฟ (CA, ชื่อ, ที่อยู่, สายจดหน่วย, Installation)
     - สถิติการใช้ไฟย้อนหลัง 3 เดือน (M-3, M-2, M-1, ปัจจุบัน)
     - ข้อมูลมิเตอร์ (PEA มิเตอร์, 6 หลัก, ยี่ห้อ/รุ่น, แอมป์, เฟส/สาย/โวลต์)
     - รูปถ่ายหน้ามิเตอร์ (บันทึกไฟล์/URL)
     - สาเหตุที่รายงานมิเตอร์ผิดปกติเข้ามา (05/06/07/09 + 1-3 เดือน)
     - ข้อมูลพิกัด lat/long
  3. ส่งต่อให้ AI Meter Analyzer วิเคราะห์เบื้องต้น แล้วซิงก์เข้า Google Sheets (แท็บ AgentCases)
     เพื่อให้ผู้ใช้เปิดตรวจและกดตัดสินใจ (ปกติ / ชำรุด / ออกไปตรวจสอบหน้างาน) จากเว็บเบราว์เซอร์มือถือ

กติกาเหล็กปี 70 ที่บังคับใช้อย่างเข้มงวด:
  - Playwright + Chromium แบบเห็นหน้าต่าง (headless=False) + Persistent Context (browser_session)
  - ผู้ใช้ Login ด้วยตนเองเสมอ ห้ามเก็บ/กรอกรหัสผ่าน และห้ามหลบ CAPTCHA
  - Timeout ทุกขั้นตอน และหน่วงเวลา >= 1.0 วินาทีระหว่างรายการ
  - คงเลข 0 นำหน้า (CA, SixDigit, PEAMeter, Installation) เป็น String / @ เสมอ
  - เขตเวลา Asia/Bangkok
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ai_meter_analyzer import MeterAnalysisInput, analyze_meter_case

try:
    BANGKOK_TZ = ZoneInfo("Asia/Bangkok")
except ZoneInfoNotFoundError:
    BANGKOK_TZ = timezone(timedelta(hours=7))

VALID_CODES = {"05", "06", "07", "09"}
VALID_MONTHS = {1, 2, 3}


def now_bangkok_str() -> str:
    return datetime.now(BANGKOK_TZ).strftime("%Y-%m-%d %H:%M:%S")


def normalize_code(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, float) and val.is_integer():
        return str(int(val)).strip()
    return str(val).strip()


def parse_feeder_code(value: Any) -> str:
    text = str(value or "").strip()
    match = re.match(r"ACHM[0-9]{2}", text, re.IGNORECASE) or re.search(r"\(ACHM[0-9]{2}\)$", text, re.IGNORECASE)
    return match.group(0).strip("()").upper() if match else ""


def normalize_anomaly_code(val: Any) -> str:
    digits = re.sub(r"\D+", "", str(val or ""))
    if not digits:
        return "06"
    return digits[-2:].zfill(2)


def parse_float(val: Any, default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    cleaned = re.sub(r"[^0-9.\-]", "", str(val))
    try:
        return float(cleaned)
    except ValueError:
        return default


def parse_lat_lng(lat_val: Any, lng_val: Any, combined_val: Any = "") -> tuple[float | None, float | None]:
    lat = parse_float(lat_val, float("nan"))
    lng = parse_float(lng_val, float("nan"))
    if lat == lat and lng == lng and not (lat == 0 and lng == 0):
        return round(lat, 6), round(lng, 6)
    text = str(combined_val or "").strip()
    m = re.search(r"(-?\d+\.\d+)\s*[,\s]\s*(-?\d+\.\d+)", text)
    if m:
        return round(float(m.group(1)), 6), round(float(m.group(2)), 6)
    return None, None


@dataclass
class MrmIm01Case:
    ca: str
    pea_meter: str = ""
    six_digit: str = ""
    installation: str = ""
    customer_name: str = ""
    address: str = ""
    route_code: str = ""
    meter_brand: str = ""
    amp_size: str = ""
    phase_wire_volt: str = ""
    anomaly_code: str = "06"
    anomaly_months: int = 1
    reported_reason: str = ""
    usage_m3: float = 0.0
    usage_m2: float = 0.0
    usage_m1: float = 0.0
    usage_current: float = 0.0
    meter_photo_url: str = ""
    meter_photo_path: str = ""
    latitude: float | None = None
    longitude: float | None = None
    ai_recommendation: str = "FIELD_INSPECT"
    ai_confidence: int = 75
    ai_summary: str = ""
    ai_details: dict[str, Any] | None = None

    def to_gas_record(self) -> dict[str, Any]:
        avg3m = round((self.usage_m3 + self.usage_m2 + self.usage_m1) / 3.0, 1)
        return {
            "caseId": f"MRM-{self.anomaly_code}-{self.ca}",
            "ca": self.ca,
            "peaMeter": self.pea_meter,
            "sixDigit": self.six_digit,
            "installation": self.installation,
            "customerName": self.customer_name,
            "address": self.address,
            "routeCode": self.route_code,
            "meterBrand": self.meter_brand,
            "ampSize": self.amp_size,
            "phaseWireVolt": self.phase_wire_volt,
            "anomalyCode": self.anomaly_code,
            "anomalyMonths": self.anomaly_months,
            "reportedReason": self.reported_reason,
            "usageM3": self.usage_m3,
            "usageM2": self.usage_m2,
            "usageM1": self.usage_m1,
            "usageCurrent": self.usage_current,
            "avg3m": avg3m,
            "meterPhotoUrl": self.meter_photo_url,
            "latitude": self.latitude,
            "longitude": self.longitude,
            "aiRecommendation": self.ai_recommendation,
            "aiConfidence": self.ai_confidence,
            "aiSummary": self.ai_summary,
            "aiDetails": self.ai_details or {},
        }


HEADER_ALIASES: dict[str, list[str]] = {
    "ca": ["ca", "หมายเลขผู้ใช้ไฟ", "บัญชีแสดงสัญญา", "contract account", "ca_number"],
    "pea_meter": ["pea", "peameter", "pea_meter", "รหัสมิเตอร์", "เลขมิเตอร์", "meter_no"],
    "six_digit": ["sixdigit", "six_digit", "6 หลัก", "เลข 6 หลัก", "serial"],
    "installation": ["installation", "หมายเลขติดตั้ง", "รหัสติดตั้ง"],
    "customer_name": ["customername", "customer_name", "ชื่อผู้ใช้ไฟ", "ชื่อ-สกุล", "ชื่อลูกค้า"],
    "address": ["address", "ที่อยู่", "สถานที่ใช้ไฟ"],
    "route_code": ["route", "routecode", "สายจดหน่วย", "mru"],
    "meter_brand": ["product", "brand", "meter_brand", "ยี่ห้อ", "รุ่นมิเตอร์"],
    "amp_size": ["amp", "ampsize", "ขนาดแอมป์", "ขนาดมิเตอร์"],
    "phase_wire_volt": ["phase", "เฟส", "phase_wire_volt"],
    "anomaly_code": ["anomalycode", "code", "รหัสผิดปกติ", "รหัส", "im01_code", "reason_code"],
    "anomaly_months": ["anomalymonths", "months", "จำนวนเดือน", "เดือนผิดปกติ"],
    "reported_reason": ["reportedreason", "reason", "สาเหตุ", "หมายเหตุ", "remark"],
    "usage_m3": ["usagem3", "m3", "m-3", "ย้อนหลัง 3 เดือน", "เดือนที่-3"],
    "usage_m2": ["usagem2", "m2", "m-2", "ย้อนหลัง 2 เดือน", "เดือนที่-2"],
    "usage_m1": ["usagem1", "m1", "m-1", "ย้อนหลัง 1 เดือน", "เดือนที่-1"],
    "usage_current": ["usagecurrent", "current", "หน่วยปัจจุบัน", "หน่วยเดือนนี้", "kwh"],
    "meter_photo_url": ["meterphotourl", "photo", "รูปถ่าย", "รูปมิเตอร์", "image_url"],
    "latitude": ["latitude", "lat", "ละติจูด"],
    "longitude": ["longitude", "lng", "lon", "ลองจิจูด"],
    "latlong": ["latlong", "พิกัด", "gps"],
}


def _match_header_key(raw_header: str) -> str | None:
    norm = re.sub(r"\s+", "", str(raw_header or "").strip().lower())
    for field_name, aliases in HEADER_ALIASES.items():
        for alias in aliases:
            a_norm = re.sub(r"\s+", "", alias.lower())
            if norm == a_norm or a_norm in norm:
                return field_name
    return None


def import_cases_from_file(
    source_path: Path,
    codes: set[str] | None = None,
    months_filter: set[int] | None = None,
) -> list[MrmIm01Case]:
    """นำเข้าไฟล์รายงาน IM01 (Excel .xlsx หรือ CSV) และกรองรหัส 05/06/07/09 (1-3 เดือน)"""
    allowed_codes = codes or VALID_CODES
    allowed_months = months_filter or VALID_MONTHS
    raw_rows: list[dict[str, Any]] = []

    if source_path.suffix.lower() == ".csv":
        with source_path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for r in reader:
                raw_rows.append(dict(r))
    else:
        from openpyxl import load_workbook

        wb = load_workbook(source_path, data_only=True)
        ws = wb.active
        headers = [str(c.value or "").strip() for c in next(ws.iter_rows(min_row=1, max_row=1))]
        for row in ws.iter_rows(min_row=2, values_only=True):
            if not any(v is not None and str(v).strip() != "" for v in row):
                continue
            raw_rows.append({headers[i]: row[i] for i in range(min(len(headers), len(row)))})

    cases: list[MrmIm01Case] = []
    for raw in raw_rows:
        mapped: dict[str, Any] = {}
        for k, v in raw.items():
            fk = _match_header_key(k)
            if fk and fk not in mapped:
                mapped[fk] = v

        ca = normalize_code(mapped.get("ca"))
        if not ca:
            continue
        code = normalize_anomaly_code(mapped.get("anomaly_code", "06"))
        months = max(1, min(3, int(parse_float(mapped.get("anomaly_months", 1), 1))))
        if code not in allowed_codes or months not in allowed_months:
            continue

        lat, lng = parse_lat_lng(mapped.get("latitude"), mapped.get("longitude"), mapped.get("latlong"))
        cases.append(
            MrmIm01Case(
                ca=ca,
                pea_meter=normalize_code(mapped.get("pea_meter")),
                six_digit=normalize_code(mapped.get("six_digit")),
                installation=normalize_code(mapped.get("installation")),
                customer_name=str(mapped.get("customer_name") or "").strip(),
                address=str(mapped.get("address") or "").strip(),
                route_code=str(mapped.get("route_code") or "").strip(),
                meter_brand=str(mapped.get("meter_brand") or "").strip(),
                amp_size=str(mapped.get("amp_size") or "").strip(),
                phase_wire_volt=str(mapped.get("phase_wire_volt") or "").strip(),
                anomaly_code=code,
                anomaly_months=months,
                reported_reason=str(mapped.get("reported_reason") or "").strip(),
                usage_m3=parse_float(mapped.get("usage_m3"), 0.0),
                usage_m2=parse_float(mapped.get("usage_m2"), 0.0),
                usage_m1=parse_float(mapped.get("usage_m1"), 0.0),
                usage_current=parse_float(mapped.get("usage_current"), 0.0),
                meter_photo_url=str(mapped.get("meter_photo_url") or "").strip(),
                latitude=lat,
                longitude=lng,
            )
        )
    return cases


def scrape_mrm_im01_with_playwright(
    codes: list[str],
    months: list[int],
    logger: logging.Logger,
) -> list[MrmIm01Case]:
    """
    เปิด Chromium (headless=False + persistent browser_session) ไปที่ https://mrm.pea.co.th
    ให้ผู้ใช้ Login ด้วยตนเอง แล้วดึงตารางรายงาน IM01 รหัส 05/06/07/09 (1-3 เดือน) พร้อมรายละเอียดต่อ CA
    """
    from playwright.sync_api import sync_playwright

    mrm_url = os.getenv("MRM_URL", "https://mrm.pea.co.th").strip()
    session_dir = Path(os.getenv("BROWSER_SESSION_DIR", "browser_session"))
    delay_sec = max(1.0, float(os.getenv("SEARCH_DELAY_SECONDS", "1.5")))
    nav_timeout = int(os.getenv("NAVIGATION_TIMEOUT_MS", "45000"))
    photo_dir = Path(os.getenv("OUTPUT_DIR", "output")) / "meter_photos"
    photo_dir.mkdir(parents=True, exist_ok=True)
    session_dir.mkdir(parents=True, exist_ok=True)

    extracted: list[MrmIm01Case] = []
    allowed_codes = {normalize_anomaly_code(c) for c in codes}
    allowed_months = {int(m) for m in months}

    with sync_playwright() as p:
        # กติกาเหล็ก: headless=False และ Persistent Browser Context เสมอ
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(session_dir),
            headless=False,
            viewport={"width": 1366, "height": 860},
        )
        page = context.pages[0] if context.pages else context.new_page()
        page.set_default_timeout(nav_timeout)

        logger.info("กำลังเปิด %s — กรุณา Login ด้วยตนเอง แล้วไปที่หน้ารายงาน IM01 (รหัส %s, เดือน %s)", mrm_url, ",".join(sorted(allowed_codes)), ",".join(map(str, sorted(allowed_months))))
        page.goto(mrm_url, wait_until="domcontentloaded", timeout=nav_timeout)

        print("\n" + "=" * 72)
        print("🔐 ขั้นตอนผู้ใช้ (กติกาเหล็กปี 70):")
        print("  1) Login เข้าสู่ระบบ https://mrm.pea.co.th ด้วยตนเอง (หากมี CAPTCHA ให้จัดการเอง)")
        print(f"  2) เปิดหน้ารายงานมิเตอร์ผิดปกติ IM01 กรองรหัส {', '.join(sorted(allowed_codes))} ({', '.join(map(str, sorted(allowed_months)))} เดือน)")
        print("  3) เมื่อตารางข้อมูลแสดงผลบนหน้าจอแล้ว ให้กด Enter ที่หน้าต่างนี้เพื่อให้ Agent ดึงข้อมูล")
        print("=" * 72)
        input("👉 กด Enter เพื่อเริ่มดึงข้อมูลและวิเคราะห์ด้วย AI Agent... ")

        # อ่านข้อมูลจากตารางที่แสดงบนหน้า MRM
        rows_data: list[dict[str, str]] = page.evaluate(
            """() => {
              const tables = Array.from(document.querySelectorAll('table'));
              let best = null;
              let maxRows = 0;
              for (const t of tables) {
                const bodyRows = t.querySelectorAll('tbody tr').length;
                if (bodyRows > maxRows) { maxRows = bodyRows; best = t; }
              }
              if (!best) return [];
              const headers = Array.from(best.querySelectorAll('thead th, tr:first-child th')).map(th => th.innerText.trim());
              const rows = Array.from(best.querySelectorAll('tbody tr'));
              return rows.map(tr => {
                const cells = Array.from(tr.querySelectorAll('td'));
                const obj = {};
                cells.forEach((td, i) => {
                  const key = headers[i] || ('col_' + i);
                  obj[key] = td.innerText.trim();
                  const img = td.querySelector('img');
                  if (img && img.src) obj['meter_photo_url'] = img.src;
                });
                return obj;
              });
            }"""
        )

        logger.info("พบแถวข้อมูลจากตาราง MRM จำนวน %d แถว", len(rows_data))

        for idx, raw in enumerate(rows_data, start=1):
            mapped: dict[str, Any] = {}
            for k, v in raw.items():
                fk = _match_header_key(k)
                if fk and fk not in mapped:
                    mapped[fk] = v

            ca = normalize_code(mapped.get("ca"))
            if not ca:
                continue
            code = normalize_anomaly_code(mapped.get("anomaly_code", "06"))
            months_val = max(1, min(3, int(parse_float(mapped.get("anomaly_months", 1), 1))))
            if code not in allowed_codes or months_val not in allowed_months:
                continue

            lat, lng = parse_lat_lng(mapped.get("latitude"), mapped.get("longitude"), mapped.get("latlong"))
            extracted.append(
                MrmIm01Case(
                    ca=ca,
                    pea_meter=normalize_code(mapped.get("pea_meter")),
                    six_digit=normalize_code(mapped.get("six_digit")),
                    installation=normalize_code(mapped.get("installation")),
                    customer_name=str(mapped.get("customer_name") or "").strip(),
                    address=str(mapped.get("address") or "").strip(),
                    route_code=str(mapped.get("route_code") or "").strip(),
                    meter_brand=str(mapped.get("meter_brand") or "").strip(),
                    amp_size=str(mapped.get("amp_size") or "").strip(),
                    phase_wire_volt=str(mapped.get("phase_wire_volt") or "").strip(),
                    anomaly_code=code,
                    anomaly_months=months_val,
                    reported_reason=str(mapped.get("reported_reason") or "").strip(),
                    usage_m3=parse_float(mapped.get("usage_m3"), 0.0),
                    usage_m2=parse_float(mapped.get("usage_m2"), 0.0),
                    usage_m1=parse_float(mapped.get("usage_m1"), 0.0),
                    usage_current=parse_float(mapped.get("usage_current"), 0.0),
                    meter_photo_url=str(mapped.get("meter_photo_url") or raw.get("meter_photo_url") or "").strip(),
                    latitude=lat,
                    longitude=lng,
                )
            )
            # กติกาเหล็ก: หน่วงเวลาอย่างน้อย 1 วินาทีระหว่างรายการ
            if idx < len(rows_data):
                time.sleep(delay_sec)

        context.close()
    return extracted


def run_ai_analysis_batch(cases: list[MrmIm01Case]) -> list[MrmIm01Case]:
    for c in cases:
        res = analyze_meter_case(
            MeterAnalysisInput(
                ca=c.ca,
                pea_meter=c.pea_meter,
                customer_name=c.customer_name,
                anomaly_code=c.anomaly_code,
                anomaly_months=c.anomaly_months,
                reported_reason=c.reported_reason,
                usage_m3=c.usage_m3,
                usage_m2=c.usage_m2,
                usage_m1=c.usage_m1,
                usage_current=c.usage_current,
                meter_photo_path=c.meter_photo_path,
                meter_photo_url=c.meter_photo_url,
            )
        )
        c.ai_recommendation = res.recommendation
        c.ai_confidence = res.confidence
        c.ai_summary = res.summary
        c.ai_details = res.to_dict()
    return cases


def export_cases_to_excel(cases: list[MrmIm01Case], output_dir: Path) -> Path:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    output_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(BANGKOK_TZ).strftime("%Y%m%d_%H%M%S")
    out_path = output_dir / f"mrm_im01_analyzed_{ts}.xlsx"

    wb = Workbook()
    ws = wb.active
    ws.title = "MRM_IM01_Analyzed"

    headers = [
        "CA", "PEAMeter", "SixDigit", "Installation", "CustomerName", "Address",
        "AnomalyCode", "AnomalyMonths", "ReportedReason",
        "UsageM3", "UsageM2", "UsageM1", "UsageCurrent",
        "Latitude", "Longitude", "MeterPhotoUrl",
        "AI_Recommendation", "AI_Confidence", "AI_Summary",
    ]
    ws.append(headers)
    header_fill = PatternFill("solid", fgColor="74045F")
    header_font = Font(bold=True, color="FFFFFF")
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")

    text_cols = {1, 2, 3, 4, 7}
    for row_idx, c in enumerate(cases, start=2):
        values = [
            c.ca, c.pea_meter, c.six_digit, c.installation, c.customer_name, c.address,
            c.anomaly_code, c.anomaly_months, c.reported_reason,
            c.usage_m3, c.usage_m2, c.usage_m1, c.usage_current,
            c.latitude, c.longitude, c.meter_photo_url,
            c.ai_recommendation, c.ai_confidence, c.ai_summary,
        ]
        for col_idx, val in enumerate(values, start=1):
            cell = ws.cell(row=row_idx, column=col_idx, value=val)
            if col_idx in text_cols:
                cell.number_format = "@"

    wb.save(out_path)
    return out_path


def sync_cases_to_gas(cases: list[MrmIm01Case], logger: logging.Logger) -> dict[str, Any]:
    import requests

    webhook = os.getenv("GAS_WEBHOOK_URL", "").strip()
    token = os.getenv("GAS_SYNC_TOKEN", "").strip()
    enabled = os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true"

    if not enabled or not webhook or not token:
        logger.info("ข้ามการซิงก์ GAS (ตั้งค่า GAS_SYNC_ENABLED=true, GAS_WEBHOOK_URL, GAS_SYNC_TOKEN ใน .env)")
        return {"ok": False, "skipped": True}

    payload = {
        "token": token,
        "action": "upsertAgentCases",
        "records": [c.to_gas_record() for c in cases],
    }
    resp = requests.post(webhook, json=payload, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    logger.info("ซิงก์ข้อมูลเข้า Google Sheets (AgentCases) สำเร็จ: %s", data)
    return data


def main() -> None:
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    logger = logging.getLogger("mrm_im01_agent")

    parser = argparse.ArgumentParser(description="PEA MRM IM01 (05/06/07/09, 1-3 เดือน) & AI Analyzer Agent")
    parser.add_argument("--mode", choices=["scrape", "import-file"], default="scrape")
    parser.add_argument("--source", type=str, default="", help="ไฟล์ Excel/CSV ต้นทางเมื่อใช้ --mode import-file")
    parser.add_argument("--codes", type=str, default="05,06,07,09", help="รหัสความผิดปกติ เช่น 05,06,07,09")
    parser.add_argument("--months", type=str, default="1,2,3", help="จำนวนเดือนผิดปกติ เช่น 1,2,3")
    parser.add_argument("--feeder", help="กรองเฉพาะหัวสาย ACHM00–ACHM09")
    args = parser.parse_args()

    codes = [normalize_anomaly_code(x) for x in args.codes.split(",") if x.strip()]
    months = [int(x.strip()) for x in args.months.split(",") if x.strip().isdigit()]
    feeder = parse_feeder_code(args.feeder)
    if args.feeder and not feeder:
        parser.error("--feeder ต้องเป็นรหัส ACHM00 ถึง ACHM09")

    if args.mode == "import-file":
        if not args.source:
            raise SystemExit("กรุณาระบุ --source <path/to/im01.xlsx|csv>")
        cases = import_cases_from_file(Path(args.source), set(codes), set(months))
    else:
        cases = scrape_mrm_im01_with_playwright(codes, months, logger)
    if feeder:
        cases = [case for case in cases if parse_feeder_code(case.route_code) == feeder]

    if not cases:
        logger.warning("ไม่พบรายการมิเตอร์ผิดปกติตามเงื่อนไขที่กำหนด")
        return

    logger.info("กำลังวิเคราะห์ %d รายการด้วย AI Meter Analyzer Agent...", len(cases))
    run_ai_analysis_batch(cases)

    out_path = export_cases_to_excel(cases, Path(os.getenv("OUTPUT_DIR", "output")))
    logger.info("บันทึกผลวิเคราะห์ Excel เรียบร้อย: %s", out_path)

    sync_cases_to_gas(cases, logger)


if __name__ == "__main__":
    main()
