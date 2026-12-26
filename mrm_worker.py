"""
PEA Meter Data 70 — Office PC MRM Worker (PowerShell Ready, v8.6.2)
วนรับคิวคำสั่ง LOOKUP_MRM_5_1 จากชีต AgentCommands ผ่าน GAS Web App URL
เปิด Chrome ให้ผู้ใช้ล็อกอิน MRM (https://mrm.pea.co.th) ด้วยตนเอง (ไม่เก็บรหัสผ่าน)

ดึงข้อมูลครบทั้ง 4 หมวดสำหรับแสดงในแท็บ 2 (รอตรวจสอบ):
  1. ข้อมูลผู้ใช้ไฟ (CA, ชื่อ-นามสกุล, ที่อยู่, สายจดหน่วย MRU, พิกัด Lat/Lng)
  2. ข้อมูลมิเตอร์ (PEA, หมายเลข 6 หลัก, Installation, ขนาดมิเตอร์/เฟส, รหัสผิดปกติ)
  3. ข้อมูลสถิติการใช้ไฟย้อนหลัง (เดือน, เลขอ่าน, หน่วยที่ใช้, รหัสผิดปกติ)
  4. รูปถ่ายมิเตอร์ที่แนบในระบบ (URL + Base64 Data URI สำหรับเปิดดูบนมือถือได้ทันที)

วิธีรันใน PowerShell บนคอมพิวเตอร์สำนักงาน:
  $env:GAS_WEB_APP_URL="https://script.google.com/macros/s/AKfycbxVzhxfu_xHkrJTutPzKwvKDUflm_qQ9iCdfibX_MseEF0spp6fClg3aPXFgYrAyC5b/exec"
  $env:SYNC_API_TOKEN=(Read-Host "Paste SYNC_API_TOKEN").Trim()
  python mrm_worker.py
"""

import base64
import json
import os
import re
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
WORKER_ID = os.environ.get("COMPUTERNAME", "OfficePC-MRM-Worker")
MRM_LOGIN_URL = "https://mrm.pea.co.th/default.aspx"
MRM_5_1_URL = "https://mrm.pea.co.th/5_1"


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


def parse_lat_lng(text: str):
    m = re.search(
        r"Lat\s*[:=]?\s*([+-]?\d+\.\d+)[^\d+-]+(?:Lng|Lon|Long)\s*[:=]?\s*([+-]?\d+\.\d+)",
        text or "",
        re.IGNORECASE,
    )
    if m:
        return float(m.group(1)), float(m.group(2))
    return None, None


def extract_field(text: str, patterns):
    for pat in patterns:
        m = re.search(pat, text or "", re.IGNORECASE | re.MULTILINE)
        if m:
            val = m.group(1).strip()
            if val:
                return val
    return ""


def find_pea_input(page):
    """หาช่องกรอก PEA. Meter บนหน้า MRM 5.1 (https://mrm.pea.co.th/5_1)"""
    selectors = [
        "input[placeholder='PEA. Meter']",
        "input[placeholder*='PEA']",
        "input[id*='pea' i]",
        "input[name*='pea' i]",
    ]
    for sel in selectors:
        loc = page.locator(sel)
        if loc.count() > 0:
            return loc.first
    raise RuntimeError("ไม่พบช่องกรอก 'PEA. Meter' บนหน้า MRM 5.1")


def click_search_button(page, input_locator):
    """กดปุ่ม เรียกดู / ค้นหา บนหน้า MRM 5.1"""
    btn_selectors = [
        "button:has-text('เรียกดูข้อมูล')",
        "button:has-text('เรียกดู')",
        "button:has-text('ค้นหา')",
        "input[type='submit']",
        "button[type='submit']",
    ]
    for sel in btn_selectors:
        loc = page.locator(sel)
        if loc.count() > 0 and loc.first.is_visible():
            loc.first.click()
            return
    input_locator.press("Enter")


def extract_usage_history(page) -> list:
    """ดึงตารางสถิติการใช้ไฟย้อนหลัง (สูงสุด 6 เดือนล่าสุด) จากตารางบนหน้า MRM 5.1"""
    rows_out = []
    tables = page.locator("table")
    for t_idx in range(tables.count()):
        tbl = tables.nth(t_idx)
        trs = tbl.locator("tbody tr")
        if trs.count() == 0:
            continue
        for r_idx in range(min(trs.count(), 12)):
            cells = [
                trs.nth(r_idx).locator("td").nth(c).inner_text().strip()
                for c in range(trs.nth(r_idx).locator("td").count())
            ]
            if not cells:
                continue
            row_joined = " ".join(cells)
            # หาแถวที่มีรอบเดือน เช่น 12/2026 หรือ 12/2569 หรือ 202612
            m_period = re.search(r"\b(\d{2}/20\d{2}|\d{2}/25\d{2}|20\d{4})\b", row_joined)
            if m_period:
                rows_out.append(
                    {
                        "period": m_period.group(1),
                        "cells": cells[:8],
                    }
                )
            if len(rows_out) >= 6:
                return rows_out
    return rows_out


def extract_meter_photo(page) -> tuple:
    """ดึง URL รูปภาพมิเตอร์จริง และแปลงเป็น Data URI หากขนาดเหมาะสม (<= 45KB)"""
    imgs = page.locator("img")
    for i in range(imgs.count()):
        img = imgs.nth(i)
        src = img.get_attribute("src") or ""
        if not src or any(skip in src.lower() for skip in ("logo", "icon", "banner", "avatar", "spinner")):
            continue
        photo_data_uri = ""
        if src.startswith("data:image/"):
            photo_data_uri = src if len(src) <= 32000 else ""
        else:
            try:
                raw_bytes = img.screenshot(type="jpeg", quality=60)
                b64 = base64.b64encode(raw_bytes).decode("ascii")
                if len(b64) <= 30000:
                    photo_data_uri = f"data:image/jpeg;base64,{b64}"
            except Exception:
                pass
        return src, photo_data_uri
    return "", ""


def lookup_mrm_5_1(page, pea_no: str) -> dict:
    """
    ค้นหาเลข PEA ในเมนู 5.1 (https://mrm.pea.co.th/5_1)
    แล้วดึงข้อมูลครบทั้ง 4 หมวด (ผู้ใช้ไฟ, มิเตอร์, สถิติการใช้ไฟย้อนหลัง, รูปภาพ)
    """
    print(f"[MRM 5.1] กำลังค้นหา PEA: {pea_no} ...")
    if "/5_1" not in (page.url or ""):
        page.goto(MRM_5_1_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(1500)

    pea_input = find_pea_input(page)
    pea_input.click()
    pea_input.fill("")
    pea_input.fill(pea_no)
    click_search_button(page, pea_input)
    page.wait_for_timeout(3000)

    # เปิด modal 'ข้อมูลรายงานมิเตอร์ผิดปกติ' โดยกดปุ่มไอคอน i (รายละเอียด) ในตารางผลลัพธ์ถ้ามี
    row_sel = f"table tbody tr:has-text('{pea_no}')"
    detail_selectors = [
        f"{row_sel} button:has(i[class*='info'])",
        f"{row_sel} a:has(i[class*='info'])",
        f"{row_sel} button[title*='รายละเอียด']",
        f"{row_sel} button:has(i)",
    ]
    for dsel in detail_selectors:
        dloc = page.locator(dsel)
        if dloc.count() > 0 and dloc.first.is_visible():
            try:
                dloc.first.click()
                page.wait_for_timeout(1500)
                break
            except Exception:
                pass

    body_text = page.locator("body").inner_text()
    lat, lng = parse_lat_lng(body_text)

    # 1. ข้อมูลผู้ใช้ไฟ
    ca = extract_field(body_text, [r"(?:CA|หมายเลขผู้ใช้ไฟ)\s*[:：]?\s*(\d{10,12})"])
    customer_name = extract_field(body_text, [r"ชื่อ(?:-นามสกุล|ผู้ใช้ไฟ)?\s*[:：]\s*([^\n]+)"])
    address = extract_field(body_text, [r"ที่อยู่\s*[:：]\s*([^\n]+)"])
    mru = extract_field(body_text, [r"(?:MRU|สายการจดหน่วย)\s*[:：]?\s*([A-Z]{4}\d{4})"])

    # 2. ข้อมูลมิเตอร์
    installation = extract_field(body_text, [r"Installation\s*[:：]?\s*(\d{8,12})"])
    six_digit = extract_field(body_text, [r"หมายเลข\s*6\s*หลัก\s*[:：]?\s*(\d{6})"])
    meter_size = extract_field(body_text, [r"(?:ขนาดมิเตอร์|Size|แอมป์)\s*[:：]\s*([^\n]+)"])
    abnormal_code = extract_field(body_text, [r"(?:รหัสผิดปกติ|รหัสการจดหน่วย)\s*[:：]?\s*(\d{2})"])

    # 3. สถิติการใช้ไฟย้อนหลัง
    usage_history = extract_usage_history(page)

    # 4. รูปถ่ายมิเตอร์
    photo_url, photo_data_uri = extract_meter_photo(page)

    # ปิด modal รายละเอียดเพื่อไม่ให้บังช่องกรอกในรอบถัดไป
    try:
        page.keyboard.press("Escape")
        page.wait_for_timeout(400)
    except Exception:
        pass

    payload_out = {
        "pea": pea_no,
        "customer": {
            "ca": ca,
            "name": customer_name,
            "address": address,
            "mru": mru,
            "lat": lat,
            "lng": lng,
        },
        "meter": {
            "pea": pea_no,
            "installation": installation,
            "sixDigit": six_digit,
            "size": meter_size,
            "abnormalCode": abnormal_code,
        },
        "usageHistory": usage_history,
        "photoUrl": photo_data_uri or photo_url,
        "rawPhotoUrl": photo_url,
        "lat": lat,
        "lng": lng,
        "checkedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    if len(json.dumps(payload_out, ensure_ascii=False)) > 45000:
        payload_out["photoUrl"] = photo_url  # ตัด base64 กันเกินลิมิต 50,000 ตัวอักษร/เซลล์
    return payload_out


def main():
    if not GAS_URL or not SYNC_TOKEN:
        raise SystemExit(
            "กรุณาตั้งค่า $env:GAS_WEB_APP_URL และ $env:SYNC_API_TOKEN ใน PowerShell ก่อนรัน"
        )

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False, channel="chrome")
        context = browser.new_context()
        page = context.new_page()
        page.goto(MRM_LOGIN_URL, wait_until="domcontentloaded")

        input(
            "\n>>> กรุณาล็อกอิน MRM ด้วย Keycloak และเปิดไปยังหน้าเมนู 5.1 (https://mrm.pea.co.th/5_1) "
            "จากนั้นกด Enter ในหน้าต่าง PowerShell เพื่อเริ่มรับคิวอัตโนมัติ... "
        )

        while True:
            try:
                res = post_gas(
                    {
                        "action": "POLL_QUEUED_COMMANDS",
                        "commandType": "LOOKUP_MRM_5_1",
                    }
                )
                if not res.get("ok"):
                    print(f"[WARN] POLL_QUEUED_COMMANDS error: {res.get('error')}")
                    time.sleep(15)
                    continue

                commands = res.get("commands", [])
                if not commands:
                    print("[WAIT] ไม่มีคิว LOOKUP_MRM_5_1 — รอ 15 วินาที...")
                    time.sleep(15)
                    continue

                for cmd in commands:
                    pea = str((cmd.get("payload") or {}).get("pea", "")).strip()
                    row_idx = cmd["rowIndex"]
                    if not pea:
                        post_gas({"action": "COMPLETE_COMMAND", "rowIndex": row_idx, "status": "ERROR", "workerId": WORKER_ID, "result": "Missing payload.pea"})
                        continue
                    try:
                        result = lookup_mrm_5_1(page, pea)
                        post_gas(
                            {
                                "action": "COMPLETE_COMMAND",
                                "rowIndex": row_idx,
                                "workerId": WORKER_ID,
                                "status": "DONE",
                                "result": result,
                            }
                        )
                        print(
                            f"[DONE] PEA {pea} -> row {row_idx} | "
                            f"CA={result['customer']['ca'] or '-'} | "
                            f"history={len(result['usageHistory'])} เดือน | "
                            f"lat={result['lat']} lng={result['lng']}"
                        )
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
                        print(f"[ERROR] PEA {pea}: {err}")
            except KeyboardInterrupt:
                print("\nหยุดการทำงาน Worker แล้ว")
                break
            except Exception as outer_err:
                print(f"[LOOP ERROR] {outer_err} — รอ 15 วินาที...")
                time.sleep(15)

        browser.close()


if __name__ == "__main__":
    main()
