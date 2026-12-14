#!/usr/bin/env python3
"""
PEA MRM Browser Automation Bot (Python + Playwright)
ระบบอัตโนมัติสำหรับค้นหาและดึงข้อมูลมิเตอร์จากระบบ MRM การไฟฟ้าส่วนภูมิภาค (https://mrm.pea.co.th)

ข้อกำหนดความปลอดภัยที่บังคับใช้อย่างเข้มงวด:
- ใช้ Playwright + Chromium แบบเห็นหน้าต่าง (headless=False) เท่านั้น
- ใช้ Persistent Browser Context เก็บ Session ไว้ในโฟลเดอร์ browser_session
- ผู้ใช้เป็นผู้ Login ด้วยตนเอง (ห้ามเก็บหรือกรอก Username/Password อัตโนมัติ)
- ห้ามหลบ CAPTCHA หรือระบบรักษาความปลอดภัย หากพบหน้า Login/CAPTCHA จะหยุดรอผู้ใช้
- มี Timeout ทุกขั้นตอนสำคัญ และหน่วงเวลาระหว่างการค้นหาแต่ละรายการ >= 1 วินาที
- รองรับเขตเวลา Asia/Bangkok และภาษาไทยสมบูรณ์
"""

from __future__ import annotations

import argparse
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
    Locator,
    Page,
    TimeoutError as PlaywrightTimeoutError,
    sync_playwright,
)

# ---------------------------------------------------------------------------
# Timezone (Asia/Bangkok)
# ---------------------------------------------------------------------------
try:
    BANGKOK_TZ = ZoneInfo("Asia/Bangkok")
except ZoneInfoNotFoundError:
    BANGKOK_TZ = timezone(timedelta(hours=7))


def now_bangkok() -> datetime:
    return datetime.now(BANGKOK_TZ)


def format_bangkok(dt: datetime | None = None) -> str:
    target = dt or now_bangkok()
    return target.strftime("%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
@dataclass
class BotConfig:
    mrm_url: str
    browser_session_dir: Path
    input_excel: Path
    input_sheet_name: str
    ca_column_name: str
    output_dir: Path
    log_dir: Path
    selectors_config_path: Path
    search_delay_seconds: float
    navigation_timeout_ms: int
    action_timeout_ms: int
    result_wait_timeout_ms: int
    telegram_enabled: bool
    telegram_bot_token: str
    telegram_chat_id: str
    gas_sync_enabled: bool
    gas_webhook_url: str
    gas_sync_token: str

    @classmethod
    def from_env(cls) -> "BotConfig":
        load_dotenv()

        raw_delay = float(os.getenv("SEARCH_DELAY_SECONDS", "1.5"))
        # ข้อกำหนดเข้มงวด: หน่วงเวลาอย่างน้อย 1 วินาทีระหว่างการค้นหาแต่ละรายการ
        enforced_delay = max(1.0, raw_delay)

        return cls(
            mrm_url=os.getenv("MRM_URL", "https://mrm.pea.co.th").strip(),
            browser_session_dir=Path(os.getenv("BROWSER_SESSION_DIR", "browser_session")),
            input_excel=Path(os.getenv("INPUT_EXCEL", "data/input_ca.xlsx")),
            input_sheet_name=os.getenv("INPUT_SHEET_NAME", "").strip(),
            ca_column_name=os.getenv("CA_COLUMN_NAME", "CA").strip(),
            output_dir=Path(os.getenv("OUTPUT_DIR", "output")),
            log_dir=Path(os.getenv("LOG_DIR", "logs")),
            selectors_config_path=Path(os.getenv("SELECTORS_CONFIG", "selectors_config.json")),
            search_delay_seconds=enforced_delay,
            navigation_timeout_ms=int(os.getenv("NAVIGATION_TIMEOUT_MS", "45000")),
            action_timeout_ms=int(os.getenv("ACTION_TIMEOUT_MS", "20000")),
            result_wait_timeout_ms=int(os.getenv("RESULT_WAIT_TIMEOUT_MS", "25000")),
            telegram_enabled=os.getenv("TELEGRAM_ENABLED", "false").strip().lower() == "true",
            telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=os.getenv("TELEGRAM_CHAT_ID", "").strip(),
            gas_sync_enabled=os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true",
            gas_webhook_url=os.getenv("GAS_WEBHOOK_URL", "").strip(),
            gas_sync_token=os.getenv("GAS_SYNC_TOKEN", "").strip(),
        )


@dataclass
class SearchRecord:
    timestamp: str
    ca: str
    pea_meter: str = ""
    six_digit: str = ""
    installation: str = ""
    customer_name: str = ""
    address: str = ""
    product: str = ""
    amp_size: str = ""
    phase: str = ""
    wire: str = ""
    volt: str = ""
    status: str = ""
    remark: str = ""
    raw_result: str = ""
    bot_state: str = "SUCCESS"  # SUCCESS | NOT_FOUND | ERROR


@dataclass
class RunSummary:
    started_at: datetime = field(default_factory=now_bangkok)
    finished_at: datetime | None = None
    total: int = 0
    success: int = 0
    not_found: int = 0
    error: int = 0
    output_file: Path | None = None
    gas_sync_status: str = "ไม่ได้เปิดใช้งาน"

    def to_thai_message(self) -> str:
        end_dt = self.finished_at or now_bangkok()
        duration_sec = max(0, int((end_dt - self.started_at).total_seconds()))
        mins, secs = divmod(duration_sec, 60)
        lines = [
            "📊 สรุปผลการทำงาน MRM Bot (กฟภ.)",
            "--------------------------------",
            f"🕒 เริ่มทำงาน: {format_bangkok(self.started_at)} (Asia/Bangkok)",
            f"🏁 เสร็จสิ้น: {format_bangkok(end_dt)} (Asia/Bangkok)",
            f"⏱️ ใช้เวลา: {mins} นาที {secs} วินาที",
            f"📋 ทั้งหมด: {self.total} รายการ",
            f"✅ พบข้อมูล: {self.success} รายการ",
            f"🔎 ไม่พบข้อมูล: {self.not_found} รายการ",
            f"❌ ผิดพลาด: {self.error} รายการ",
            f"☁️ ซิงก์ Google Sheets: {self.gas_sync_status}",
        ]
        if self.output_file:
            lines.append(f"📁 ไฟล์ผลลัพธ์: {self.output_file.name}")
        return "\n".join(lines)


# ---------------------------------------------------------------------------
# Logging Setup (UTF-8 + Asia/Bangkok)
# ---------------------------------------------------------------------------
class BangkokFormatter(logging.Formatter):
    def formatTime(self, record: logging.LogRecord, datefmt: str | None = None) -> str:
        dt = datetime.fromtimestamp(record.created, tz=BANGKOK_TZ)
        return dt.strftime(datefmt or "%Y-%m-%d %H:%M:%S")


def setup_logger(log_dir: Path) -> logging.Logger:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / f"mrm_bot_{now_bangkok().strftime('%Y%m%d')}.log"

    logger = logging.getLogger("pea_mrm_bot")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    formatter = BangkokFormatter("[%(asctime)s] [%(levelname)s] %(message)s")

    file_handler = logging.FileHandler(log_file, encoding="utf-8")
    file_handler.setFormatter(formatter)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)

    logger.addHandler(file_handler)
    logger.addHandler(stream_handler)
    return logger


# ---------------------------------------------------------------------------
# Excel Input / Output Helpers
# ---------------------------------------------------------------------------
OUTPUT_HEADERS = [
    "Timestamp",
    "CA",
    "PEAMeter",
    "SixDigit",
    "Installation",
    "CustomerName",
    "Address",
    "Product",
    "AmpSize",
    "Phase",
    "Wire",
    "Volt",
    "Status",
    "Remark",
    "BotState",
    "RawResult",
]


def normalize_ca_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value)).strip()
    return str(value).strip()


def read_ca_list_from_excel(
    excel_path: Path,
    sheet_name: str = "",
    ca_column_name: str = "CA",
) -> list[str]:
    if not excel_path.exists():
        raise FileNotFoundError(
            f"ไม่พบไฟล์ Excel ต้นทาง: {excel_path}\n"
            "กรุณาสร้างไฟล์ตัวอย่างด้วยคำสั่ง: python create_sample_excel.py"
        )

    wb = load_workbook(excel_path, data_only=True)
    ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active

    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return []

    header_row = [str(c).strip() if c is not None else "" for c in rows[0]]
    ca_col_idx = 0
    for idx, header in enumerate(header_row):
        if header.lower() == ca_column_name.lower() or "ca" == header.lower():
            ca_col_idx = idx
            break

    ca_list: list[str] = []
    seen: set[str] = set()
    for row in rows[1:]:
        if ca_col_idx >= len(row):
            continue
        ca_val = normalize_ca_value(row[ca_col_idx])
        if not ca_val:
            continue
        if ca_val not in seen:
            seen.add(ca_val)
            ca_list.append(ca_val)

    wb.close()
    return ca_list


class IncrementalExcelWriter:
    """บันทึกผลลัพธ์ลงไฟล์ Excel ทันทีทีละรายการ เพื่อป้องกันข้อมูลสูญหายหากเกิดเหตุขัดข้อง."""

    def __init__(self, output_path: Path) -> None:
        self.output_path = output_path
        self.output_path.parent.mkdir(parents=True, exist_ok=True)
        self.wb = Workbook()
        self.ws = self.wb.active
        self.ws.title = "MRM_Results"

        self.ws.append(OUTPUT_HEADERS)
        header_fill = PatternFill(start_color="74045F", end_color="74045F", fill_type="solid")
        header_font = Font(color="FFFFFF", bold=True)
        for col_idx in range(1, len(OUTPUT_HEADERS) + 1):
            cell = self.ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")

        self.ws.freeze_panes = "A2"
        self._set_column_widths()
        self.wb.save(self.output_path)

    def _set_column_widths(self) -> None:
        widths = {
            "A": 20, "B": 18, "C": 18, "D": 14, "E": 18, "F": 28,
            "G": 38, "H": 18, "I": 12, "J": 10, "K": 10, "L": 12,
            "M": 18, "N": 28, "O": 14, "P": 45,
        }
        for col_letter, width in widths.items():
            self.ws.column_dimensions[col_letter].width = width

    def append_record(self, rec: SearchRecord) -> None:
        row_values = [
            rec.timestamp,
            rec.ca,
            rec.pea_meter,
            rec.six_digit,
            rec.installation,
            rec.customer_name,
            rec.address,
            rec.product,
            rec.amp_size,
            rec.phase,
            rec.wire,
            rec.volt,
            rec.status,
            rec.remark,
            rec.bot_state,
            rec.raw_result,
        ]
        self.ws.append(row_values)
        current_row = self.ws.max_row
        # บังคับฟอร์แมต Text สำหรับคอลัมน์รหัส (CA, PEAMeter, SixDigit, Installation)
        for col_idx in (2, 3, 4, 5):
            self.ws.cell(row=current_row, column=col_idx).number_format = "@"
        self.wb.save(self.output_path)

    def write_summary_sheet(self, summary: RunSummary) -> None:
        if "Summary" in self.wb.sheetnames:
            del self.wb["Summary"]
        ws_sum = self.wb.create_sheet(title="Summary")
        rows = [
            ("รายการ", "ค่า"),
            ("เวลาเริ่มทำงาน (Asia/Bangkok)", format_bangkok(summary.started_at)),
            ("เวลาเสร็จสิ้น (Asia/Bangkok)", format_bangkok(summary.finished_at)),
            ("จำนวน CA ทั้งหมด", summary.total),
            ("พบข้อมูล (SUCCESS)", summary.success),
            ("ไม่พบข้อมูล (NOT_FOUND)", summary.not_found),
            ("ผิดพลาด (ERROR)", summary.error),
            ("ซิงก์ Google Sheets", summary.gas_sync_status),
        ]
        for r in rows:
            ws_sum.append(list(r))
        ws_sum.column_dimensions["A"].width = 32
        ws_sum.column_dimensions["B"].width = 30
        self.wb.save(self.output_path)

    def close(self) -> None:
        self.wb.close()


# ---------------------------------------------------------------------------
# Telegram & Google Apps Script Notification / Sync
# ---------------------------------------------------------------------------
def send_telegram_message(token: str, chat_id: str, text: str, logger: logging.Logger) -> bool:
    if not token or not chat_id:
        logger.warning("ข้ามการส่ง Telegram เนื่องจากยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN หรือ TELEGRAM_CHAT_ID")
        return False
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        resp = requests.post(
            url,
            json={"chat_id": chat_id, "text": text},
            timeout=20,
        )
        resp.raise_for_status()
        logger.info("ส่งข้อความสรุปเข้า Telegram สำเร็จ")
        return True
    except Exception as exc:
        logger.error("ส่งข้อความ Telegram ไม่สำเร็จ: %s", exc)
        return False


def send_telegram_document(
    token: str,
    chat_id: str,
    file_path: Path,
    caption: str,
    logger: logging.Logger,
) -> bool:
    if not token or not chat_id or not file_path.exists():
        return False
    url = f"https://api.telegram.org/bot{token}/sendDocument"
    try:
        with file_path.open("rb") as fh:
            resp = requests.post(
                url,
                data={"chat_id": chat_id, "caption": caption[:1000]},
                files={"document": (file_path.name, fh)},
                timeout=45,
            )
        resp.raise_for_status()
        logger.info("ส่งไฟล์ผลลัพธ์เข้า Telegram สำเร็จ: %s", file_path.name)
        return True
    except Exception as exc:
        logger.error("ส่งไฟล์ผลลัพธ์เข้า Telegram ไม่สำเร็จ: %s", exc)
        return False


def sync_results_to_gas(
    config: BotConfig,
    records: list[SearchRecord],
    logger: logging.Logger,
) -> str:
    if not config.gas_sync_enabled:
        return "ไม่ได้เปิดใช้งาน"
    if not config.gas_webhook_url or not config.gas_sync_token:
        logger.warning("เปิด GAS_SYNC_ENABLED แต่ยังไม่ได้กำหนด GAS_WEBHOOK_URL หรือ GAS_SYNC_TOKEN")
        return "ข้าม (ยังไม่ได้ตั้งค่า URL/Token)"

    payload = {
        "action": "syncInspectionResults",
        "token": config.gas_sync_token,
        "source": "mrm_bot_playwright",
        "timestamp": format_bangkok(),
        "records": [
            {
                "timestamp": r.timestamp,
                "ca": r.ca,
                "peaMeter": r.pea_meter,
                "sixDigit": r.six_digit,
                "installation": r.installation,
                "customerName": r.customer_name,
                "status": r.status or r.bot_state,
                "remark": r.remark,
            }
            for r in records
        ],
    }
    try:
        resp = requests.post(config.gas_webhook_url, json=payload, timeout=30)
        resp.raise_for_status()
        data = resp.json()
        if data.get("ok"):
            msg = f"สำเร็จ (บันทึก {data.get('inserted', 0)} แถว, อัปเดตงานค้าง {data.get('updatedPending', 0)} รายการ)"
            logger.info("ซิงก์ข้อมูลเข้า Google Sheets %s", msg)
            return msg
        err_msg = str(data.get("error", "Unknown GAS response"))
        logger.error("ซิงก์ Google Sheets ไม่สำเร็จ: %s", err_msg)
        return f"ไม่สำเร็จ ({err_msg})"
    except Exception as exc:
        logger.error("เชื่อมต่อ GAS Webhook ล้มเหลว: %s", exc)
        return f"ผิดพลาด ({exc})"


# ---------------------------------------------------------------------------
# Browser Helper Functions (Strict Safety & Reliability)
# ---------------------------------------------------------------------------
def load_selectors_config(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise FileNotFoundError(f"ไม่พบไฟล์กำหนด Selector: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def find_first_visible_locator(page: Page, selectors: list[str], timeout_ms: int) -> Locator | None:
    per_selector_timeout = max(800, min(3000, timeout_ms // max(1, len(selectors))))
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            loc.wait_for(state="visible", timeout=per_selector_timeout)
            return loc
        except PlaywrightTimeoutError:
            continue
        except Exception:
            continue
    return None


def is_login_required(page: Page, selectors_cfg: dict[str, Any]) -> bool:
    current_url = (page.url or "").lower()
    for kw in selectors_cfg.get("login_url_keywords", []):
        if kw.lower() in current_url:
            return True
    for sel in selectors_cfg.get("login_element_selectors", []):
        try:
            if page.locator(sel).first.is_visible(timeout=400):
                return True
        except Exception:
            continue
    return False


def is_captcha_present(page: Page, selectors_cfg: dict[str, Any]) -> bool:
    for sel in selectors_cfg.get("captcha_selectors", []):
        try:
            if page.locator(sel).first.is_visible(timeout=400):
                return True
        except Exception:
            continue
    return False


def pause_for_manual_intervention(
    reason: str,
    config: BotConfig,
    logger: logging.Logger,
) -> None:
    """หยุดการทำงานอย่างปลอดภัยเมื่อพบหน้า Login หมดอายุ หรือ CAPTCHA โดยไม่พยายามข้ามระบบความปลอดภัย."""
    logger.warning("หยุดรอผู้ใช้ดำเนินการด้วยตนเอง: %s", reason)
    print("\n" + "=" * 72)
    print(f"⚠️  ตรวจพบเงื่อนไขที่ต้องให้ผู้ใช้ดำเนินการด้วยตนเอง: {reason}")
    print("กรุณาตรวจสอบหน้าต่างเบราว์เซอร์ Chromium:")
    print("  1) Login หรือยืนยันตัวตนให้เรียบร้อยด้วยตนเอง (ห้ามให้บอทข้ามระบบป้องกัน)")
    print("  2) เปิดกลับไปที่หน้าเมนูค้นหาหมายเลข CA")
    print("  3) กลับมาที่ Terminal นี้แล้วกด Enter เพื่อทำรายการต่อ (หรือพิมพ์ q แล้วกด Enter เพื่อหยุด)")
    print("=" * 72)

    if config.telegram_enabled:
        send_telegram_message(
            config.telegram_bot_token,
            config.telegram_chat_id,
            f"⚠️ MRM Bot หยุดรอผู้ใช้ที่หน้าเครื่อง: {reason}",
            logger,
        )

    user_choice = input(">>> กด Enter เพื่อทำต่อ หรือพิมพ์ q เพื่อหยุดโปรแกรม: ").strip().lower()
    if user_choice == "q":
        raise KeyboardInterrupt("ผู้ใช้สั่งหยุดการทำงานระหว่างรอการยืนยันตัวตน")


def wait_for_loading_to_finish(page: Page, selectors_cfg: dict[str, Any], timeout_ms: int) -> None:
    for sel in selectors_cfg.get("loading_selectors", []):
        try:
            loc = page.locator(sel).first
            if loc.is_visible(timeout=300):
                loc.wait_for(state="hidden", timeout=timeout_ms)
        except Exception:
            continue


def map_header_to_field(header_text: str, aliases: dict[str, list[str]]) -> str | None:
    cleaned = re.sub(r"\s+", " ", header_text or "").strip().lower()
    if not cleaned:
        return None
    for field_name, keywords in aliases.items():
        for kw in keywords:
            if kw.lower() in cleaned:
                return field_name
    return None


def extract_result_from_page(
    page: Page,
    ca: str,
    selectors_cfg: dict[str, Any],
) -> SearchRecord:
    """อ่านผลลัพธ์จากตาราง (Table) หรือโครงสร้าง Key-Value บนหน้าเว็บ พร้อมเก็บ RawResult สำรองเสมอ."""
    rec = SearchRecord(timestamp=format_bangkok(), ca=ca)
    aliases: dict[str, list[str]] = selectors_cfg.get("header_field_aliases", {})
    no_result_texts: list[str] = selectors_cfg.get("no_result_texts", [])

    body_text = ""
    try:
        body_text = page.locator("body").inner_text(timeout=5000)
    except Exception:
        body_text = ""

    # 1) พยายามดึงข้อมูลจาก <table> ที่มองเห็นได้บนหน้าเว็บ
    extracted_pairs: dict[str, str] = {}
    raw_chunks: list[str] = []

    try:
        tables_data = page.evaluate(
            """() => {
                const tables = Array.from(document.querySelectorAll('table'));
                const results = [];
                for (const tbl of tables) {
                    const style = window.getComputedStyle(tbl);
                    if (style.display === 'none' || style.visibility === 'hidden') continue;
                    const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th'))
                        .map(el => (el.innerText || '').trim());
                    const bodyRows = Array.from(tbl.querySelectorAll('tbody tr')).map(tr =>
                        Array.from(tr.querySelectorAll('td, th')).map(td => (td.innerText || '').trim())
                    ).filter(r => r.some(cell => cell.length > 0));
                    if (bodyRows.length > 0) {
                        results.push({ headers, rows: bodyRows });
                    }
                }
                return results;
            }"""
        )
    except Exception:
        tables_data = []

    matched_row_found = False
    for tbl in tables_data:
        headers: list[str] = tbl.get("headers", [])
        rows: list[list[str]] = tbl.get("rows", [])
        for row in rows:
            row_joined = " | ".join(row)
            if any(nr.lower() in row_joined.lower() for nr in no_result_texts):
                continue
            # เลือกแถวที่มี CA ตรงกันก่อน หรือถ้ามีแถวเดียวใช้แถวนั้น
            if ca in row_joined or len(rows) == 1:
                matched_row_found = True
                raw_chunks.append(row_joined)
                for idx, val in enumerate(row):
                    header_label = headers[idx] if idx < len(headers) else f"col_{idx + 1}"
                    extracted_pairs[header_label] = val
                break
        if matched_row_found:
            break

    # 2) ถ้าไม่พบในตาราง ลองอ่านรูปแบบ label/value (dl/dt/dd หรือ form detail)
    if not matched_row_found:
        try:
            kv_pairs = page.evaluate(
                """() => {
                    const out = [];
                    document.querySelectorAll('dl').forEach(dl => {
                        const dts = dl.querySelectorAll('dt');
                        const dds = dl.querySelectorAll('dd');
                        for (let i = 0; i < Math.min(dts.length, dds.length); i++) {
                            out.push([(dts[i].innerText || '').trim(), (dds[i].innerText || '').trim()]);
                        }
                    });
                    return out;
                }"""
            )
            for k, v in kv_pairs:
                if k and v:
                    extracted_pairs[k] = v
                    raw_chunks.append(f"{k}: {v}")
        except Exception:
            pass

    # 3) Map คอลัมน์ลง SearchRecord
    field_attr_map = {
        "CA": "ca",
        "PEAMeter": "pea_meter",
        "SixDigit": "six_digit",
        "Installation": "installation",
        "CustomerName": "customer_name",
        "Address": "address",
        "Product": "product",
        "AmpSize": "amp_size",
        "Phase": "phase",
        "Wire": "wire",
        "Volt": "volt",
        "Status": "status",
        "Remark": "remark",
    }

    for raw_key, raw_val in extracted_pairs.items():
        if not raw_val:
            continue
        mapped = map_header_to_field(raw_key, aliases)
        if mapped and mapped in field_attr_map:
            attr = field_attr_map[mapped]
            if not getattr(rec, attr) or attr == "ca":
                setattr(rec, attr, raw_val)

    rec.raw_result = " ; ".join(raw_chunks)[:2000]

    # 4) ตัดสินสถานะ SUCCESS / NOT_FOUND
    if not extracted_pairs:
        if any(nr.lower() in body_text.lower() for nr in no_result_texts):
            rec.bot_state = "NOT_FOUND"
            rec.status = "ไม่พบข้อมูล"
            rec.remark = "ระบบแจ้งไม่พบข้อมูลสำหรับหมายเลข CA นี้"
        else:
            rec.bot_state = "NOT_FOUND"
            rec.status = "ไม่พบตารางผลลัพธ์"
            rec.remark = "ไม่พบแถวผลลัพธ์ที่ตรงกับ selectors_config.json (แนะนำตรวจสอบด้วย --inspect)"
    else:
        rec.bot_state = "SUCCESS"
        if not rec.status:
            rec.status = "พบข้อมูล"

    return rec


def search_single_ca(
    page: Page,
    ca: str,
    config: BotConfig,
    selectors_cfg: dict[str, Any],
    logger: logging.Logger,
) -> SearchRecord:
    """ค้นหา 1 หมายเลข CA พร้อมตรวจจับ Login/CAPTCHA, Timeout และอ่านผลลัพธ์."""
    # ตรวจสอบความปลอดภัยก่อนเริ่มค้นหาทุกครั้ง
    while is_captcha_present(page, selectors_cfg) or is_login_required(page, selectors_cfg):
        reason = "พบ CAPTCHA / การยืนยันตัวตน" if is_captcha_present(page, selectors_cfg) else "Session หมดอายุ / หน้าเว็บขอ Login ใหม่"
        pause_for_manual_intervention(reason, config, logger)

    search_input = find_first_visible_locator(
        page,
        selectors_cfg.get("search_input_selectors", []),
        timeout_ms=config.action_timeout_ms,
    )
    if search_input is None:
        raise RuntimeError(
            "ไม่พบช่องกรอกหมายเลข CA บนหน้าเว็บ (กรุณาตรวจสอบว่าเปิดหน้าเมนูค้นหาแล้ว หรือปรับ selectors_config.json)"
        )

    # กรอกหมายเลข CA
    search_input.click(timeout=config.action_timeout_ms)
    search_input.fill("", timeout=config.action_timeout_ms)
    search_input.fill(ca, timeout=config.action_timeout_ms)

    # กดปุ่มค้นหา (ถ้าไม่พบปุ่ม ใช้ Enter ในช่องค้นหาเป็น fallback)
    search_btn = find_first_visible_locator(
        page,
        selectors_cfg.get("search_button_selectors", []),
        timeout_ms=config.action_timeout_ms,
    )
    if search_btn is not None:
        search_btn.click(timeout=config.action_timeout_ms)
    else:
        logger.warning("ไม่พบปุ่มค้นหาตาม selector ที่ตั้งไว้ จะลองกด Enter ในช่องค้นหาแทน")
        search_input.press("Enter", timeout=config.action_timeout_ms)

    # รอผลลัพธ์จากเว็บไซต์ (มี Timeout ชัดเจน)
    try:
        page.wait_for_load_state("networkidle", timeout=min(8000, config.result_wait_timeout_ms))
    except PlaywrightTimeoutError:
        pass

    wait_for_loading_to_finish(page, selectors_cfg, timeout_ms=config.result_wait_timeout_ms)

    # รอจนกว่าจะมีผลลัพธ์หรือข้อความไม่พบข้อมูลอย่างใดอย่างหนึ่งปรากฏ
    deadline = time.monotonic() + (config.result_wait_timeout_ms / 1000.0)
    result_selectors = selectors_cfg.get("result_container_selectors", [])
    no_result_texts = selectors_cfg.get("no_result_texts", [])
    while time.monotonic() < deadline:
        if is_captcha_present(page, selectors_cfg) or is_login_required(page, selectors_cfg):
            reason = "พบ CAPTCHA ระหว่างค้นหา" if is_captcha_present(page, selectors_cfg) else "Session หมดอายุระหว่างค้นหา"
            pause_for_manual_intervention(reason, config, logger)
            return search_single_ca(page, ca, config, selectors_cfg, logger)

        for sel in result_selectors:
            try:
                if page.locator(sel).first.is_visible(timeout=200):
                    return extract_result_from_page(page, ca, selectors_cfg)
            except Exception:
                continue

        try:
            body_txt = page.locator("body").inner_text(timeout=500)
            if any(nr.lower() in body_txt.lower() for nr in no_result_texts):
                return extract_result_from_page(page, ca, selectors_cfg)
        except Exception:
            pass
        time.sleep(0.35)

    # หมดเวลารอ -> พยายามอ่านเท่าที่มีและระบุหมายเหตุ
    rec = extract_result_from_page(page, ca, selectors_cfg)
    if rec.bot_state != "SUCCESS":
        rec.bot_state = "ERROR"
        rec.status = "Timeout"
        rec.remark = f"หมดเวลารอผลลัพธ์เกิน {config.result_wait_timeout_ms} ms"
    return rec


def run_selector_inspector(page: Page) -> None:
    """โหมดช่วยตรวจดู Element จริงบนหน้าค้นหาของ MRM เพื่อนำไปใส่ใน selectors_config.json."""
    print("\n🔍 กำลังสแกนช่องกรอกข้อมูล ปุ่ม และตารางที่มองเห็นบนหน้าปัจจุบัน...\n")
    info = page.evaluate(
        """() => {
            const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
                .filter(el => el.offsetParent !== null)
                .map(el => ({
                    tag: el.tagName.toLowerCase(),
                    type: el.getAttribute('type') || '',
                    id: el.id || '',
                    name: el.getAttribute('name') || '',
                    placeholder: el.getAttribute('placeholder') || '',
                    ariaLabel: el.getAttribute('aria-label') || ''
                }));
            const buttons = Array.from(document.querySelectorAll('button, input[type="submit"], a.btn'))
                .filter(el => el.offsetParent !== null)
                .map(el => ({
                    tag: el.tagName.toLowerCase(),
                    id: el.id || '',
                    text: (el.innerText || el.value || '').trim().slice(0, 60)
                }));
            const tables = Array.from(document.querySelectorAll('table'))
                .filter(el => el.offsetParent !== null)
                .map((tbl, i) => ({
                    index: i,
                    id: tbl.id || '',
                    className: tbl.className || '',
                    headers: Array.from(tbl.querySelectorAll('thead th, tr:first-child th'))
                        .map(th => (th.innerText || '').trim())
                }));
            return { url: location.href, inputs, buttons, tables };
        }"""
    )
    print(json.dumps(info, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# Main Execution Flow (13 Steps)
# ---------------------------------------------------------------------------
def run_bot(inspect_only: bool = False) -> int:
    config = BotConfig.from_env()
    logger = setup_logger(config.log_dir)
    selectors_cfg = load_selectors_config(config.selectors_config_path)

    logger.info("เริ่มต้นโปรแกรม PEA MRM Bot (เขตเวลา Asia/Bangkok)")
    logger.info("URL เป้าหมาย: %s", config.mrm_url)
    logger.info("โฟลเดอร์ Session: %s", config.browser_session_dir.resolve())
    logger.info("หน่วงเวลาระหว่างรายการ: %.2f วินาที (ขั้นต่ำ >= 1.0 วินาที)", config.search_delay_seconds)

    ca_list: list[str] = []
    if not inspect_only:
        ca_list = read_ca_list_from_excel(
            config.input_excel,
            sheet_name=config.input_sheet_name,
            ca_column_name=config.ca_column_name,
        )
        if not ca_list:
            logger.error("ไม่พบหมายเลข CA ในไฟล์ Excel: %s", config.input_excel)
            return 1
        logger.info("อ่านหมายเลข CA จากไฟล์ %s จำนวน %d รายการ", config.input_excel, len(ca_list))

    config.browser_session_dir.mkdir(parents=True, exist_ok=True)
    summary = RunSummary(total=len(ca_list))
    records: list[SearchRecord] = []

    output_filename = f"mrm_results_{now_bangkok().strftime('%Y%m%d_%H%M%S')}.xlsx"
    output_path = config.output_dir / output_filename
    writer: IncrementalExcelWriter | None = None

    with sync_playwright() as p:
        # ข้อกำหนดเข้มงวด: Chromium + headless=False + Persistent Context (browser_session)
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

            # ขั้นตอนที่ 1: เปิดเว็บ https://mrm.pea.co.th ด้วย Browser ที่มองเห็นหน้าต่างได้
            logger.info("กำลังเปิดเว็บไซต์ %s ...", config.mrm_url)
            try:
                page.goto(config.mrm_url, wait_until="domcontentloaded", timeout=config.navigation_timeout_ms)
            except PlaywrightTimeoutError:
                logger.warning("หน้าเว็บโหลดเกินกำหนดเวลาเบื้องต้น กรุณาตรวจสอบในหน้าต่าง Chromium")

            # ขั้นตอนที่ 2–4: ให้ผู้ใช้ Login ด้วยตนเอง -> เปิดหน้าเมนูค้นหา -> กด Enter ยืนยัน
            print("\n" + "=" * 72)
            print("ขั้นตอนก่อนเริ่มทำงานอัตโนมัติ:")
            print(f"  1) ตรวจสอบหน้าต่าง Chromium ที่เปิดเว็บ {config.mrm_url}")
            print("  2) หากยังไม่ได้เข้าสู่ระบบ (หรือ Session หมดอายุ) กรุณา Login ด้วยตนเอง")
            print("  3) เปิดเข้าไปยังหน้า 'เมนูค้นหาหมายเลข CA' ของระบบ MRM ให้พร้อมใช้งาน")
            print("  4) กลับมาที่ Terminal นี้แล้วกด Enter เพื่อเริ่มทำงาน")
            print("=" * 72)
            input(">>> กด Enter เมื่อพร้อมเริ่มทำงาน: ")

            # หากผู้ใช้เปิดหน้าค้นหาในแท็บใหม่ ให้ยึดแท็บล่าสุดที่เปิดอยู่
            active_page = context.pages[-1] if context.pages else page

            if inspect_only:
                run_selector_inspector(active_page)
                input("\n>>> กด Enter เพื่อปิดหน้าต่างเบราว์เซอร์: ")
                return 0

            writer = IncrementalExcelWriter(output_path)
            summary.output_file = output_path

            # ขั้นตอนที่ 5–11: วนค้นหา อ่านผล และบันทึกลง Excel จนครบทุกหมายเลข CA
            for idx, ca in enumerate(ca_list, start=1):
                logger.info("[%d/%d] กำลังค้นหา CA: %s", idx, len(ca_list), ca)
                try:
                    rec = search_single_ca(active_page, ca, config, selectors_cfg, logger)
                except KeyboardInterrupt:
                    logger.warning("ผู้ใช้สั่งหยุดโปรแกรมระหว่างรายการที่ %d/%d", idx, len(ca_list))
                    break
                except Exception as exc:
                    logger.error("[%d/%d] CA %s เกิดข้อผิดพลาด: %s", idx, len(ca_list), ca, exc)
                    rec = SearchRecord(
                        timestamp=format_bangkok(),
                        ca=ca,
                        status="เกิดข้อผิดพลาด",
                        remark=str(exc),
                        bot_state="ERROR",
                    )

                records.append(rec)
                writer.append_record(rec)

                if rec.bot_state == "SUCCESS":
                    summary.success += 1
                elif rec.bot_state == "NOT_FOUND":
                    summary.not_found += 1
                else:
                    summary.error += 1

                logger.info(
                    "[%d/%d] ผลลัพธ์ CA %s => %s | PEA มิเตอร์: %s | ชื่อ: %s",
                    idx,
                    len(ca_list),
                    ca,
                    rec.bot_state,
                    rec.pea_meter or "-",
                    rec.customer_name or "-",
                )

                # ข้อกำหนดเข้มงวดข้อ 15: หน่วงเวลาระหว่างรายการอย่างน้อย 1 วินาที
                if idx < len(ca_list):
                    time.sleep(config.search_delay_seconds)

            # ซิงก์ผลลัพธ์เข้า Google Sheets (ถ้าเปิดใช้งาน)
            summary.gas_sync_status = sync_results_to_gas(config, records, logger)
            summary.finished_at = now_bangkok()
            writer.write_summary_sheet(summary)

            # ขั้นตอนที่ 12: สร้างสรุปผลการทำงาน
            summary_text = summary.to_thai_message()
            print("\n" + summary_text + "\n")
            logger.info("บันทึกไฟล์ผลลัพธ์เรียบร้อย: %s", output_path.resolve())

            # ขั้นตอนที่ 13: ส่งสรุปและไฟล์ผลลัพธ์เข้า Telegram ถ้าเปิดใช้งาน
            if config.telegram_enabled:
                send_telegram_message(
                    config.telegram_bot_token,
                    config.telegram_chat_id,
                    summary_text,
                    logger,
                )
                send_telegram_document(
                    config.telegram_bot_token,
                    config.telegram_chat_id,
                    output_path,
                    caption=f"ไฟล์ผลลัพธ์ MRM Bot ({format_bangkok()})",
                    logger=logger,
                )

        finally:
            if writer is not None:
                writer.close()
            # ปิด context อย่างถูกต้องเพื่อบันทึก Persistent Session ลง browser_session
            context.close()
            logger.info("ปิดเบราว์เซอร์และบันทึก Session เรียบร้อย")

    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="PEA MRM Browser Automation Bot (Python + Playwright)"
    )
    parser.add_argument(
        "--inspect",
        action="store_true",
        help="เปิดหน้าเว็บเพื่อให้ Login แล้วพิมพ์รายการ Selector ของช่องกรอก/ปุ่ม/ตารางบนหน้าปัจจุบัน",
    )
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    sys.exit(run_bot(inspect_only=args.inspect))
