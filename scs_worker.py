"""
PEA Meter Data 70 — Office PC SCS 2-Step Worker (PowerShell Ready, v8.6.1)
วนรับคิวคำสั่ง SCS_2STEP_OPEN_AND_RECORD จากชีต AgentCommands ผ่าน GAS Web App URL
เปิด Chrome ไปที่ https://scs.pea.co.th ให้ผู้ใช้ล็อกอิน Keycloak ด้วยตนเอง (ไม่เก็บรหัสผ่าน)
และมี Human-in-the-Loop ให้ผู้ปฏิบัติงานยืนยันก่อนกดบันทึกปิดงานจริงใน SCS ทุกครั้ง

วิธีรันใน PowerShell บนคอมพิวเตอร์สำนักงาน:
  $env:GAS_WEB_APP_URL="https://script.google.com/macros/s/AKfycbxVzhxfu_xHkrJTutPzKwvKDUflm_qQ9iCdfibX_MseEF0spp6fClg3aPXFgYrAyC5b/exec"
  $env:SYNC_API_TOKEN=(Read-Host "Paste SYNC_API_TOKEN").Trim()
  python scs_worker.py
"""

import json
import os
import sys
import time
import requests
from playwright.sync_api import sync_playwright

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

GAS_URL = os.environ.get("GAS_WEB_APP_URL", "").strip()
SYNC_TOKEN = os.environ.get("SYNC_API_TOKEN", "").strip()
WORKER_ID = os.environ.get("COMPUTERNAME", "OfficePC-SCS-Worker")
SCS_URL = "https://scs.pea.co.th"


def post_gas(payload: dict) -> dict:
    payload["token"] = SYNC_TOKEN
    resp = requests.post(
        GAS_URL,
        data=json.dumps(payload),
        headers={"Content-Type": "text/plain;charset=utf-8"},
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()


def print_job_brief(cmd_id: str, p: dict):
    ca_list = p.get("caList") or []
    print("\n" + "=" * 68)
    print(f"[SCS 2-STEP JOB] {cmd_id} | Batch: {p.get('batchNo', '-')}")
    print("=" * 68)
    print("  [ขั้นที่ 1: เปิดใบสั่งงานตรวจสอบมิเตอร์ใน SCS]")
    print(f"    - ประเภทมิเตอร์ (Meter Code): {p.get('meterCode', '-')}")
    print(f"    - ประเภทการตรวจสอบ (Inspect Type): {p.get('inspectType', '-')}")
    print(f"    - สายจดหน่วย (MRU): {p.get('mru', '-') or '-'}")
    print(f"    - รายการ CA/PEA ({len(ca_list)} รายการ): {', '.join(map(str, ca_list[:10]))}")
    print("  [ขั้นที่ 2: บันทึกผลการตรวจสอบใน SCS / ESISx]")
    print(f"    - เลขหน่วย (kWh): {p.get('resReading', '-') or '-'}")
    print(f"    - ซีล: {p.get('resSeal', '-') or '-'} | ปรับปรุงบิล: {p.get('resBill', '-') or '-'}")
    print(f"    - รหัสผลตรวจ: ZWD={p.get('resZwd', '-')} | ZWC={p.get('resZwc', '-')} | ZW5={p.get('resZw5', '-')}")
    print(f"    - ไม้แป้น: {p.get('boardStatus', '-') or '-'} (ชนิด {p.get('boardType', '-') or '-'})")
    if p.get("photo1Url") or p.get("photo2Url"):
        print(f"    - รูปแนบ Drive: 1) {p.get('photo1Url') or '-'} | 2) {p.get('photo2Url') or '-'}")
    print("=" * 68)


def copy_to_clipboard_windows(text: str):
    """คัดลอกรายการ CA/PEA ลงคลิปบอร์ด Windows เพื่อให้วางในหน้าเปิดงาน SCS ได้ทันที"""
    try:
        import subprocess
        proc = subprocess.run(["clip"], input=text.encode("utf-16"), check=False)
        return proc.returncode == 0
    except Exception:
        pass


def process_scs_2step(page, cmd_id: str, payload: dict) -> dict:
    """
    Human-in-the-Loop SCS 2-Step Assistant:
    1. แสดงรายละเอียดครบทั้ง 2 ขั้นตอน และคัดลอกรายการ CA/PEA ลงคลิปบอร์ดให้อัตโนมัติ
    2. ให้ผู้ปฏิบัติงานตรวจสอบ/กดบันทึกในหน้าต่าง Chrome (https://scs.pea.co.th)
    3. ยืนยันเลขใบสั่งงาน (Order No.) ใน PowerShell เพื่อส่งสถานะ DONE กลับลง AgentCommands
    """
    print_job_brief(cmd_id, payload)
    ca_list = payload.get("caList") or []
    if ca_list:
        copy_to_clipboard_windows("\n".join(map(str, ca_list)))
        print("[CLIPBOARD] คัดลอกรายการ CA/PEA ลงคลิปบอร์ดแล้ว — กด Ctrl+V ในหน้าสร้างใบงาน SCS ได้เลย")

    try:
        page.bring_to_front()
    except Exception:
        pass

    ans = input(
        "\n>>> ทำรายการใน SCS เสร็จแล้วหรือยัง? "
        "(พิมพ์เลขใบงาน Order No. หรือกด Enter เพื่อบันทึก DONE / พิมพ์ 'skip' เพื่อข้าม): "
    ).strip()

    if ans.lower() == "skip":
        raise RuntimeError("ผู้ปฏิบัติงานสั่งข้ามรายการนี้ (skipped)")

    return {
        "batchNo": payload.get("batchNo", ""),
        "orderNo": ans or "CONFIRMED_IN_SCS",
        "step1OpenOrder": "DONE",
        "step2RecordResult": "DONE",
        "zwd": payload.get("resZwd", ""),
        "zwc": payload.get("resZwc", ""),
        "zw5": payload.get("resZw5", ""),
        "boardStatus": payload.get("boardStatus", ""),
        "boardType": payload.get("boardType", ""),
        "completedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
    }


def main():
    if not GAS_URL or not SYNC_TOKEN:
        raise SystemExit(
            "กรุณาตั้งค่า $env:GAS_WEB_APP_URL และ $env:SYNC_API_TOKEN ใน PowerShell ก่อนรัน"
        )

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False, channel="chrome")
        context = browser.new_context()
        page = context.new_page()
        page.goto(SCS_URL, wait_until="domcontentloaded")

        input(
            "\n>>> กรุณาล็อกอิน SCS (https://scs.pea.co.th) ด้วย Keycloak "
            "จากนั้นกด Enter ในหน้าต่าง PowerShell เพื่อเริ่มรับคิว SCS_2STEP_OPEN_AND_RECORD... "
        )

        while True:
            try:
                res = post_gas(
                    {
                        "action": "POLL_QUEUED_COMMANDS",
                        "commandType": "SCS_2STEP_OPEN_AND_RECORD",
                    }
                )
                if not res.get("ok"):
                    print(f"[WARN] POLL_QUEUED_COMMANDS error: {res.get('error')}")
                    time.sleep(15)
                    continue

                commands = res.get("commands", [])
                if not commands:
                    print("[WAIT] ไม่มีคิว SCS_2STEP_OPEN_AND_RECORD — รอ 15 วินาที...")
                    time.sleep(15)
                    continue

                for cmd in commands:
                    row_idx = cmd["rowIndex"]
                    cmd_id = cmd.get("commandId", f"ROW-{row_idx}")
                    payload = cmd.get("payload") or {}
                    try:
                        result = process_scs_2step(page, cmd_id, payload)
                        post_gas(
                            {
                                "action": "COMPLETE_COMMAND",
                                "rowIndex": row_idx,
                                "workerId": WORKER_ID,
                                "status": "DONE",
                                "result": result,
                            }
                        )
                        print(f"[DONE] {cmd_id} -> row {row_idx} (Order: {result['orderNo']})")
                    except Exception as err:
                        post_gas(
                            {
                                "action": "COMPLETE_COMMAND",
                                "rowIndex": row_idx,
                                "workerId": WORKER_ID,
                                "status": "ERROR",
                                "result": str(err),
                            }
                        )
                        print(f"[ERROR] {cmd_id}: {err}")
            except KeyboardInterrupt:
                print("\nหยุดการทำงาน SCS Worker แล้ว")
                break
            except Exception as outer_err:
                print(f"[LOOP ERROR] {outer_err} — รอ 15 วินาที...")
                time.sleep(15)

        browser.close()


if __name__ == "__main__":
    main()
