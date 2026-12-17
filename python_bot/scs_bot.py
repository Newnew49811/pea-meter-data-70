#!/usr/bin/env python3
"""
PEA SCS Ticket Export & Assisted Close-Ticket Bot (Python + Playwright)
รองรับ 2 โหมดสำหรับ https://scs.pea.co.th:
  1) --mode export        : ค้นหาและดึงรายการใบสั่งงาน (Ticket / คำร้อง) ส่งออกเป็น Excel
  2) --mode prepare-close : ค้นหาใบสั่งงาน เปิดรายละเอียด และกรอกร่างสถานะ/หมายเหตุ
                            **บังคับหยุดรอผู้ใช้ตรวจหน้าจอและกดปิดงานจริงด้วยตนเองทุกใบ**

ข้อกำหนดความปลอดภัยเข้มงวด:
- ใช้ Playwright + Chromium แบบเห็นหน้าต่าง (headless=False) + Persistent Context (browser_session)
- ผู้ใช้ Login ด้วยตนเองเสมอ (ห้ามเก็บ/กรอก Username/Password และห้ามข้าม CAPTCHA)
- ห้ามกดปุ่มยืนยันปิดใบสั่งงานจริงอัตโนมัติเด็ดขาด
- มี Timeout ทุกขั้นตอน และ Delay >= 1 วินาทีระหว่างรายการ
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from dataclasses import dataclass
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

try:
    BANGKOK_TZ = ZoneInfo("Asia/Bangkok")
except ZoneInfoNotFoundError:
    BANGKOK_TZ = timezone(timedelta(hours=7))


def now_bangkok() -> datetime:
    return datetime.now(BANGKOK_TZ)


def format_bangkok(dt: datetime | None = None) -> str:
    return (dt or now_bangkok()).strftime("%Y-%m-%d %H:%M:%S")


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
class ScsConfig:
    scs_url: str
    browser_session_dir: Path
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
    def from_env(cls) -> "ScsConfig":
        load_dotenv()
        default_sel = Path(__file__).resolve().parent.parent / "resources" / "scs_selectors.json"
        env_sel = os.getenv("SCS_SELECTORS_CONFIG", "").strip()
        sel_path = Path(env_sel) if env_sel else (default_sel if default_sel.exists() else Path("scs_selectors.json"))
        return cls(
            scs_url=os.getenv("SCS_URL", "https://scs.pea.co.th").strip(),
            browser_session_dir=Path(os.getenv("BROWSER_SESSION_DIR", "browser_session")),
            output_dir=Path(os.getenv("OUTPUT_DIR", "output")),
            log_dir=Path(os.getenv("LOG_DIR", "logs")),
            selectors_config_path=sel_path,
            search_delay_seconds=max(1.0, float(os.getenv("SEARCH_DELAY_SECONDS", "1.5"))),
            navigation_timeout_ms=int(os.getenv("NAVIGATION_TIMEOUT_MS", "45000")),
            action_timeout_ms=int(os.getenv("ACTION_TIMEOUT_MS", "20000")),
            max_pages=int(os.getenv("SCS_MAX_PAGES", "100")),
            telegram_enabled=os.getenv("TELEGRAM_ENABLED", "false").strip().lower() == "true",
            telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=os.getenv("TELEGRAM_CHAT_ID", "").strip(),
            gas_sync_enabled=os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true",
            gas_webhook_url=os.getenv("GAS_WEBHOOK_URL", "").strip(),
            gas_sync_token=os.getenv("GAS_SYNC_TOKEN", "").strip(),
        )


@dataclass
class TicketRecord:
    timestamp: str
    ticket_id: str = ""
    ca: str = ""
    pea_meter: str = ""
    route_code: str = ""
    feeder: str = ""
    six_digit: str = ""
    customer_name: str = ""
    address: str = ""
    job_type: str = ""
    status: str = ""
    created_at: str = ""
    remark: str = ""
    raw_row: str = ""


@dataclass
class CloseQueueItem:
    ticket_id: str
    ca: str
    pea_meter: str
    close_status: str
    close_remark: str
    feeder: str = ""


class BangkokFormatter(logging.Formatter):
    def formatTime(self, record: logging.LogRecord, datefmt: str | None = None) -> str:
        return datetime.fromtimestamp(record.created, tz=BANGKOK_TZ).strftime(datefmt or "%Y-%m-%d %H:%M:%S")


def setup_logger(log_dir: Path) -> logging.Logger:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / f"scs_bot_{now_bangkok().strftime('%Y%m%d')}.log"
    logger = logging.getLogger("pea_scs_bot")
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


def create_close_queue_template(template_path: Path) -> None:
    template_path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "SCS_Close_Queue"
    headers = ["TicketID", "CA", "PEAMeter", "CloseStatus", "CloseRemark", "Feeder"]
    ws.append(headers)
    fill = PatternFill(start_color="74045F", end_color="74045F", fill_type="solid")
    font = Font(color="FFFFFF", bold=True)
    for col in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=col)
        c.fill = fill
        c.font = font
        c.alignment = Alignment(horizontal="center", vertical="center")
    ws.append(["SCS-2026-00001", "020012345678", "6000123456", "ดำเนินการแล้วเสร็จ", "ตรวจสอบและเปลี่ยนมิเตอร์เรียบร้อยตามใบขออนุมัติ", "ACHM00"])
    for col_idx in (1, 2, 3):
        ws.cell(row=2, column=col_idx).number_format = "@"
    ws.freeze_panes = "A2"
    wb.save(template_path)
    wb.close()
    print(f"สร้างไฟล์ต้นแบบเตรียมปิดใบสั่งงานเรียบร้อย: {template_path.resolve()}")


def read_close_queue(excel_path: Path) -> list[CloseQueueItem]:
    if not excel_path.exists():
        raise FileNotFoundError(
            f"ไม่พบไฟล์คิวปิดใบสั่งงาน: {excel_path}\n"
            "สร้างไฟล์ต้นแบบได้ด้วยคำสั่ง: python scripts/scs_bot.py --create-template"
        )
    wb = load_workbook(excel_path, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    wb.close()
    if len(rows) < 2:
        return []

    headers = [str(c).strip().lower() if c is not None else "" for c in rows[0]]
    col_idx = {h: i for i, h in enumerate(headers)}

    def cell(row: tuple[Any, ...], names: list[str]) -> str:
        for name in names:
            if name in col_idx and col_idx[name] < len(row):
                return normalize_code(row[col_idx[name]])
        return ""

    items: list[CloseQueueItem] = []
    for row in rows[1:]:
        ticket_id = cell(row, ["ticketid", "ticket", "เลขที่ใบสั่งงาน", "เลขที่คำร้อง"])
        ca = cell(row, ["ca", "หมายเลขผู้ใช้ไฟ"])
        if not ticket_id and not ca:
            continue
        items.append(
            CloseQueueItem(
                ticket_id=ticket_id,
                ca=ca,
                pea_meter=cell(row, ["peameter", "pea มิเตอร์", "รหัสมิเตอร์"]),
                close_status=cell(row, ["closestatus", "status", "สถานะ"]),
                close_remark=cell(row, ["closeremark", "remark", "หมายเหตุ", "รายละเอียด"]),
                feeder=parse_feeder_code(cell(row, ["feeder", "หัวสาย", "mru", "routecode", "สายจดหน่วย"])),
            )
        )
    return items


def filter_queue_by_feeder(queue: list[CloseQueueItem], feeder: str) -> list[CloseQueueItem]:
    code = parse_feeder_code(feeder)
    if not code:
        return queue
    return [item for item in queue if item.feeder == code]


def find_first_visible(page: Page, selectors: list[str], timeout_ms: int) -> Locator | None:
    per = max(700, min(2500, timeout_ms // max(1, len(selectors))))
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            loc.wait_for(state="visible", timeout=per)
            return loc
        except Exception:
            continue
    return None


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
    print("กรุณา Login หรือดำเนินการในหน้าต่าง Chromium ด้วยตนเอง แล้วเปิดกลับหน้าทำงาน SCS")
    print("=" * 72)
    if input(">>> กด Enter เพื่อทำต่อ หรือพิมพ์ q เพื่อหยุด: ").strip().lower() == "q":
        raise KeyboardInterrupt("ผู้ใช้สั่งหยุดการทำงาน")


def wait_loading_hidden(page: Page, selectors_cfg: dict[str, Any], timeout_ms: int) -> None:
    for sel in selectors_cfg.get("loading_selectors", []):
        try:
            loc = page.locator(sel).first
            if loc.is_visible(timeout=250):
                loc.wait_for(state="hidden", timeout=timeout_ms)
        except Exception:
            continue


def map_header(header_text: str, aliases: dict[str, list[str]]) -> str | None:
    cleaned = re.sub(r"\s+", " ", header_text or "").strip().lower()
    if not cleaned:
        return None
    for field_name, keywords in aliases.items():
        for kw in keywords:
            if kw.lower() in cleaned:
                return field_name
    return None


def extract_tickets_from_page(page: Page, selectors_cfg: dict[str, Any]) -> list[TicketRecord]:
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
    if not tables_data:
        return []
    primary = max(tables_data, key=lambda t: len(t.get("rows", [])))
    headers: list[str] = primary.get("headers", [])
    rows: list[list[str]] = primary.get("rows", [])

    attr_map = {
        "TicketID": "ticket_id",
        "CA": "ca",
        "PEAMeter": "pea_meter",
        "SixDigit": "six_digit",
        "MRU": "route_code",
        "RouteCode": "route_code",
        "Feeder": "feeder",
        "CustomerName": "customer_name",
        "Address": "address",
        "JobType": "job_type",
        "Status": "status",
        "CreatedAt": "created_at",
        "Remark": "remark",
    }

    records: list[TicketRecord] = []
    ts = format_bangkok()
    for row in rows:
        joined = " | ".join(row)
        if any(nr.lower() in joined.lower() for nr in no_result_texts):
            continue
        rec = TicketRecord(timestamp=ts, raw_row=joined[:2000])
        for idx, cell_val in enumerate(row):
            if not cell_val:
                continue
            header = headers[idx] if idx < len(headers) else ""
            mapped = map_header(header, aliases)
            if mapped and mapped in attr_map:
                attr = attr_map[mapped]
                if not getattr(rec, attr):
                    setattr(rec, attr, normalize_code(cell_val) if attr in ("ticket_id", "ca", "pea_meter", "six_digit") else cell_val)
        rec.feeder = parse_feeder_code(rec.feeder) or parse_feeder_code(rec.route_code)
        records.append(rec)
    return records


def save_export_excel(records: list[TicketRecord], output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "SCS_Tickets"
    headers = [
        "Timestamp", "TicketID", "CA", "PEAMeter", "SixDigit", "MRU", "Feeder",
        "CustomerName", "Address", "JobType", "Status", "CreatedAt", "Remark", "RawRow",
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
            rec.timestamp, rec.ticket_id, rec.ca, rec.pea_meter, rec.six_digit, rec.route_code, rec.feeder,
            rec.customer_name, rec.address, rec.job_type, rec.status,
            rec.created_at, rec.remark, rec.raw_row,
        ])
        r_idx = ws.max_row
        for col_idx in (2, 3, 4, 5):
            ws.cell(row=r_idx, column=col_idx).number_format = "@"
    ws.freeze_panes = "A2"
    wb.save(output_path)
    wb.close()


def sync_closed_to_gas(config: ScsConfig, closed_rows: list[dict[str, str]], logger: logging.Logger) -> str:
    if not config.gas_sync_enabled or not closed_rows:
        return "ไม่ได้เปิดใช้งาน" if not config.gas_sync_enabled else "ไม่มีรายการที่ยืนยันปิดงาน"
    if not config.gas_webhook_url or not config.gas_sync_token:
        return "ข้าม (ยังไม่ได้ตั้งค่า GAS URL/Token)"
    payload = {
        "action": "markScsClosed",
        "token": config.gas_sync_token,
        "source": "scs_bot_playwright",
        "timestamp": format_bangkok(),
        "records": closed_rows,
    }
    try:
        resp = requests.post(config.gas_webhook_url, json=payload, timeout=30)
        resp.raise_for_status()
        data = resp.json()
        if data.get("ok"):
            return f"สำเร็จ (บันทึกคอลัมน์ N {data.get('updated', 0)} แถว, อัปเดตงานค้าง {data.get('updatedPending', 0)} รายการ)"
        return f"ไม่สำเร็จ ({data.get('error', 'Unknown')})"
    except Exception as exc:
        logger.error("ซิงก์ GAS ไม่สำเร็จ: %s", exc)
        return f"ผิดพลาด ({exc})"


def fetch_scs_queue_from_gas(
        config: ScsConfig,
        feeder: str,
        limit: int,
        logger: logging.Logger,
) -> list[CloseQueueItem]:
        if not config.gas_webhook_url or not config.gas_sync_token:
            raise ValueError("ต้องตั้งค่า GAS_WEBHOOK_URL และ GAS_SYNC_TOKEN เพื่อดึงคิวจาก Sheets")
        payload = {
            "action": "fetchScsQueue",
            "token": config.gas_sync_token,
            "limit": limit,
            "feeder": feeder,
        }
        response = requests.post(config.gas_webhook_url, json=payload, timeout=35)
        response.raise_for_status()
        result = response.json()
        if not result.get("ok"):
            raise RuntimeError(result.get("error", "GAS fetchScsQueue failed"))
        items = [
            CloseQueueItem(
                ticket_id=normalize_code(item.get("ticketId")),
                ca=normalize_code(item.get("ca")),
                pea_meter=normalize_code(item.get("peaMeter")),
                close_status=normalize_code(item.get("closeStatus")),
                close_remark=normalize_code(item.get("closeRemark")),
                feeder=parse_feeder_code(item.get("feeder")),
            )
            for item in result.get("queue", [])
        ]
        logger.info("ดึงคิว SCS จาก GAS ได้ %d รายการ (หัวสาย %s)", len(items), feeder or "ทั้งหมด")
        return items


def write_close_queue(excel_path: Path, queue: list[CloseQueueItem]) -> None:
        excel_path.parent.mkdir(parents=True, exist_ok=True)
        wb = Workbook()
        ws = wb.active
        ws.title = "SCS_Close_Queue"
        ws.append(["TicketID", "CA", "PEAMeter", "CloseStatus", "CloseRemark", "Feeder"])
        for item in queue:
            ws.append([item.ticket_id, item.ca, item.pea_meter, item.close_status, item.close_remark, item.feeder])
            for column in (1, 2, 3, 6):
                ws.cell(row=ws.max_row, column=column).number_format = "@"
        ws.freeze_panes = "A2"
        wb.save(excel_path)
        wb.close()


def send_telegram(config: ScsConfig, text: str, file_path: Path | None, logger: logging.Logger) -> None:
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
                    data={"chat_id": config.telegram_chat_id, "caption": f"ไฟล์ผลลัพธ์ SCS ({format_bangkok()})"},
                    files={"document": (file_path.name, fh)},
                    timeout=45,
                ).raise_for_status()
        logger.info("ส่งสรุปและไฟล์ SCS เข้า Telegram สำเร็จ")
    except Exception as exc:
        logger.error("ส่ง Telegram ไม่สำเร็จ: %s", exc)


def run_inspector(page: Page) -> None:
    info = page.evaluate(
        """() => ({
            url: location.href,
            inputs: Array.from(document.querySelectorAll('input, textarea, select'))
                .filter(el => el.offsetParent !== null)
                .map(el => ({
                    tag: el.tagName.toLowerCase(),
                    type: el.getAttribute('type') || '',
                    id: el.id || '',
                    name: el.getAttribute('name') || '',
                    placeholder: el.getAttribute('placeholder') || ''
                })),
            buttons: Array.from(document.querySelectorAll('button, input[type="submit"], a.btn'))
                .filter(el => el.offsetParent !== null)
                .map(el => ({ tag: el.tagName.toLowerCase(), id: el.id || '', text: (el.innerText || el.value || '').trim().slice(0, 60) })),
            tables: Array.from(document.querySelectorAll('table'))
                .filter(t => t.offsetParent !== null)
                .map((t, idx) => ({
                    index: idx,
                    id: t.id || '',
                    headers: Array.from(t.querySelectorAll('thead th, tr:first-child th')).map(th => (th.innerText || '').trim())
                }))
        })"""
    )
    print(json.dumps(info, ensure_ascii=False, indent=2))


def run_prepare_close_mode(
    page: Page,
    queue: list[CloseQueueItem],
    config: ScsConfig,
    selectors_cfg: dict[str, Any],
    logger: logging.Logger,
) -> tuple[Path, int, int, list[dict[str, str]]]:
    output_path = config.output_dir / f"scs_close_log_{now_bangkok().strftime('%Y%m%d_%H%M%S')}.xlsx"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "SCS_Close_Log"
    ws.append(["Timestamp", "TicketID", "CA", "PEAMeter", "DraftStatus", "DraftRemark", "UserAction", "Feeder"])
    ws.freeze_panes = "A2"
    wb.save(output_path)

    confirmed = 0
    skipped = 0
    gas_rows: list[dict[str, str]] = []

    try:
        for idx, item in enumerate(queue, start=1):
            guard = is_login_or_captcha(page, selectors_cfg)
            while guard:
                pause_for_user(guard, logger)
                guard = is_login_or_captcha(page, selectors_cfg)

            query_key = item.ticket_id or item.ca
            logger.info("[%d/%d] เตรียมใบสั่งงาน: %s (CA: %s)", idx, len(queue), item.ticket_id or "-", item.ca or "-")

            search_input = find_first_visible(page, selectors_cfg.get("search_input_selectors", []), config.action_timeout_ms)
            if search_input:
                search_input.click(timeout=config.action_timeout_ms)
                search_input.fill("", timeout=config.action_timeout_ms)
                search_input.fill(query_key, timeout=config.action_timeout_ms)
                search_btn = find_first_visible(page, selectors_cfg.get("search_button_selectors", []), config.action_timeout_ms)
                if search_btn:
                    search_btn.click(timeout=config.action_timeout_ms)
                else:
                    search_input.press("Enter", timeout=config.action_timeout_ms)
                wait_loading_hidden(page, selectors_cfg, config.action_timeout_ms)
                time.sleep(config.search_delay_seconds)

                open_btn = find_first_visible(page, selectors_cfg.get("open_ticket_action_selectors", []), config.action_timeout_ms)
                if open_btn:
                    open_btn.click(timeout=config.action_timeout_ms)
                    wait_loading_hidden(page, selectors_cfg, config.action_timeout_ms)

            # กรอกร่างสถานะและหมายเหตุ (ไม่กดปุ่มปิดงานจริงเด็ดขาด!)
            if item.close_status:
                status_sel = find_first_visible(page, selectors_cfg.get("status_select_selectors", []), 4000)
                if status_sel:
                    try:
                        status_sel.select_option(label=item.close_status, timeout=3000)
                    except Exception:
                        logger.info("ไม่สามารถเลือก dropdown สถานะ '%s' อัตโนมัติได้ กรุณาเลือกด้วยตนเอง", item.close_status)

            if item.close_remark:
                remark_box = find_first_visible(page, selectors_cfg.get("remark_input_selectors", []), 4000)
                if remark_box:
                    try:
                        remark_box.fill(item.close_remark, timeout=3000)
                    except Exception:
                        pass

            print("\n" + "=" * 72)
            print(f"🛑 หยุดรอการยืนยันปิดใบสั่งงานจริง [{idx}/{len(queue)}]")
            print(f"   TicketID : {item.ticket_id or '-'}")
            print(f"   CA       : {item.ca or '-'}")
            print(f"   สถานะร่าง : {item.close_status or '-'}")
            print(f"   หมายเหตุ  : {item.close_remark or '-'}")
            print("👉 กรุณาตรวจสอบข้อมูลในหน้าต่าง Chromium และกดปุ่ม 'ยืนยัน / ปิดใบสั่งงาน' ด้วยตนเอง")
            print("=" * 72)
            ans = input(">>> เมื่อกดปิดงานเสร็จพิมพ์ done (หรือ Enter) | ข้ามพิมพ์ skip | หยุดพิมพ์ q: ").strip().lower()

            ts = format_bangkok()
            if ans == "q":
                ws.append([ts, item.ticket_id, item.ca, item.pea_meter, item.close_status, item.close_remark, "STOPPED_BY_USER", item.feeder])
                wb.save(output_path)
                break
            elif ans == "skip":
                skipped += 1
                action_label = "SKIPPED"
            else:
                confirmed += 1
                action_label = "CONFIRMED_CLOSED_BY_USER"
                gas_rows.append({
                    "timestamp": ts,
                    "ticketId": item.ticket_id,
                    "ca": item.ca,
                    "peaMeter": item.pea_meter,
                    "feeder": item.feeder,
                    "sixDigit": "",
                    "installation": "",
                    "customerName": "",
                    "status": item.close_status or "ปิดงานแล้ว (SCS)",
                    "remark": f"Ticket {item.ticket_id}: {item.close_remark}".strip(),
                })

            ws.append([ts, item.ticket_id, item.ca, item.pea_meter, item.close_status, item.close_remark, action_label, item.feeder])
            r_idx = ws.max_row
            for col_idx in (2, 3, 4):
                ws.cell(row=r_idx, column=col_idx).number_format = "@"
            wb.save(output_path)

            if idx < len(queue):
                time.sleep(config.search_delay_seconds)
    finally:
        wb.close()

    return output_path, confirmed, skipped, gas_rows


def main() -> int:
    parser = argparse.ArgumentParser(description="PEA SCS Ticket Export & Assisted Close Bot (Python + Playwright)")
    parser.add_argument("--mode", choices=["export", "prepare-close"], default="export")
    parser.add_argument("--input", type=Path, default=Path("data/scs_close_queue.xlsx"), help="ไฟล์คิวปิดใบสั่งงาน (โหมด prepare-close)")
    parser.add_argument("--create-template", action="store_true", help="สร้างไฟล์ต้นแบบ data/scs_close_queue.xlsx")
    parser.add_argument("--inspect", action="store_true", help="สแกน Selector บนหน้าเว็บ SCS ปัจจุบัน")
    parser.add_argument("--feeder", help="กรองคิวเฉพาะ ACHM00–ACHM09")
    parser.add_argument("--fetch-queue", action="store_true", help="ดึงคิวจาก Google Sheets ก่อนเริ่ม")
    parser.add_argument("--queue-limit", type=int, default=200, help="จำนวนสูงสุดของคิวที่ดึงจาก Google Sheets")
    parser.add_argument("--dry-run", action="store_true", help="ทดสอบดึง/อ่านคิวและแสดงสรุปรายการโดยไม่เปิดเบราว์เซอร์หรือเข้าเว็บ SCS")
    args = parser.parse_args()
    feeder = parse_feeder_code(args.feeder)
    if args.feeder and not feeder:
        parser.error("--feeder ต้องเป็นรหัส ACHM00 ถึง ACHM09")

    if args.create_template:
        create_close_queue_template(args.input)
        return 0

    config = ScsConfig.from_env()
    logger = setup_logger(config.log_dir)
    selectors_cfg = json.loads(config.selectors_config_path.read_text(encoding="utf-8"))
    started_at = now_bangkok()

    queue: list[CloseQueueItem] = []
    if args.mode == "prepare-close" and not args.inspect:
        if args.fetch_queue:
            queue = fetch_scs_queue_from_gas(config, feeder, args.queue_limit, logger)
            write_close_queue(args.input, queue)
        else:
            queue = read_close_queue(args.input)
            queue = filter_queue_by_feeder(queue, feeder)
        if not queue:
            logger.error("ไม่พบรายการในไฟล์คิวปิดใบสั่งงาน: %s", args.input)
            return 1
        logger.info("อ่านคิวเตรียมปิดใบสั่งงานจำนวน %d รายการ", len(queue))
        if args.dry_run:
            print(f"\n[DRY-RUN] พบคิวเตรียมปิดใบสั่งงาน {len(queue)} รายการ (ไฟล์คิว: {args.input})")
            for idx, item in enumerate(queue[:20], start=1):
                print(
                    f"  {idx}. TicketID={item.ticket_id or '-'} | CA={item.ca or '-'} | "
                    f"PEA={item.pea_meter or '-'} | Feeder={item.feeder or '-'} | "
                    f"สถานะ={item.close_status or '-'}"
                )
            if len(queue) > 20:
                print(f"  ... และอีก {len(queue) - 20} รายการ")
            return 0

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
                page.goto(config.scs_url, wait_until="domcontentloaded", timeout=config.navigation_timeout_ms)
            except PlaywrightTimeoutError:
                logger.warning("หน้าเว็บโหลดเกินเวลาเบื้องต้น กรุณาตรวจสอบในหน้าต่าง Chromium")

            print("\n" + "=" * 72)
            print(f"ขั้นตอนก่อนเริ่มงาน SCS (โหมด: {args.mode}):")
            print(f"  1) Login เข้า {config.scs_url} ด้วยตนเองในหน้าต่าง Chromium")
            print("  2) เปิดไปที่หน้าเมนูรายการ/ค้นหาใบสั่งงาน (Ticket)")
            print("  3) กลับมาที่ Terminal แล้วกด Enter เพื่อเริ่มทำงาน")
            print("=" * 72)
            input(">>> กด Enter เมื่อพร้อม: ")

            active_page = context.pages[-1] if context.pages else page
            if args.inspect:
                run_inspector(active_page)
                input("\n>>> กด Enter เพื่อปิดหน้าต่างเบราว์เซอร์: ")
                return 0

            if args.mode == "export":
                records: list[TicketRecord] = []
                seen_raw: set[str] = set()
                for page_num in range(1, config.max_pages + 1):
                    guard = is_login_or_captcha(active_page, selectors_cfg)
                    while guard:
                        pause_for_user(guard, logger)
                        guard = is_login_or_captcha(active_page, selectors_cfg)
                    wait_loading_hidden(active_page, selectors_cfg, config.action_timeout_ms)
                    page_rows = extract_tickets_from_page(active_page, selectors_cfg)
                    if feeder:
                        page_rows = [record for record in page_rows if record.feeder == feeder]
                    added = 0
                    for rec in page_rows:
                        if rec.raw_row and rec.raw_row not in seen_raw:
                            seen_raw.add(rec.raw_row)
                            records.append(rec)
                            added += 1
                    logger.info("SCS หน้า %d: อ่านได้ %d แถว (เพิ่มใหม่ %d แถว)", page_num, len(page_rows), added)

                    next_btn = find_first_visible(active_page, selectors_cfg.get("next_page_selectors", []), 1500)
                    if next_btn is None or added == 0:
                        break
                    next_btn.click(timeout=config.action_timeout_ms)
                    time.sleep(config.search_delay_seconds)

                output_path = config.output_dir / f"scs_tickets_{now_bangkok().strftime('%Y%m%d_%H%M%S')}.xlsx"
                save_export_excel(records, output_path)
                summary = "\n".join([
                    "📊 สรุปผลดึงรายการใบสั่งงาน SCS (กฟภ.)",
                    "--------------------------------",
                    f"🕒 เริ่มทำงาน: {format_bangkok(started_at)} (Asia/Bangkok)",
                    f"🏁 เสร็จสิ้น: {format_bangkok()} (Asia/Bangkok)",
                    f"📋 จำนวนใบสั่งงานที่ดึงได้: {len(records)} รายการ",
                    f"📁 ไฟล์ผลลัพธ์: {output_path.name}",
                ])
                print("\n" + summary + "\n")
                send_telegram(config, summary, output_path, logger)
            else:
                output_path, confirmed, skipped, gas_rows = run_prepare_close_mode(
                    active_page, queue, config, selectors_cfg, logger
                )
                gas_status = sync_closed_to_gas(config, gas_rows, logger)
                summary = "\n".join([
                    "📊 สรุปผลเตรียมปิดใบสั่งงาน SCS (กฟภ.)",
                    "--------------------------------",
                    f"🕒 เริ่มทำงาน: {format_bangkok(started_at)} (Asia/Bangkok)",
                    f"🏁 เสร็จสิ้น: {format_bangkok()} (Asia/Bangkok)",
                    f"📋 ทั้งหมดในคิว: {len(queue)} รายการ",
                    f"✅ ผู้ใช้ยืนยันปิดงานแล้ว: {confirmed} รายการ",
                    f"⏭️ ข้าม: {skipped} รายการ",
                    f"☁️ ซิงก์ Google Sheets: {gas_status}",
                    f"📁 ไฟล์บันทึกผล: {output_path.name}",
                ])
                print("\n" + summary + "\n")
                send_telegram(config, summary, output_path, logger)
        finally:
            context.close()

    return 0


if __name__ == "__main__":
    sys.exit(main())
