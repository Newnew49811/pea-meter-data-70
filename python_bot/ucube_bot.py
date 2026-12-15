#!/usr/bin/env python3
"""
PEA UCUBE Anomaly Extractor & MRM Handoff Bot (Python + Playwright)
ดึงรายการมิเตอร์ผิดปกติ / หน่วยผิดปกติประจำเดือนจาก https://ucube.pea.co.th
สร้างไฟล์ Excel ผลลัพธ์ + สร้างไฟล์ data/input_ca.xlsx เพื่อส่งต่อไปค้นหาใน MRM
ซิงก์เข้า Google Sheets และแจ้งเตือน Telegram (เขตเวลา Asia/Bangkok)

ข้อกำหนดความปลอดภัย:
- Playwright + Chromium แบบเห็นหน้าต่าง (headless=False) + Persistent Context (browser_session)
- ผู้ใช้ Login ด้วยตนเองเสมอ (ห้ามเก็บ/กรอก Username/Password และห้ามข้าม CAPTCHA)
- หยุดรอผู้ใช้ทันทีเมื่อ Session หมดอายุหรือพบ CAPTCHA
- มี Timeout ทุกขั้นตอน และ Delay >= 1 วินาทีระหว่างการเปลี่ยนหน้า
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import re
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests
from dotenv import load_dotenv
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from playwright.sync_api import (
    BrowserContext,
    Page,
    TimeoutError as PlaywrightTimeoutError,
    sync_playwright,
)

try:
    BANGKOK_TZ = ZoneInfo("Asia/Bangkok")
except ZoneInfoNotFoundError:
    BANGKOK_TZ = timezone(timedelta(hours=7))


def now_bangkok() -> datetime:
    return datetime.now(BANGKOK_TZ)


def format_bangkok(dt: datetime | None = None) -> str:
    return (dt or now_bangkok()).strftime("%Y-%m-%d %H:%M:%S")


def sla_badge(days_left: int) -> str:
    if days_left < 0:
        return f"เกินกำหนด {abs(days_left)} วัน"
    if days_left < 2:
        return "เร่งด่วน < 2 วัน"
    return f"เหลือ {days_left} วัน"


def sla_days_left(due_date: str) -> int:
    try:
        due = datetime.strptime(due_date[:10], "%Y-%m-%d").date()
    except ValueError:
        return 7
    return (due - now_bangkok().date()).days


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


@dataclass
class UcubeConfig:
    ucube_url: str
    browser_session_dir: Path
    mrm_input_excel: Path
    output_dir: Path
    log_dir: Path
    selectors_config_path: Path
    search_delay_seconds: float
    navigation_timeout_ms: int
    action_timeout_ms: int
    max_pages: int
    telegram_enabled: bool
    telegram_bot_token: str
    telegram_chat_id: str
    gas_sync_enabled: bool
    gas_webhook_url: str
    gas_sync_token: str

    @classmethod
    def from_env(cls) -> "UcubeConfig":
        load_dotenv()
        default_sel = Path(__file__).resolve().parent.parent / "resources" / "ucube_selectors.json"
        env_sel = os.getenv("UCUBE_SELECTORS_CONFIG", "").strip()
        sel_path = Path(env_sel) if env_sel else (default_sel if default_sel.exists() else Path("ucube_selectors.json"))
        return cls(
            ucube_url=os.getenv("UCUBE_URL", "https://ucube.pea.co.th").strip(),
            browser_session_dir=Path(os.getenv("BROWSER_SESSION_DIR", "browser_session")),
            mrm_input_excel=Path(os.getenv("INPUT_EXCEL", "data/input_ca.xlsx")),
            output_dir=Path(os.getenv("OUTPUT_DIR", "output")),
            log_dir=Path(os.getenv("LOG_DIR", "logs")),
            selectors_config_path=sel_path,
            search_delay_seconds=max(1.0, float(os.getenv("SEARCH_DELAY_SECONDS", "1.5"))),
            navigation_timeout_ms=int(os.getenv("NAVIGATION_TIMEOUT_MS", "45000")),
            action_timeout_ms=int(os.getenv("ACTION_TIMEOUT_MS", "20000")),
            max_pages=int(os.getenv("UCUBE_MAX_PAGES", "100")),
            telegram_enabled=os.getenv("TELEGRAM_ENABLED", "false").strip().lower() == "true",
            telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=os.getenv("TELEGRAM_CHAT_ID", "").strip(),
            gas_sync_enabled=os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true",
            gas_webhook_url=os.getenv("GAS_WEBHOOK_URL", "").strip(),
            gas_sync_token=os.getenv("GAS_SYNC_TOKEN", "").strip(),
        )


@dataclass
class UcubeRecord:
    timestamp: str
    ca: str = ""
    pea_meter: str = ""
    six_digit: str = ""
    installation: str = ""
    route_code: str = ""
    feeder: str = ""
    customer_name: str = ""
    address: str = ""
    billing_month: str = ""
    unit_usage: str = ""
    anomaly_reason: str = ""
    anomaly_code: str = ""
    anomaly_months: int = 1
    report_group: str = ""
    meter_photo_url: str = ""
    raw_row: str = ""


class BangkokFormatter(logging.Formatter):
    def formatTime(self, record: logging.LogRecord, datefmt: str | None = None) -> str:
        return datetime.fromtimestamp(record.created, tz=BANGKOK_TZ).strftime(datefmt or "%Y-%m-%d %H:%M:%S")


def setup_logger(log_dir: Path) -> logging.Logger:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / f"ucube_bot_{now_bangkok().strftime('%Y%m%d')}.log"
    logger = logging.getLogger("pea_ucube_bot")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    fmt = BangkokFormatter("[%(asctime)s] [%(levelname)s] %(message)s")
    fh = logging.FileHandler(log_file, encoding="utf-8")
    fh.setFormatter(fmt)
    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    logger.addHandler(fh)
    logger.addHandler(sh)
    return logger


def map_header_to_field(header_text: str, aliases: dict[str, list[str]]) -> str | None:
    cleaned = re.sub(r"\s+", " ", header_text or "").strip().lower()
    if not cleaned:
        return None
    for field_name, keywords in aliases.items():
        for kw in keywords:
            if kw.lower() in cleaned:
                return field_name
    return None


def classify_report_group(anomaly_code: str, anomaly_months: int, selected_group: str = "") -> str:
    if selected_group in {"MONTHLY_7D", "ABNORMAL_OVER_1M"}:
        return selected_group
    if anomaly_months > 1 and anomaly_code in {"05", "06", "07", "09"}:
        return "ABNORMAL_OVER_1M"
    return "MONTHLY_7D"


def parse_anomaly_metadata(reason: str, code: str = "", months: int = 1) -> tuple[str, int]:
    text = str(reason or "")
    code_match = re.search(r"(?<!\d)(05|06|07|09)(?!\d)", str(code) or text)
    month_match = re.search(r"(\d+)\s*(?:เดือน|month)", text, re.IGNORECASE)
    normalized_code = code_match.group(1) if code_match else ""
    parsed_months = int(month_match.group(1)) if month_match else int(months or 1)
    return normalized_code, max(1, parsed_months)


def is_login_or_captcha(page: Page, selectors_cfg: dict[str, Any]) -> str | None:
    for sel in selectors_cfg.get("captcha_selectors", []):
        try:
            if page.locator(sel).first.is_visible(timeout=300):
                return "พบ CAPTCHA / ระบบยืนยันตัวตน"
        except Exception:
            continue
    url = (page.url or "").lower()
    if any(kw.lower() in url for kw in selectors_cfg.get("login_url_keywords", [])):
        return "Session หมดอายุ / หน้าเว็บเปลี่ยนกลับไปหน้า Login"
    for sel in selectors_cfg.get("login_element_selectors", []):
        try:
            if page.locator(sel).first.is_visible(timeout=300):
                return "พบแบบฟอร์ม Login"
        except Exception:
            continue
    return None


def pause_for_user(reason: str, logger: logging.Logger) -> None:
    logger.warning("หยุดรอผู้ใช้ดำเนินการด้วยตนเอง: %s", reason)
    print("\n" + "=" * 72)
    print(f"⚠️  {reason}")
    print("กรุณา Login หรือดำเนินการที่หน้าต่าง Chromium ด้วยตนเอง แล้วเปิดกลับหน้าตารางรายการ")
    print("=" * 72)
    choice = input(">>> กด Enter เพื่อทำต่อ หรือพิมพ์ q เพื่อหยุด: ").strip().lower()
    if choice == "q":
        raise KeyboardInterrupt("ผู้ใช้สั่งหยุดการทำงาน")


def wait_loading_hidden(page: Page, selectors_cfg: dict[str, Any], timeout_ms: int) -> None:
    for sel in selectors_cfg.get("loading_selectors", []):
        try:
            loc = page.locator(sel).first
            if loc.is_visible(timeout=250):
                loc.wait_for(state="hidden", timeout=timeout_ms)
        except Exception:
            continue


def extract_table_rows(
    page: Page, selectors_cfg: dict[str, Any], report_group: str = "MONTHLY_7D"
) -> list[UcubeRecord]:
    aliases = selectors_cfg.get("header_field_aliases", {})
    no_result_texts = selectors_cfg.get("no_result_texts", [])
    tables_data = page.evaluate(
        """() => {
            const out = [];
            for (const tbl of document.querySelectorAll('table')) {
                const st = window.getComputedStyle(tbl);
                if (st.display === 'none' || st.visibility === 'hidden') continue;
                const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th'))
                    .map(th => (th.innerText || '').trim());
                const rows = Array.from(tbl.querySelectorAll('tbody tr')).map(tr =>
                    Array.from(tr.querySelectorAll('td, th')).map(td => (td.innerText || '').trim())
                ).filter(r => r.some(c => c.length > 0));
                if (rows.length > 0) out.push({ headers, rows });
            }
            return out;
        }"""
    )

    # เลือกตารางที่มีจำนวนแถวมากที่สุดบนหน้าจอ
    if not tables_data:
        return []
    primary = max(tables_data, key=lambda t: len(t.get("rows", [])))
    headers: list[str] = primary.get("headers", [])
    rows: list[list[str]] = primary.get("rows", [])

    attr_map = {
        "CA": "ca",
        "PEAMeter": "pea_meter",
        "SixDigit": "six_digit",
        "Installation": "installation",
        "RouteCode": "route_code",
        "MRU": "route_code",
        "Feeder": "feeder",
        "CustomerName": "customer_name",
        "Address": "address",
        "BillingMonth": "billing_month",
        "UnitUsage": "unit_usage",
        "AnomalyReason": "anomaly_reason",
        "AnomalyCode": "anomaly_code",
        "AnomalyMonths": "anomaly_months",
        "ReportGroup": "report_group",
        "MeterPhotoUrl": "meter_photo_url",
    }

    records: list[UcubeRecord] = []
    ts = format_bangkok()
    for row in rows:
        joined = " | ".join(row)
        if any(nr.lower() in joined.lower() for nr in no_result_texts):
            continue
        rec = UcubeRecord(timestamp=ts, raw_row=joined[:2000])
        for idx, cell_val in enumerate(row):
            if not cell_val:
                continue
            header = headers[idx] if idx < len(headers) else ""
            mapped = map_header_to_field(header, aliases)
            if mapped and mapped in attr_map:
                attr = attr_map[mapped]
                if not getattr(rec, attr) or attr == "anomaly_months" and rec.anomaly_months == 1:
                    value = normalize_code(cell_val) if attr in ("ca", "pea_meter", "six_digit", "installation", "anomaly_code", "route_code", "feeder") else cell_val
                    setattr(rec, attr, int(re.search(r"\d+", value).group(0)) if attr == "anomaly_months" and re.search(r"\d+", value) else value)
        rec.feeder = parse_feeder_code(rec.feeder) or parse_feeder_code(rec.route_code)
        rec.anomaly_code, rec.anomaly_months = parse_anomaly_metadata(
            rec.anomaly_reason, rec.anomaly_code, rec.anomaly_months
        )
        rec.report_group = classify_report_group(rec.anomaly_code, rec.anomaly_months, rec.report_group or report_group)
        records.append(rec)
    return records


def import_ucube_file(
    source_path: Path, selectors_cfg: dict[str, Any], default_group: str = "MONTHLY_7D"
) -> list[UcubeRecord]:
    if not source_path.exists():
        raise FileNotFoundError(f"ไม่พบไฟล์ต้นทาง: {source_path}")

    aliases = selectors_cfg.get("header_field_aliases", {})
    attr_map = {
        "CA": "ca",
        "PEAMeter": "pea_meter",
        "SixDigit": "six_digit",
        "Installation": "installation",
        "RouteCode": "route_code",
        "MRU": "route_code",
        "Feeder": "feeder",
        "CustomerName": "customer_name",
        "Address": "address",
        "BillingMonth": "billing_month",
        "UnitUsage": "unit_usage",
        "AnomalyReason": "anomaly_reason",
        "AnomalyCode": "anomaly_code",
        "AnomalyMonths": "anomaly_months",
        "ReportGroup": "report_group",
        "MeterPhotoUrl": "meter_photo_url",
    }

    raw_rows: list[list[Any]] = []
    if source_path.suffix.lower() == ".csv":
        with source_path.open("r", encoding="utf-8-sig", newline="") as fh:
            raw_rows = list(csv.reader(fh))
    else:
        wb = load_workbook(source_path, data_only=True)
        ws = wb.active
        raw_rows = [list(r) for r in ws.iter_rows(values_only=True)]
        wb.close()

    if len(raw_rows) < 2:
        return []

    headers = [str(c).strip() if c is not None else "" for c in raw_rows[0]]
    ts = format_bangkok()
    records: list[UcubeRecord] = []
    for row in raw_rows[1:]:
        if not any(v is not None and str(v).strip() for v in row):
            continue
        rec = UcubeRecord(timestamp=ts, raw_row=" | ".join(str(v or "").strip() for v in row)[:2000])
        for idx, val in enumerate(row):
            if val is None or str(val).strip() == "":
                continue
            header = headers[idx] if idx < len(headers) else ""
            mapped = map_header_to_field(header, aliases)
            if mapped and mapped in attr_map:
                attr = attr_map[mapped]
                if not getattr(rec, attr) or attr == "anomaly_months" and rec.anomaly_months == 1:
                    value = normalize_code(val) if attr in ("ca", "pea_meter", "six_digit", "installation", "anomaly_code", "route_code", "feeder") else str(val).strip()
                    setattr(rec, attr, int(re.search(r"\d+", value).group(0)) if attr == "anomaly_months" and re.search(r"\d+", value) else value)
        rec.feeder = parse_feeder_code(rec.feeder) or parse_feeder_code(rec.route_code)
        rec.anomaly_code, rec.anomaly_months = parse_anomaly_metadata(
            rec.anomaly_reason, rec.anomaly_code, rec.anomaly_months
        )
        rec.report_group = classify_report_group(rec.anomaly_code, rec.anomaly_months, rec.report_group or default_group)
        records.append(rec)
    return records


def write_ucube_outputs(
    records: list[UcubeRecord],
    output_path: Path,
    mrm_input_path: Path,
) -> int:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "UCUBE_Anomalies"

    headers = [
        "Timestamp", "CA", "PEAMeter", "SixDigit", "Installation", "MRU", "Feeder",
        "CustomerName", "Address", "BillingMonth", "UnitUsage", "AnomalyReason",
        "AnomalyCode", "AnomalyMonths", "ReportGroup", "MeterPhotoUrl", "SlaDueDate", "RawRow",
    ]
    ws.append(headers)
    fill = PatternFill(start_color="74045F", end_color="74045F", fill_type="solid")
    font = Font(color="FFFFFF", bold=True)
    for col in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=col)
        c.fill = fill
        c.font = font
        c.alignment = Alignment(horizontal="center", vertical="center")

    for rec in records:
        ws.append([
            rec.timestamp, rec.ca, rec.pea_meter, rec.six_digit, rec.installation, rec.route_code, rec.feeder,
            rec.customer_name, rec.address, rec.billing_month, rec.unit_usage,
            rec.anomaly_reason, rec.anomaly_code, rec.anomaly_months,
            rec.report_group, rec.meter_photo_url,
            (now_bangkok().date() + timedelta(days=7)).isoformat(), rec.raw_row,
        ])
        r_idx = ws.max_row
        for col_idx in (2, 3, 4, 5):
            ws.cell(row=r_idx, column=col_idx).number_format = "@"

    ws.freeze_panes = "A2"
    wb.save(output_path)
    wb.close()

    # สร้างไฟล์ data/input_ca.xlsx (ไม่ซ้ำ CA) สำหรับส่งต่อให้ mrm_bot.py
    mrm_input_path.parent.mkdir(parents=True, exist_ok=True)
    wb_mrm = Workbook()
    ws_mrm = wb_mrm.active
    ws_mrm.title = "CA_List"
    mrm_headers = ["CA", "PEAMeter", "SixDigit", "CustomerName", "AnomalyReason", "Source"]
    ws_mrm.append(mrm_headers)
    for col in range(1, len(mrm_headers) + 1):
        c = ws_mrm.cell(row=1, column=col)
        c.fill = fill
        c.font = font
        c.alignment = Alignment(horizontal="center", vertical="center")

    seen_ca: set[str] = set()
    handoff_count = 0
    for rec in records:
        if not rec.ca or rec.ca in seen_ca:
            continue
        seen_ca.add(rec.ca)
        ws_mrm.append([rec.ca, rec.pea_meter, rec.six_digit, rec.customer_name, rec.anomaly_reason, "UCUBE"])
        r_idx = ws_mrm.max_row
        for col_idx in (1, 2, 3):
            ws_mrm.cell(row=r_idx, column=col_idx).number_format = "@"
        handoff_count += 1

    ws_mrm.freeze_panes = "A2"
    wb_mrm.save(mrm_input_path)
    wb_mrm.close()
    return handoff_count


def sync_to_gas(config: UcubeConfig, records: list[UcubeRecord], logger: logging.Logger) -> str:
    if not config.gas_sync_enabled:
        return "ไม่ได้เปิดใช้งาน"
    if not config.gas_webhook_url or not config.gas_sync_token:
        return "ข้าม (ยังไม่ได้ตั้งค่า GAS URL/Token)"

    payload = {
        "action": "import_ucube_reports",
        "token": config.gas_sync_token,
        "source": "ucube_bot_playwright",
        "timestamp": format_bangkok(),
        "records": [
            {
                "timestamp": r.timestamp,
                "ca": r.ca,
                "peaMeter": r.pea_meter,
                "sixDigit": r.six_digit,
                "installation": r.installation,
                "routeCode": r.route_code,
                "feeder": r.feeder,
                "customerName": r.customer_name,
                "status": "ตรวจพบผิดปกติ (UCUBE)",
                "remark": " | ".join(filter(None, [r.billing_month, r.unit_usage, r.anomaly_reason])),
                "anomalyCode": r.anomaly_code or parse_anomaly_metadata(r.anomaly_reason)[0] or "05",
                "anomalyMonths": r.anomaly_months,
                "anomalyGroup": r.report_group or classify_report_group(r.anomaly_code, r.anomaly_months),
                "receivedAt": now_bangkok().date().isoformat(),
                "slaDueDate": (now_bangkok().date() + timedelta(days=7)).isoformat(),
                "billingMonth": r.billing_month,
                "unitUsage": r.unit_usage,
                "anomalyReason": r.anomaly_reason,
                "reportedReason": r.anomaly_reason,
                "meterPhotoUrl": r.meter_photo_url,
                "usageCurrent": r.unit_usage,
            }
            for r in records if r.ca or r.pea_meter
        ],
    }
    try:
        resp = requests.post(config.gas_webhook_url, json=payload, timeout=30)
        resp.raise_for_status()
        data = resp.json()
        if data.get("ok"):
            return f"สำเร็จ (เพิ่ม {data.get('inserted', 0)} แถว, ซ้ำ {data.get('duplicates', 0)} หมายเลข PEA)"
        return f"ไม่สำเร็จ ({data.get('error', 'Unknown')})"
    except Exception as exc:
        logger.error("ซิงก์ GAS ไม่สำเร็จ: %s", exc)
        return f"ผิดพลาด ({exc})"


def send_telegram(config: UcubeConfig, text: str, file_path: Path | None, logger: logging.Logger) -> None:
    if not config.telegram_enabled or not config.telegram_bot_token or not config.telegram_chat_id:
        return
    try:
        requests.post(
            f"https://api.telegram.org/bot{config.telegram_bot_token}/sendMessage",
            json={"chat_id": config.telegram_chat_id, "text": text},
            timeout=20,
        ).raise_for_status()
        if file_path and file_path.exists():
            with file_path.open("rb") as fh:
                requests.post(
                    f"https://api.telegram.org/bot{config.telegram_bot_token}/sendDocument",
                    data={"chat_id": config.telegram_chat_id, "caption": f"ไฟล์ผลลัพธ์ UCUBE ({format_bangkok()})"},
                    files={"document": (file_path.name, fh)},
                    timeout=45,
                ).raise_for_status()
        logger.info("ส่งสรุปและไฟล์ UCUBE เข้า Telegram สำเร็จ")
    except Exception as exc:
        logger.error("ส่ง Telegram ไม่สำเร็จ: %s", exc)


def run_inspector(page: Page) -> None:
    info = page.evaluate(
        """() => ({
            url: location.href,
            tables: Array.from(document.querySelectorAll('table'))
                .filter(t => t.offsetParent !== null)
                .map((t, idx) => ({
                    index: idx,
                    id: t.id || '',
                    className: t.className || '',
                    headers: Array.from(t.querySelectorAll('thead th, tr:first-child th')).map(th => (th.innerText || '').trim()),
                    rowCount: t.querySelectorAll('tbody tr').length
                })),
            buttons: Array.from(document.querySelectorAll('button, a.paginate_button, li.ant-pagination-next'))
                .filter(el => el.offsetParent !== null)
                .map(el => ({ tag: el.tagName.toLowerCase(), id: el.id || '', className: el.className || '', text: (el.innerText || '').trim().slice(0, 50) }))
        })"""
    )
    print(json.dumps(info, ensure_ascii=False, indent=2))


def main() -> int:
    parser = argparse.ArgumentParser(description="PEA UCUBE Anomaly Bot (Python + Playwright)")
    parser.add_argument("--mode", choices=["scrape", "import-file"], default="scrape")
    parser.add_argument("--source", type=Path, help="ไฟล์ Excel/CSV จาก UCUBE (ใช้ร่วมกับ --mode import-file)")
    parser.add_argument(
        "--report-group",
        choices=["MONTHLY_7D", "ABNORMAL_OVER_1M", "BOTH"],
        default="MONTHLY_7D",
        help="นำเข้ารายงานประจำเดือน, ผิดปกติเกิน 1 เดือน หรือทั้งสองกลุ่ม",
    )
    parser.add_argument("--feeder", help="กรองเฉพาะหัวสาย ACHM00–ACHM99")
    parser.add_argument("--inspect", action="store_true", help="สแกน Selector ตารางและปุ่มบนหน้า UCUBE ปัจจุบัน")
    args = parser.parse_args()
    if args.feeder:
        parsed_feeder = parse_feeder_code(args.feeder)
        if not parsed_feeder:
            parser.error("--feeder ต้องเป็นรหัส ACHM00 ถึง ACHM99")
        args.feeder = parsed_feeder

    config = UcubeConfig.from_env()
    logger = setup_logger(config.log_dir)
    selectors_cfg = json.loads(config.selectors_config_path.read_text(encoding="utf-8"))
    started_at = now_bangkok()

    records: list[UcubeRecord] = []

    if args.mode == "import-file" and not args.inspect:
        if not args.source:
            logger.error("กรุณาระบุ --source <path/to/ucube_export.xlsx|csv>")
            return 1
        default_group = args.report_group if args.report_group != "BOTH" else ""
        records = import_ucube_file(args.source, selectors_cfg, default_group)
        if args.feeder:
            records = [record for record in records if parse_feeder_code(record.feeder or record.route_code) == args.feeder]
        logger.info("นำเข้าไฟล์ UCUBE สำเร็จจำนวน %d รายการ", len(records))
    else:
        config.browser_session_dir.mkdir(parents=True, exist_ok=True)
        with sync_playwright() as p:
            context: BrowserContext = p.chromium.launch_persistent_context(
                user_data_dir=str(config.browser_session_dir.resolve()),
                headless=False,
                viewport={"width": 1366, "height": 860},
                locale="th-TH",
                timezone_id="Asia/Bangkok",
                args=["--start-maximized"],
            )
            context.set_default_timeout(config.action_timeout_ms)
            context.set_default_navigation_timeout(config.navigation_timeout_ms)
            try:
                page = context.pages[0] if context.pages else context.new_page()
                try:
                    page.goto(config.ucube_url, wait_until="domcontentloaded", timeout=config.navigation_timeout_ms)
                except PlaywrightTimeoutError:
                    logger.warning("หน้าเว็บโหลดเกินเวลาเบื้องต้น กรุณาตรวจสอบในหน้าต่าง Chromium")

                print("\n" + "=" * 72)
                print("ขั้นตอนก่อนเริ่มดึงข้อมูล UCUBE:")
                print(f"  1) Login เข้า {config.ucube_url} ด้วยตนเองในหน้าต่าง Chromium")
                print("  2) เปิดหน้ารายงาน U-CUBE ที่ต้องการ และเลือกตัวกรองให้ตารางแสดงผล")
                print("  3) กลับมาที่ Terminal แล้วกด Enter เพื่อเริ่มทำงาน")
                print("=" * 72)
                input(">>> กด Enter เมื่อพร้อม: ")

                active_page = context.pages[-1] if context.pages else page
                if args.inspect:
                    run_inspector(active_page)
                    input("\n>>> กด Enter เพื่อปิดหน้าต่างเบราว์เซอร์: ")
                    return 0

                groups = ["MONTHLY_7D", "ABNORMAL_OVER_1M"] if args.report_group == "BOTH" else [args.report_group]
                seen_raw: set[str] = set()
                for group_idx, report_group in enumerate(groups):
                    if group_idx:
                        print(f"\nเปลี่ยนตัวกรอง U-CUBE เป็นรายงาน {report_group} แล้วกลับมากด Enter")
                        input(">>> กด Enter เมื่อแสดงตารางกลุ่มนี้แล้ว: ")
                    for page_num in range(1, config.max_pages + 1):
                        guard = is_login_or_captcha(active_page, selectors_cfg)
                        while guard:
                            pause_for_user(guard, logger)
                            guard = is_login_or_captcha(active_page, selectors_cfg)

                        wait_loading_hidden(active_page, selectors_cfg, config.action_timeout_ms)
                        page_records = extract_table_rows(active_page, selectors_cfg, report_group)
                        added = 0
                        for rec in page_records:
                            rec.report_group = report_group
                            rec.anomaly_code, rec.anomaly_months = parse_anomaly_metadata(
                                rec.anomaly_reason, rec.anomaly_code, rec.anomaly_months
                            )
                            if report_group == "ABNORMAL_OVER_1M" and (
                                rec.anomaly_code not in {"05", "06", "07", "09"} or rec.anomaly_months <= 1
                            ):
                                continue
                            rec.feeder = parse_feeder_code(rec.feeder) or parse_feeder_code(rec.route_code)
                            if args.feeder and rec.feeder != args.feeder:
                                continue
                            key = report_group + "|" + rec.raw_row
                            if rec.raw_row and key not in seen_raw:
                                seen_raw.add(key)
                                records.append(rec)
                                added += 1
                        logger.info(
                            "%s หน้า %d: อ่านได้ %d แถว (เพิ่มใหม่ %d แถว)",
                            report_group, page_num, len(page_records), added,
                        )

                        next_btn = None
                        for sel in selectors_cfg.get("next_page_selectors", []):
                            try:
                                loc = active_page.locator(sel).first
                                if loc.is_visible(timeout=400) and loc.is_enabled(timeout=400):
                                    next_btn = loc
                                    break
                            except Exception:
                                continue
                        if next_btn is None or added == 0:
                            break
                        next_btn.click(timeout=config.action_timeout_ms)
                        time.sleep(config.search_delay_seconds)
            finally:
                context.close()

    output_path = config.output_dir / f"ucube_anomalies_{now_bangkok().strftime('%Y%m%d_%H%M%S')}.xlsx"
    handoff_count = write_ucube_outputs(records, output_path, config.mrm_input_excel)
    gas_status = sync_to_gas(config, records, logger)

    sla_lines = [
        f"• PEA {r.pea_meter or '-'} / รหัส {r.anomaly_code or '-'}: "
        f"{sla_badge(sla_days_left((now_bangkok().date() + timedelta(days=7)).isoformat()))}"
        for r in records[:15]
    ]
    summary = "\n".join([
        "📊 สรุปผลการทำงาน UCUBE Bot (กฟภ.)",
        "--------------------------------",
        f"🕒 เริ่มทำงาน: {format_bangkok(started_at)} (Asia/Bangkok)",
        f"🏁 เสร็จสิ้น: {format_bangkok()} (Asia/Bangkok)",
        f"📋 รายการผิดปกติที่ดึงได้: {len(records)} รายการ",
        f"📥 MONTHLY_7D {sum(r.report_group == 'MONTHLY_7D' for r in records)} | ABNORMAL_OVER_1M {sum(r.report_group == 'ABNORMAL_OVER_1M' for r in records)}",
        "⏳ SLA 7 วัน: " + ("; ".join(sla_lines) if sla_lines else "ไม่มีรายการ"),
        f"➡️ ส่งต่อเข้า MRM ({config.mrm_input_excel}): {handoff_count} หมายเลข CA",
        f"☁️ ซิงก์ Google Sheets: {gas_status}",
        f"📁 ไฟล์ผลลัพธ์: {output_path.name}",
    ])
    print("\n" + summary + "\n")
    send_telegram(config, summary, output_path, logger)
    return 0


if __name__ == "__main__":
    sys.exit(main())
