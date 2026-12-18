#!/usr/bin/env python3
"""Office-side SCS queue helper. PEA login and final confirmation remain manual."""

from __future__ import annotations

import argparse
import json
import os
import time
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

BASE_DIR = Path(__file__).resolve().parent
SCS_URL = "https://scs.pea.co.th"


def call_gas(url: str, token: str, action: str, **payload: Any) -> dict[str, Any]:
    response = requests.post(
        url,
        json={"action": action, "token": token, **payload},
        timeout=45,
    )
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict):
        raise RuntimeError("GAS returned a non-object response")
    if result.get("ok") is False:
        raise RuntimeError(result.get("error", "GAS request failed"))
    return result


def process_command(url: str, token: str, command: dict[str, Any], session_dir: Path) -> None:
    command_type = str(command.get("command", "")).upper()
    record = command.get("payload") or {}
    row_number = int(command["rowNumber"])
    print("\nคำสั่ง {}: PEA {} / CA {}".format(
        command_type, record.get("peaMeter", "-"), record.get("ca", "-")
    ))
    print(json.dumps(record, ensure_ascii=False, indent=2))

    with sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            user_data_dir=str(session_dir),
            headless=False,
            viewport={"width": 1440, "height": 900},
        )
        try:
            page = context.pages[0] if context.pages else context.new_page()
            page.goto(SCS_URL, wait_until="domcontentloaded", timeout=60_000)
            print("\nหน้าต่าง SCS เปิดแล้ว กรุณาล็อกอินด้วยตนเอง (ห้ามป้อนรหัสผ่านในสคริปต์)")
            print("ตรวจสอบข้อมูลและดำเนินการใน SCS ด้วยตนเอง ห้ามข้าม CAPTCHA")
            if command_type == "SCS_AUTO_CLOSE":
                print("กรอกค่าตามรายละเอียดคิว แล้วปิดงานเมื่อผู้ปฏิบัติงานตรวจทานแล้วเท่านั้น")
            elif command_type == "SCS_OPEN_NEW":
                print("ค้นหา PEA มิเตอร์และเปิดใบงานใหม่ด้วยตนเอง")
            else:
                raise RuntimeError("Unsupported BotQueue command: " + command_type)

            confirmation = input("เมื่อทำรายการใน SCS เสร็จและตรวจสอบแล้ว พิมพ์ DONE เพื่อบันทึกผล (หรือกด Enter เพื่อยกเลิก): ").strip()
            if confirmation != "DONE":
                call_gas(
                    url, token, "updateBotQueueStatus",
                    rowNumber=row_number, command=command_type, status="ERROR",
                    record=record,
                )
                print("ยกเลิกโดยผู้ปฏิบัติงาน; ไม่มีการเขียนแท็กปิดงาน")
                return

            call_gas(
                url, token, "updateBotQueueStatus",
                rowNumber=row_number, command=command_type, status="DONE",
                record=record,
            )
            print("บันทึกผลยืนยันแล้ว และอัปเดตสถานะใน Google Sheets")
        except Exception as error:
            call_gas(
                url, token, "updateBotQueueStatus",
                rowNumber=row_number, command=command_type, status="ERROR",
                record=record,
            )
            raise RuntimeError("จัดการคิว {} ไม่สำเร็จ: {}".format(command_type, error)) from error
        finally:
            context.close()


def main() -> int:
    load_dotenv(BASE_DIR / ".env")
    parser = argparse.ArgumentParser(description="PEA Meter Data 70 Office SCS Bot")
    parser.add_argument("--once", action="store_true", help="ตรวจคิวหนึ่งครั้ง")
    parser.add_argument("--interval", type=int, default=10, help="ช่วงตรวจคิว (วินาที)")
    args = parser.parse_args()

    gas_url = os.getenv("GAS_WEB_APP_URL", os.getenv("GAS_WEBHOOK_URL", "")).strip()
    token = os.getenv("SYNC_API_TOKEN", os.getenv("GAS_SYNC_TOKEN", "")).strip()
    session_dir = Path(os.getenv("BROWSER_SESSION_DIR", str(BASE_DIR / "browser_session")))
    if not gas_url or not token:
        print("กรุณาตั้งค่า GAS_WEB_APP_URL และ SYNC_API_TOKEN ใน python_bot/.env")
        return 2
    session_dir.mkdir(parents=True, exist_ok=True)

    while True:
        try:
            item = call_gas(gas_url, token, "pollBotQueue")
            command = item.get("command")
            if command:
                process_command(gas_url, token, item, session_dir)
            elif args.once:
                print("ไม่มีรายการใน BotQueue")
                return 0
        except KeyboardInterrupt:
            return 0
        except Exception as error:
            print("ตรวจ/ประมวลผลคิวไม่สำเร็จ: {}".format(error))
            if args.once:
                return 1
        if args.once:
            return 0
        time.sleep(max(5, args.interval))


if __name__ == "__main__":
    raise SystemExit(main())
