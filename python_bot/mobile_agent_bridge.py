#!/usr/bin/env python3
"""
Mobile Agent Bridge Daemon (Office PC)
สะพานเชื่อมระหว่างเว็บเบราว์เซอร์บนโทรศัพท์มือถือ (Mobile Web Agent) กับคอมพิวเตอร์สำนักงาน

การทำงาน:
  1. ตรวจสอบคิวคำสั่งงานจาก Google Sheets (แท็บ AgentCommands ผ่าน GAS pollAgentCommands) ทุก 10 วินาที
  2. เมื่อผู้ใช้กดสั่งงานจากมือถือ เช่น:
     - PULL_UCUBE_REPORTS -> เปิด UCUBE Agent ดึง MONTHLY_7D และ ABNORMAL_OVER_1M แล้วซิงก์ Google Sheets
     - PULL_MRM_IM01    -> เปิด MRM IM01 Agent (headless=False, ผู้ใช้ Login เอง) ดึง 05/06/07/09 (1-3 เดือน) + วิเคราะห์ AI + ซิงก์กลับมือถือ
     - RUN_SCS_PREPARE  -> ดึงคิวจาก GAS แล้วเปิด scs_bot.py เตรียมปิดใบสั่งงาน (บังคับหยุดรอผู้ใช้กดยืนยันปิดงานจริงทุกใบ!)
     - SYNC_APPSHEET    -> สั่งซิงก์ผลตรวจหน้างานจาก AppSheet เข้าชีตหลัก
  3. อัปเดตสถานะงานกลับไปยังเว็บเบราว์เซอร์บนมือถือแบบเรียลไทม์
"""

from __future__ import annotations

import argparse
import logging
import os
import socket
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent


def post_gas(webhook_url: str, token: str, payload: dict[str, Any]) -> dict[str, Any]:
    body = {"token": token, **payload}
    resp = requests.post(webhook_url, json=body, timeout=30)
    resp.raise_for_status()
    return resp.json()


def handle_command(
    cmd: dict[str, Any],
    webhook_url: str,
    token: str,
    worker_id: str,
    logger: logging.Logger,
) -> None:
    cmd_id = str(cmd.get("commandId", ""))
    cmd_type = str(cmd.get("commandType", "")).upper()
    payload = cmd.get("payload") or {}

    logger.info("รับคำสั่งจากมือถือ: %s [%s] payload=%s", cmd_id, cmd_type, payload)
    post_gas(webhook_url, token, {
        "action": "updateAgentCommandStatus",
        "commandId": cmd_id,
        "status": "RUNNING",
        "workerId": worker_id,
        "resultMessage": f"เครื่องสำนักงาน ({worker_id}) กำลังเริ่มทำงาน {cmd_type}",
    })

    try:
        if cmd_type == "PULL_MRM_IM01":
            codes = ",".join(payload.get("codes") or ["05", "06", "07", "09"])
            months = ",".join(str(m) for m in (payload.get("months") or [1, 2, 3]))
            args = [sys.executable, str(BASE_DIR / "mrm_im01_agent.py"), "--mode", "scrape", "--codes", codes, "--months", months]
            if payload.get("feeder"):
                args.extend(["--feeder", str(payload["feeder"])])
            subprocess.run(args, check=True)
            msg = f"ดึงข้อมูล MRM IM01 (รหัส {codes}, เดือน {months}) วิเคราะห์ด้วย AI และซิงก์เข้าชีตแล้ว"

        elif cmd_type == "PULL_UCUBE_REPORTS":
            args = [
                sys.executable,
                str(BASE_DIR / "ucube_bot.py"),
                "--mode",
                "scrape",
                "--report-group",
                "BOTH",
            ]
            if payload.get("feeder"):
                args.extend(["--feeder", str(payload["feeder"])])
            subprocess.run(args, check=True)
            msg = "ดึงรายงาน U-CUBE MONTHLY_7D และ ABNORMAL_OVER_1M พร้อมกำหนด SLA 7 วันแล้ว"

        elif cmd_type == "RUN_SCS_PREPARE":
            # กติกาเหล็ก: เรียก scs_bot.py ซึ่งบังคับหยุดรอผู้ใช้ตรวจและกดยืนยันปิดงานจริงทุกใบ
            args = [sys.executable, str(BASE_DIR / "run_monthly_pipeline.py"), "--pull-scs-queue"]
            feeder = str(payload.get("feeder") or "")
            if feeder:
                args.extend(["--feeder", feeder])
            subprocess.run(args, check=True)
            close_args = [
                sys.executable,
                str(BASE_DIR / "scs_bot.py"),
                "--mode",
                "prepare-close",
                "--input",
                str(BASE_DIR / "data" / "scs_close_queue.xlsx"),
            ]
            if feeder:
                close_args.extend(["--feeder", feeder])
            subprocess.run(close_args, check=True)
            msg = "เตรียมคิวปิดใบสั่งงาน SCS เสร็จสิ้น (ผ่านการยืนยันจากผู้ใช้ด้วยตนเอง)"

        elif cmd_type == "SYNC_APPSHEET":
            res = post_gas(webhook_url, token, {"action": "syncAppSheetResults"})
            msg = f"ซิงก์ผลตรวจจาก AppSheet สำเร็จ {res.get('synced', 0)} รายการ"

        else:
            raise ValueError(f"ไม่รองรับคำสั่งประเภท: {cmd_type}")

        post_gas(webhook_url, token, {
            "action": "updateAgentCommandStatus",
            "commandId": cmd_id,
            "status": "DONE",
            "workerId": worker_id,
            "resultMessage": msg,
        })
        logger.info("คำสั่ง %s เสร็จสมบูรณ์: %s", cmd_id, msg)

    except Exception as exc:
        logger.exception("คำสั่ง %s ล้มเหลว", cmd_id)
        post_gas(webhook_url, token, {
            "action": "updateAgentCommandStatus",
            "commandId": cmd_id,
            "status": "ERROR",
            "workerId": worker_id,
            "resultMessage": f"ผิดพลาด: {exc}",
        })


def main() -> None:
    load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    logger = logging.getLogger("mobile_agent_bridge")

    parser = argparse.ArgumentParser(description="Office PC Agent Bridge สำหรับ Mobile Web Browser Agent")
    parser.add_argument("--interval", type=int, default=10, help="ความถี่ในการตรวจคิวคำสั่งจากมือถือ (วินาที)")
    parser.add_argument("--once", action="store_true", help="ตรวจคิวคำสั่ง 1 รอบแล้วจบ")
    args = parser.parse_args()

    webhook_url = os.getenv("GAS_WEBHOOK_URL", "").strip()
    token = os.getenv("GAS_SYNC_TOKEN", "").strip()
    worker_id = os.getenv("OFFICE_WORKER_ID", socket.gethostname()).strip()

    if not webhook_url or not token:
        raise SystemExit("กรุณาตั้งค่า GAS_WEBHOOK_URL และ GAS_SYNC_TOKEN ในไฟล์ python_bot/.env ก่อนเริ่มทำงาน")

    logger.info("Office PC Mobile Agent Bridge เริ่มทำงานแล้ว (worker=%s, interval=%ss)", worker_id, args.interval)

    while True:
        try:
            res = post_gas(webhook_url, token, {"action": "pollAgentCommands", "workerId": worker_id})
            commands = res.get("commands") or []
            for cmd in commands:
                handle_command(cmd, webhook_url, token, worker_id, logger)
        except Exception as exc:
            logger.warning("ตรวจคิวคำสั่งไม่สำเร็จชั่วคราว: %s", exc)

        if args.once:
            break
        time.sleep(max(5, args.interval))


if __name__ == "__main__":
    main()
