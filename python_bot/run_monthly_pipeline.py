#!/usr/bin/env python3
"""
PEA Year 70 Master Monthly Automation Orchestrator
ศูนย์ควบคุมรอบงานประจำเดือนครบวงจร (UCUBE -> MRM -> Google Sheets/PDF -> SCS Assisted Close -> Telegram)

รองรับการรันบนคอมพิวเตอร์สำนักงานผ่านเมนูโต้ตอบ หรือ CLI flags:
  python run_monthly_pipeline.py --health-check
  python run_monthly_pipeline.py --pull-scs-queue
  python run_monthly_pipeline.py --trigger-pdf-batch
  python run_monthly_pipeline.py --stage ucube | mrm | scs-export | scs-close | ucube-to-mrm
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests
from dotenv import load_dotenv
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

try:
    BANGKOK_TZ = ZoneInfo("Asia/Bangkok")
except ZoneInfoNotFoundError:
    BANGKOK_TZ = timezone(timedelta(hours=7))

BASE_DIR = Path(__file__).resolve().parent


def now_bangkok_str() -> str:
    return datetime.now(BANGKOK_TZ).strftime("%Y-%m-%d %H:%M:%S")


def run_python_script(script_name: str, extra_args: list[str] | None = None) -> int:
    script_path = BASE_DIR / script_name
    if not script_path.exists():
        print(f"❌ ไม่พบสคริปต์: {script_path}")
        return 1
    cmd = [sys.executable, str(script_path), *(extra_args or [])]
    print(f"\n▶️ กำลังรัน: {' '.join(cmd)}\n")
    result = subprocess.run(cmd, cwd=str(BASE_DIR))
    return result.returncode


def call_gas_webhook(action: str, extra_payload: dict[str, Any] | None = None) -> dict[str, Any]:
    load_dotenv(BASE_DIR / ".env")
    url = os.getenv("GAS_WEBHOOK_URL", "").strip()
    token = os.getenv("GAS_SYNC_TOKEN", "").strip()
    if not url or not token:
        return {"ok": False, "error": "ยังไม่ได้ตั้งค่า GAS_WEBHOOK_URL หรือ GAS_SYNC_TOKEN ในไฟล์ .env"}
    payload = {"action": action, "token": token, **(extra_payload or {})}
    try:
        resp = requests.post(url, json=payload, timeout=35)
        resp.raise_for_status()
        return resp.json()
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def pull_scs_queue_from_sheets(output_path: Path, feeder: str = "") -> int:
    print("☁️ กำลังดึงคิวใบสั่งงาน SCS จาก Google Sheets (ข้ามรายการที่มี [SCS: ในคอลัมน์ N อัตโนมัติ)...")
    res = call_gas_webhook("fetchScsQueue", {"limit": 200, "feeder": feeder})
    if not res.get("ok"):
        print(f"❌ ดึงคิวจาก Google Sheets ไม่สำเร็จ: {res.get('error')}")
        return 1

    queue = res.get("queue", [])
    output_path.parent.mkdir(parents=True, exist_ok=True)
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

    for item in queue:
        ws.append([
            str(item.get("ticketId", "") or ""),
            str(item.get("ca", "") or ""),
            str(item.get("peaMeter", "") or ""),
            str(item.get("closeStatus", "ดำเนินการแล้วเสร็จ") or "ดำเนินการแล้วเสร็จ"),
            str(item.get("closeRemark", "") or ""),
            str(item.get("feeder", "") or ""),
        ])
        r_idx = ws.max_row
        for col_idx in (1, 2, 3, 6):
            ws.cell(row=r_idx, column=col_idx).number_format = "@"

    ws.freeze_panes = "A2"
    wb.save(output_path)
    wb.close()
    print(f"✅ ดึงคิว SCS สำเร็จ {len(queue)} รายการ -> บันทึกไว้ที่ {output_path.resolve()}")
    return 0


def trigger_pdf_batch() -> int:
    print("📄 กำลังสั่งออกใบขออนุมัติ PDF แบบกลุ่มบน Google Apps Script (ข้ามแถวที่มี 'ออกใบขออนุมัติแล้ว' อัตโนมัติ)...")
    res = call_gas_webhook("batchGenerateApprovalPdfs", {"maxPerRun": 20})
    if not res.get("ok"):
        print(f"❌ สั่งออกใบขออนุมัติ PDF ไม่สำเร็จ: {res.get('error')}")
        return 1
    print(f"✅ ออกใบขออนุมัติ PDF สำเร็จ {res.get('processed', 0)} รายการ (ข้าม {res.get('skipped', 0)} รายการ)")
    return 0


def run_health_check() -> int:
    load_dotenv(BASE_DIR / ".env")
    print("\n" + "=" * 72)
    print(f"🩺 ตรวจสอบความพร้อมระบบอัตโนมัติ กฟภ. ปี 70 ({now_bangkok_str()} Asia/Bangkok)")
    print("=" * 72)

    checks_ok = True

    # 1. ไฟล์ .env และไฟล์สคริปต์/Selector
    required_files = [
        ".env",
        "mrm_bot.py",
        "ucube_bot.py",
        "scs_bot.py",
        "selectors_config.json",
        "ucube_selectors.json",
        "scs_selectors.json",
    ]
    for fname in required_files:
        exists = (BASE_DIR / fname).exists()
        icon = "✅" if exists else "❌"
        print(f"  {icon} ไฟล์ {fname}")
        if not exists and fname != ".env":
            checks_ok = False

    # 2. ตรวจสอบค่า Delay ขั้นต่ำ >= 1.0 วินาที
    raw_delay = float(os.getenv("SEARCH_DELAY_SECONDS", "1.5"))
    print(f"  {'✅' if raw_delay >= 1.0 else '⚠️'} SEARCH_DELAY_SECONDS = {raw_delay}s (ระบบบังคับขั้นต่ำ >= 1.0s)")

    # 3. ตรวจสอบโมดูล Python ที่จำเป็น
    for pkg in ("playwright", "openpyxl", "dotenv", "requests"):
        try:
            __import__(pkg)
            print(f"  ✅ Python package: {pkg}")
        except ImportError:
            print(f"  ❌ ขาด Python package: {pkg} (รัน pip install -r requirements.txt)")
            checks_ok = False

    # 4. ตรวจสอบโฟลเดอร์ Session
    session_dir = BASE_DIR / os.getenv("BROWSER_SESSION_DIR", "browser_session")
    print(f"  {'✅' if session_dir.exists() else 'ℹ️'} โฟลเดอร์ Persistent Session: {session_dir} ({'พบ Session เดิม' if session_dir.exists() else 'ยังไม่มี — จะสร้างอัตโนมัติเมื่อรันครั้งแรก'})")

    # 5. ตรวจสอบการเชื่อมต่อ GAS Webhook (ถ้าเปิดใช้งาน)
    if os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true":
        res = call_gas_webhook("healthCheck")
        if res.get("ok"):
            print(f"  ✅ เชื่อมต่อ Google Apps Script สำเร็จ: {res.get('spreadsheetName')} ({res.get('serverTime')})")
        else:
            print(f"  ❌ เชื่อมต่อ Google Apps Script ไม่สำเร็จ: {res.get('error')}")
            checks_ok = False
    else:
        print("  ℹ️ GAS_SYNC_ENABLED=false (ยังไม่เปิดซิงก์ Google Sheets อัตโนมัติ)")

    # 6. ตรวจสอบการตั้งค่า Telegram
    if os.getenv("TELEGRAM_ENABLED", "false").strip().lower() == "true":
        has_tg = bool(os.getenv("TELEGRAM_BOT_TOKEN", "").strip() and os.getenv("TELEGRAM_CHAT_ID", "").strip())
        print(f"  {'✅' if has_tg else '❌'} Telegram Bot Config ({'พร้อมใช้งาน' if has_tg else 'ยังไม่ได้กรอก Token/Chat ID'})")
    else:
        print("  ℹ️ TELEGRAM_ENABLED=false (ยังไม่เปิดแจ้งเตือน Telegram)")

    print("=" * 72 + "\n")
    return 0 if checks_ok else 1


def interactive_menu() -> int:
    while True:
        print("\n" + "=" * 72)
        print("⚡ ศูนย์ควบคุมระบบอัตโนมัติงานมิเตอร์ กฟภ. ปี 70 (UCUBE → MRM → SCS)")
        print(f"   เวลาปัจจุบัน: {now_bangkok_str()} (Asia/Bangkok)")
        print("=" * 72)
        print("  [1] ขั้นที่ 1 — UCUBE: ดึงรายการผิดปกติ & สร้าง data/input_ca.xlsx")
        print("  [2] ขั้นที่ 2 — MRM  : ค้นหาข้อมูลมิเตอร์ทีละ CA & ซิงก์ Google Sheets")
        print("  [3] รันต่อเนื่อง (UCUBE → MRM → ออกใบขออนุมัติ PDF แบบกันซ้ำ)")
        print("  [4] ขั้นที่ 3 — SCS  : ดึงรายการใบสั่งงาน (Export Excel)")
        print("  [5] ขั้นที่ 4 — SCS  : ดึงคิวจาก Sheets & เตรียมปิดใบสั่งงาน (หยุดรอยืนยันทุกใบ)")
        print("  [6] สแกน Selector (--inspect) สำหรับ UCUBE / MRM / SCS")
        print("  [7] ตรวจสุขภาพระบบ (Health Check)")
        print("  [8] เปิดสะพานเชื่อมคำสั่งจากมือถือ (Mobile Agent Bridge — รับคำสั่งเรียลไทม์)")
        print("  [0] ออกจากโปรแกรม")
        print("=" * 72)

        choice = input(">>> เลือกเมนู [0-8]: ").strip()
        if choice == "0":
            return 0
        elif choice == "1":
            run_python_script("ucube_bot.py", ["--mode", "scrape"])
        elif choice == "2":
            run_python_script("mrm_bot.py")
        elif choice == "3":
            rc = run_python_script("ucube_bot.py", ["--mode", "scrape"])
            if rc == 0:
                rc = run_python_script("mrm_bot.py")
            if rc == 0 and os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true":
                trigger_pdf_batch()
        elif choice == "4":
            run_python_script("scs_bot.py", ["--mode", "export"])
        elif choice == "5":
            queue_file = BASE_DIR / "data" / "scs_close_queue.xlsx"
            if os.getenv("GAS_SYNC_ENABLED", "false").strip().lower() == "true":
                pull_scs_queue_from_sheets(queue_file)
            run_python_script("scs_bot.py", ["--mode", "prepare-close", "--input", str(queue_file)])
        elif choice == "6":
            target = input(">>> เลือกระบบที่ต้องการสแกน Selector (ucube / mrm / scs): ").strip().lower()
            script_map = {"ucube": "ucube_bot.py", "mrm": "mrm_bot.py", "scs": "scs_bot.py"}
            if target in script_map:
                run_python_script(script_map[target], ["--inspect"])
            else:
                print("⚠️ กรุณาพิมพ์ ucube, mrm หรือ scs")
        elif choice == "7":
            run_health_check()
        elif choice == "8":
            run_python_script("mobile_agent_bridge.py")
        else:
            print("⚠️ กรุณาเลือกหมายเลข 0–8")


def main() -> int:
    parser = argparse.ArgumentParser(description="PEA Year 70 Master Monthly Automation Orchestrator")
    parser.add_argument("--health-check", action="store_true", help="ตรวจความพร้อมของระบบทั้งหมด")
    parser.add_argument("--pull-scs-queue", action="store_true", help="ดึงคิวเตรียมปิดงาน SCS จาก Google Sheets")
    parser.add_argument("--feeder", help="กรองเฉพาะหัวสาย ACHM00–ACHM99")
    parser.add_argument("--trigger-pdf-batch", action="store_true", help="สั่งออกใบขออนุมัติ PDF แบบกันซ้ำบน GAS")
    parser.add_argument(
        "--stage",
        choices=["ucube", "mrm", "scs-export", "scs-close", "ucube-to-mrm", "mobile-bridge"],
        help="สั่งรันเฉพาะขั้นตอนที่ระบุ",
    )
    args = parser.parse_args()

    load_dotenv(BASE_DIR / ".env")

    if args.health_check:
        return run_health_check()
    if args.pull_scs_queue:
        feeder = args.feeder.strip().upper() if args.feeder else ""
        if feeder and not re.fullmatch(r"ACHM[0-9]{2}", feeder):
            parser.error("--feeder ต้องเป็นรหัส ACHM00 ถึง ACHM99")
        return pull_scs_queue_from_sheets(BASE_DIR / "data" / "scs_close_queue.xlsx", feeder)
    if args.trigger_pdf_batch:
        return trigger_pdf_batch()
    if args.stage == "ucube":
        return run_python_script("ucube_bot.py", ["--mode", "scrape", *(["--feeder", args.feeder] if args.feeder else [])])
    if args.stage == "mrm":
        return run_python_script("mrm_bot.py")
    if args.stage == "scs-export":
        return run_python_script("scs_bot.py", ["--mode", "export"])
    if args.stage == "scs-close":
        return run_python_script("scs_bot.py", ["--mode", "prepare-close", "--input", str(BASE_DIR / "data" / "scs_close_queue.xlsx"), *(["--feeder", args.feeder] if args.feeder else [])])
    if args.stage == "ucube-to-mrm":
        rc = run_python_script("ucube_bot.py", ["--mode", "scrape"])
        return run_python_script("mrm_bot.py") if rc == 0 else rc
    if args.stage == "mobile-bridge":
        return run_python_script("mobile_agent_bridge.py")

    return interactive_menu()


if __name__ == "__main__":
    sys.exit(main())
