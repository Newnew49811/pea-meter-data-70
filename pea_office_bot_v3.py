#!/usr/bin/env python3
"""
เลโอนาโด (Leonardo) — PEA Meter Data 70 Office PC Playwright Bot v3.2 (Iron Rules Compliant) (pea_office_bot_v3.py)
----------------------------------------------------------------------------
สคริปต์สำหรับรันบนเครื่องคอมพิวเตอร์สำนักงาน กฟจ.เชียงใหม่ (A011) ที่เชื่อมต่อเครือข่าย กฟภ.
ทำหน้าที่ดึงคิวคำสั่งจาก Google Sheets (ผ่าน GAS Web App) ไปทำงานบน:
  1. https://scs.pea.co.th   (ดึงเลข PEA ช่อง 1 แมตช์ Ucube, ปิดใบงานอัตโนมัติ, เปิดใบงานใหม่)
  2. https://ucube.pea.co.th (ดึงรายงาน NL1 / NL2 ล่าสุด และตัดเลข PEA ที่ปิด SCS ออก)
  3. https://mrm.pea.co.th   (ดึงรายงาน 5.1 + รูปจริง และรายงานผิดปกติ IM01 1-3 เดือน รหัส 05/06/07/09)

การติดตั้งบนเครื่องสำนักงาน:
  pip install playwright requests python-dotenv openpyxl
  playwright install chromium

ไฟล์ .env (ห้ามฮาร์ดโค้ดค่าลับลงในโค้ดเด็ดขาด):
  GAS_WEB_APP_URL=https://script.google.com/macros/s/AKfycb.../exec
  SYNC_API_TOKEN=your_sync_api_token

กติกาความปลอดภัย (Non-Negotiable Guardrails):
  - ใช้ headless=False เสมอ ให้ผู้ปฏิบัติงานล็อกอิน Keycloak/PEA SSO ด้วยตนเองทุกครั้ง
  - ห้ามเก็บหรือกรอกรหัสผ่านอัตโนมัติ ห้ามข้าม CAPTCHA
  - คงเลข 0 นำหน้าสำหรับ CA / รหัส 6 หลัก และตัดเลข 00 นำหน้าออกจากหมายเลข PEA มิเตอร์
"""

import argparse
import base64
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests
from dotenv import load_dotenv

try:
    from playwright.sync_api import sync_playwright, Page
except ImportError:
    print("กรุณาติดตั้ง Playwright ก่อนใช้งาน: pip install playwright && playwright install chromium")
    sys.exit(1)

load_dotenv()

GAS_WEB_APP_URL = os.getenv("GAS_WEB_APP_URL", "").strip()
SYNC_API_TOKEN = os.getenv("SYNC_API_TOKEN", "").strip()
DEFAULT_PROFILE_DIR = Path(os.getenv("LEONARDO_PROFILE_DIR", "browser_session")).resolve()
OUTPUT_DIR = Path("output")
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

NON_INTERACTIVE = False
CLI_EXCEL_PATH = ""

URL_SCS = "https://scs.pea.co.th"
URL_UCUBE = "https://ucube.pea.co.th"
URL_MRM = "https://mrm.pea.co.th/default.aspx"
URL_MRM_51 = "https://mrm.pea.co.th/5_1"


def normalize_pea(val: Any) -> str:
    """ตัดช่องว่างและเลข 00 นำหน้าออกจากหมายเลข PEA มิเตอร์"""
    return re.sub(r"^00+", "", str(val or "").strip())


def call_gas(action: str, payload: Dict[str, Any] = None) -> Dict[str, Any]:
    """สื่อสารกับ Google Apps Script Web App (/exec)"""
    if not GAS_WEB_APP_URL:
        raise RuntimeError("ยังไม่ได้ตั้งค่า GAS_WEB_APP_URL ในไฟล์ .env")

    res = requests.post(
        GAS_WEB_APP_URL,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        data=json.dumps({
            "token": SYNC_API_TOKEN,
            "action": action,
            "protectImageCols": True,
            "payload": payload or {},
        }),
        timeout=45,
    )
    res.raise_for_status()
    return res.json()


def safe_prompt(message: str, default: str = "") -> str:
    """รับอินพุตจากผู้ใช้ในโหมดปกติ หรือคืนค่า default ทันทีในโหมด Antigravity (--no-prompt)"""
    if NON_INTERACTIVE:
        return default
    try:
        return input(message).strip()
    except EOFError:
        return default


def is_login_page(page: Page) -> bool:
    """ตรวจสอบว่าหน้าปัจจุบันยังติดหน้าล็อกอิน / SSO / Keycloak อยู่หรือไม่"""
    url_l = (page.url or "").lower()
    if any(k in url_l for k in ("login", "signin", "auth", "keycloak", "sso", "openid")):
        return True
    try:
        if page.locator("input[type='password']:visible").count() > 0:
            return True
    except Exception:
        pass
    return False


def wait_for_manual_login(page: Page, system_name: str, target_url: str, wait_timeout: int = 300) -> None:
    """เปิดหน้าเว็บใน Persistent Profile: ถ้าจำ Session ไว้แล้วทำงานต่อทันที ถ้าหมดอายุรอผู้ใช้ล็อกอิน"""
    print(f"\n[เลโอนาโด][{system_name}] กำลังเปิด {target_url}")
    page.goto(target_url, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(1500)

    if not is_login_page(page):
        print(f"[เลโอนาโด][{system_name}] พบ Session ล็อกอินเดิมที่บันทึกไว้แล้ว — ทำงานต่ออัตโนมัติ")
        return

    if not NON_INTERACTIVE:
        safe_prompt(f"[เลโอนาโด][{system_name}] Session หมดอายุ กรุณาล็อกอินในหน้าต่าง Chrome แล้วกด Enter เพื่อเริ่มทำงานต่อ...")
        return

    print(f"[เลโอนาโด][{system_name}] Session หมดอายุ! กรุณารีโมตเข้าหน้าจอ (Chrome Remote Desktop) เพื่อล็อกอินภายใน {wait_timeout} วินาที...")
    deadline = time.time() + wait_timeout
    while time.time() < deadline:
        page.wait_for_timeout(3000)
        if not is_login_page(page):
            print(f"[เลโอนาโด][{system_name}] ตรวจพบการล็อกอินสำเร็จแล้ว — ทำงานต่ออัตโนมัติ")
            return
    raise TimeoutError(f"[เลโอนาโด][{system_name}] หมดเวลารอล็อกอิน ({wait_timeout} วินาที)")


# ============================================================================
# 1. SCS: ดึงเลข PEA ช่อง 1, ปิดใบงานอัตโนมัติ และเปิดใบงานใหม่
# ============================================================================
def run_scs_fetch_col1(page: Page) -> List[str]:
    """ดึงหมายเลข PEA จากหน้า SCS ช่องที่ 1 เพื่อนำไปแมตช์กับงาน Ucube"""
    wait_for_manual_login(page, "SCS", URL_SCS)
    safe_prompt("[SCS] เปิดหน้าตารางรายการใบงานตรวจสอบมิเตอร์ให้แสดงข้อมูล แล้วกด Enter เพื่อดึงเลข PEA ช่องที่ 1...")

    rows = page.locator("table tbody tr")
    count = rows.count()
    pea_list: List[str] = []
    for i in range(count):
        first_cell = rows.nth(i).locator("td").first.inner_text().strip()
        cleaned = normalize_pea(first_cell)
        if cleaned and re.match(r"^(?:MS)?\d{5,}$", cleaned, re.I):
            pea_list.append(cleaned)

    unique_peas = sorted(set(pea_list))
    out_file = OUTPUT_DIR / f"scs_col1_peas_{datetime.now().strftime('%Y%m%d_%H%M')}.json"
    out_file.write_text(json.dumps(unique_peas, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[SCS] ดึงหมายเลข PEA ช่องที่ 1 ได้ {len(unique_peas)} รายการ -> บันทึกที่ {out_file}")
    return unique_peas


def run_scs_auto_close(page: Page, cases_to_close: List[Dict[str, Any]]) -> None:
    """ปิดใบงานตรวจสอบมิเตอร์ใน SCS อัตโนมัติสำหรับรายการที่มีผลตรวจแล้ว"""
    if not cases_to_close:
        print("[SCS Auto-Close] ไม่มีรายการรอปิดใบงาน")
        return

    wait_for_manual_login(page, "SCS Auto-Close", URL_SCS)
    for item in cases_to_close:
        pea_no = normalize_pea(item.get("peaNo"))
        scs_tag = str(item.get("scsTag") or "")
        if not pea_no:
            continue

        decision = str(item.get("decision") or "NORMAL")
        reading = str(item.get("currentReading") or "0")
        coding = "ZWD00001 / ZW500000 / ZWC00000" if decision == "NORMAL" else "ZWD00003 / ZWC00001 / ZW500001"
        print(f"  -> เตรียมลงผลปิดงาน SCS | PEA: {pea_no} | ผล: {decision} ({coding}) | หน่วย: {reading}")
        # หมายเหตุ: Selector ของหน้า SCS จริงอาจเปลี่ยนตามรุ่น ESISx
        # แนะนำให้ตรวจสอบช่องค้นหา PEA NO และปุ่มบันทึกก่อนเปิดโหมดกดบันทึกอัตโนมัติ
        confirm = input(f"     [กติกาข้อ 6] ตรวจสอบและกดยืนยันปิดใบงานจริง PEA {pea_no} ในหน้า SCS ด้วยตนเอง แล้วพิมพ์ y (หรือ n เพื่อข้าม): ").strip().lower()
        if confirm == "y":
            call_gas("save_decision", {
                "peaNo": pea_no,
                "decision": decision,
                "scsStatus": "CLOSED",
                "scsTag": scs_tag or f"[SCS: ปิดงานแล้ว {coding.split()[0]}]",
                "scsCoding": coding,
            })
            print(f"     ✓ อัปเดตสถานะปิดงาน SCS สำหรับ PEA {pea_no} เรียบร้อย")


def run_scs_open_new(page: Page, new_item: Dict[str, Any], existing_scs_peas: List[str]) -> None:
    """เปิดใบงานใหม่ใน SCS เมื่อค้นหาหมายเลข PEA แล้วไม่ตรงกับที่มีในระบบ"""
    pea_no = normalize_pea(new_item.get("peaNo"))
    if pea_no in existing_scs_peas:
        print(f"[SCS Open-New] พบ PEA {pea_no} มีใบงานอยู่ใน SCS แล้ว — ข้ามการเปิดใบงานซ้ำ")
        return

    wait_for_manual_login(page, "SCS Open-New", URL_SCS)
    print(f"[SCS Open-New] ไม่พบ PEA {pea_no} ในระบบ -> เปิดหน้าสร้างใบงานใหม่ (ประเภท {new_item.get('meterType', 'M010')})")
    safe_prompt(f"กรอกและบันทึกใบงานใหม่ PEA {pea_no} ในหน้า SCS แล้วกด Enter เพื่อยืนยันกลับไปยัง Google Sheets...")
    call_gas("open_new_scs", new_item)
    print(f"✓ บันทึกใบงานใหม่ PEA {pea_no} สำเร็จ")


# ============================================================================
# 2. UCUBE: ดึงรายงาน NL1 / NL2 และตัดเลข PEA ที่ปิดงาน SCS ออก
# ============================================================================
def run_ucube_sync(page: Page, closed_scs_peas: List[str]) -> List[Dict[str, Any]]:
    """ดึงข้อมูลรายงาน NL1 และ NL2 จาก ucube.pea.co.th และกรองเลข PEA ที่ปิด SCS ออก"""
    wait_for_manual_login(page, "Ucube", URL_UCUBE)
    safe_prompt("[Ucube] เปิดหน้ารายงาน NL1 / NL2 ให้แสดงตารางข้อมูล แล้วกด Enter เพื่อดึงรายการ...")

    rows = page.locator("table tbody tr")
    active_records: List[Dict[str, Any]] = []
    skipped_closed = 0

    for i in range(rows.count()):
        cells = [c.inner_text().strip() for c in rows.nth(i).locator("td").all()]
        if not cells:
            continue
        pea_no = normalize_pea(cells[0])
        if pea_no in closed_scs_peas:
            skipped_closed += 1
            continue
        active_records.append({
            "peaNo": pea_no,
            "rawCells": cells,
            "syncedAt": datetime.now().isoformat(timespec="seconds"),
        })

    out_file = OUTPUT_DIR / f"ucube_nl1_nl2_{datetime.now().strftime('%Y%m%d_%H%M')}.json"
    out_file.write_text(json.dumps(active_records, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[Ucube] ดึงรายการคงค้างได้ {len(active_records)} รายการ (ตัดออก {skipped_closed} รายการที่ปิดงาน SCS แล้ว) -> {out_file}")
    return active_records


# ============================================================================
# 3. MRM: ดึงรายงาน 5.1 (+ รูปจริง) และ IM01 ผิดปกติ 1-3 เดือน (รหัส 05/06/07/09)
# ============================================================================
def run_mrm_pull(page: Page, months: int = 2) -> None:
    """เปิด MRM IM01 (1-3 เดือน รหัส 05/06/07/09) และหน้า 5.1"""
    wait_for_manual_login(page, "MRM IM01", URL_MRM)
    print(f"[MRM] กรุณาเลือก IM01 ย้อนหลัง {months} เดือน | กฟน.1 (เชียงใหม่) | กฟจ.เชียงใหม่ (A011) | รหัส 05, 06, 07, 09 แล้ว Export XLSX")
    safe_prompt("เมื่อ Export ไฟล์ IM01 เสร็จแล้ว กด Enter เพื่อเปิดหน้า 5.1 สำหรับดึงสถิติ 3 เดือนและรูปหน้ามิเตอร์จริง...")
    page.goto(URL_MRM_51, wait_until="domcontentloaded", timeout=60000)
    safe_prompt("[MRM 5.1] ตรวจสอบข้อมูลและรูปถ่ายหน้ามิเตอร์เสร็จแล้ว กด Enter เพื่อจบการทำงาน...")




# ============================================================================
# 3B. MRM 5.1 PHOTO SYNC: ดูดรูปหน้ามิเตอร์จาก MRM 5.1 อัปโหลดขึ้น Google Drive
# ============================================================================
def load_peas_from_excel(excel_path: str) -> List[Dict[str, str]]:
    """อ่านรายการเลข PEA (และ CA) จากไฟล์ Excel/CSV ที่ Export จาก SCS ช่อง 1"""
    p = Path(excel_path.strip().strip('"').strip("'"))
    if not p.exists():
        raise FileNotFoundError(f"ไม่พบไฟล์: {p}")
    results: List[Dict[str, str]] = []
    if p.suffix.lower() == ".csv":
        import csv
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                pea = ""
                ca = ""
                for k, v in row.items():
                    lk = str(k or "").lower()
                    if any(w in lk for w in ["pea", "มิเตอร์", "meter", "serial"]) and not pea:
                        pea = normalize_pea(v)
                    elif any(w in lk for w in ["ca", "หมายเลขผู้ใช้ไฟ", "contract"]) and not ca:
                        ca = str(v or "").strip()
                if pea:
                    results.append({"peaNo": pea, "ca": ca})
    else:
        import openpyxl
        wb = openpyxl.load_workbook(p, data_only=True)
        ws = wb.active
        headers = [str(c.value or "").strip().lower() for c in next(ws.iter_rows(min_row=1, max_row=1))]
        for row in ws.iter_rows(min_row=2, values_only=True):
            pea, ca = "", ""
            for h, v in zip(headers, row):
                if any(w in h for w in ["pea", "มิเตอร์", "meter", "serial"]) and not pea:
                    pea = normalize_pea(v)
                elif any(w in h for w in ["ca", "หมายเลขผู้ใช้ไฟ", "contract"]) and not ca:
                    ca = str(v or "").strip()
            if pea:
                results.append({"peaNo": pea, "ca": ca})
    return results


def capture_mrm_meter_image_bytes(page: Page) -> bytes:
    """ดึงไฟล์รูปหน้ามิเตอร์จากหน้า MRM 5.1 ผ่าน Session ที่ล็อกอินไว้แล้ว"""
    # หา <img> ที่มีขนาดใหญ่พอจะเป็นรูปถ่ายหน้ามิเตอร์ (ข้ามโลโก้/ไอคอน)
    candidates = page.locator("img")
    best_idx = -1
    best_area = 0
    for i in range(candidates.count()):
        try:
            box = candidates.nth(i).bounding_box()
            if not box:
                continue
            area = box["width"] * box["height"]
            if box["width"] >= 140 and box["height"] >= 140 and area > best_area:
                best_area = area
                best_idx = i
        except Exception:
            continue

    if best_idx < 0:
        return b""

    img_el = candidates.nth(best_idx)
    src = img_el.get_attribute("src") or ""
    if src.startswith("data:image/") and "," in src:
        return base64.b64decode(src.split(",", 1)[1])

    if src and not src.startswith("blob:"):
        try:
            from urllib.parse import urljoin
            abs_url = urljoin(page.url, src)
            resp = page.request.get(abs_url, timeout=20000)
            if resp.ok and len(resp.body()) > 1000:
                return resp.body()
        except Exception:
            pass

    # Fallback: แคปภาพจาก Element รูปโดยตรง (ใช้ได้แม้เป็น blob: หรือรูปติด Header พิเศษ)
    return img_el.screenshot(type="jpeg", quality=85)


def run_mrm51_photo_sync(page: Page, cases: List[Dict[str, Any]]) -> None:
    """เปิด MRM 5.1 ดึงรูปหน้ามิเตอร์ตามเลข PEA แล้วอัปโหลดขึ้น Google Drive ผ่าน GAS"""
    excel_in = CLI_EXCEL_PATH or safe_prompt("\nวางพาธไฟล์ Excel จาก SCS ช่อง 1 (หรือกด Enter เพื่อใช้รายการค้างจาก Google Sheets): ", default="")
    if excel_in:
        targets = load_peas_from_excel(excel_in)
    else:
        targets = [
            {"peaNo": normalize_pea(c.get("peaNo")), "ca": str(c.get("ca") or "")}
            for c in cases
            if c.get("scsStatus") != "CLOSED" and not c.get("photoFileId")
        ]

    # คัดซ้ำด้วยเลข PEA
    seen = set()
    unique_targets = []
    for t in targets:
        p = normalize_pea(t.get("peaNo"))
        if p and p not in seen:
            seen.add(p)
            unique_targets.append({"peaNo": p, "ca": t.get("ca", "")})

    if not unique_targets:
        print("[MRM 5.1 Photo Sync] ไม่มีรายการที่ต้องดึงรูปเพิ่มเติม")
        return

    photo_dir = OUTPUT_DIR / "mrm_photos"
    photo_dir.mkdir(parents=True, exist_ok=True)

    wait_for_manual_login(page, "MRM 5.1 Photo Sync", URL_MRM_51)
    print(f"[MRM 5.1] พร้อมดึงรูปทั้งหมด {len(unique_targets)} มิเตอร์ -> อัปโหลดขึ้น Google Drive อัตโนมัติ")

    ok_count = 0
    for idx, item in enumerate(unique_targets, 1):
        pea_no = item["peaNo"]
        ca = item["ca"]
        print(f"\n[{idx}/{len(unique_targets)}] กำลังค้นหารูป PEA {pea_no} (CA: {ca or '-'})")

        # พยายามกรอกเลข PEA หรือ CA ลงช่องค้นหาในหน้า 5.1 อัตโนมัติ
        filled = False
        for sel in [
            "input[placeholder*='PEA']", "input[placeholder*='มิเตอร์']",
            "input[placeholder*='CA']", "input[type='text']", "input[type='search']"
        ]:
            loc = page.locator(sel)
            if loc.count() > 0:
                try:
                    loc.first.fill(pea_no)
                    filled = True
                    break
                except Exception:
                    pass

        if filled:
            for btn_sel in ["button:has-text('ค้นหา')", "input[type='submit']", "button[type='submit']"]:
                btn = page.locator(btn_sel)
                if btn.count() > 0:
                    try:
                        btn.first.click()
                        page.wait_for_timeout(2000)
                        break
                    except Exception:
                        pass

        img_bytes = capture_mrm_meter_image_bytes(page)
        if not img_bytes:
            ans = safe_prompt(f"  -> ยังไม่พบรูปอัตโนมัติ ให้เปิดหน้ารูปของ PEA {pea_no} ใน Chrome แล้วกด Enter (หรือพิมพ์ s เพื่อข้าม): ", default="s").lower()
            if ans == "s":
                continue
            img_bytes = capture_mrm_meter_image_bytes(page)

        if not img_bytes:
            print(f"  [ข้าม] ไม่พบรูปหน้ามิเตอร์สำหรับ PEA {pea_no}")
            continue

        local_file = photo_dir / f"PEA_{pea_no}.jpg"
        local_file.write_bytes(img_bytes)
        data_uri = "data:image/jpeg;base64," + base64.b64encode(img_bytes).decode("ascii")

        if GAS_WEB_APP_URL:
            try:
                up = call_gas("upload_photo_base64", {"peaNo": pea_no, "ca": ca, "dataUri": data_uri})
                if up.get("ok"):
                    ok_count += 1
                    print(f"  [สำเร็จ] อัปโหลดขึ้น Google Drive แล้ว (ID: {up.get('fileId')}) | สำรองที่ {local_file}")
                else:
                    print(f"  [แจ้งเตือน] บันทึกในเครื่องแล้ว แต่ขึ้น Drive ไม่สำเร็จ: {up.get('error')}")
            except Exception as err:
                print(f"  [แจ้งเตือน] บันทึกในเครื่องแล้ว แต่อัปโหลด GAS ผิดพลาด: {err}")
        else:
            ok_count += 1
            print(f"  [บันทึกในเครื่อง] {local_file} (ตั้งค่า GAS_WEB_APP_URL ใน .env เพื่ออัปโหลดขึ้น Drive อัตโนมัติ)")

    print(f"\n[MRM 5.1 Photo Sync] เสร็จสิ้น: ดึงและอัปโหลดสำเร็จ {ok_count}/{len(unique_targets)} รายการ")


# ============================================================================
# 6. Login Setup: เปิด 3 ระบบ กฟภ. ให้ล็อกอินเก็บ Session ถาวรในโปรไฟล์เลโอนาโด
# ============================================================================
def run_login_setup(context) -> None:
    """เปิดหน้าเว็บ SCS, Ucube และ MRM เพื่อล็อกอินเก็บ Session ไว้ใน Persistent Profile"""
    print("\n[เลโอนาโด][Login Setup] กำลังเปิดหน้าเว็บ MRM, SCS และ Ucube เพื่อให้ล็อกอินเก็บ Session...")
    pages = []
    for name, url in [("MRM", URL_MRM), ("SCS", URL_SCS), ("Ucube", URL_UCUBE)]:
        pg = context.new_page()
        try:
            pg.goto(url, wait_until="domcontentloaded", timeout=60000)
            print(f"  - เปิด {name}: {url}")
        except Exception as err:
            print(f"  - เปิด {name} ไม่สำเร็จ ({err})")
        pages.append(pg)
    input("\n[เลโอนาโด] กรุณาล็อกอินทุกระบบที่ต้องการในหน้าต่าง Chrome ให้ครบ แล้วกด Enter เพื่อบันทึก Session และปิดหน้าต่าง...")


# ============================================================================
# Main Runner (รองรับทั้งโหมดเมนูและคำสั่ง CLI สำหรับ Antigravity)
# ============================================================================
def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="เลโอนาโด (Leonardo) — PEA Meter Data 70 Office PC Bot v3.2"
    )
    parser.add_argument(
        "--mode",
        choices=["1", "2", "3", "4", "5", "login"],
        default="",
        help="เลือกโหมดทำงานทันทีโดยไม่ต้องพิมพ์เมนู: 1=SCS ช่อง1, 2=Ucube, 3=MRM IM01, 4=SCS Auto-Close, 5=MRM 5.1 Photo Sync, login=ล็อกอินเก็บ Session",
    )
    parser.add_argument(
        "--months",
        type=int,
        default=2,
        choices=[1, 2, 3],
        help="จำนวนเดือนย้อนหลังสำหรับโหมด 3 (MRM IM01) ค่าเริ่มต้น: 2",
    )
    parser.add_argument(
        "--excel",
        default="",
        help="พาธไฟล์ Excel จาก SCS ช่อง 1 สำหรับโหมด 5 (ถ้าไม่ระบุจะใช้รายการจาก Google Sheets)",
    )
    parser.add_argument(
        "--profile-dir",
        default=str(DEFAULT_PROFILE_DIR),
        help="โฟลเดอร์เก็บ Persistent Browser Profile สำหรับจำ Session ล็อกอิน (ค่าเริ่มต้น: ./browser_session)",
    )
    parser.add_argument(
        "--no-prompt",
        action="store_true",
        help="โหมดอัตโนมัติเต็มรูปแบบไม่หยุดรอ input() (เปิดอัตโนมัติเมื่อส่ง --mode 1-5)",
    )
    return parser.parse_args()


def main() -> None:
    global NON_INTERACTIVE, CLI_EXCEL_PATH
    args = parse_args()
    CLI_EXCEL_PATH = (args.excel or "").strip()
    NON_INTERACTIVE = bool(args.no_prompt or (args.mode and args.mode != "login"))
    profile_dir = Path(args.profile_dir).resolve()
    profile_dir.mkdir(parents=True, exist_ok=True)

    print("=== เลโอนาโด (Leonardo) — PEA Meter Data 70 Office PC Bot v3.2 ===")
    print(f"Persistent Profile: {profile_dir}")

    cases: List[Dict[str, Any]] = []
    closed_peas: List[str] = []
    if args.mode != "login":
        if not GAS_WEB_APP_URL:
            print("คำเตือน: ยังไม่ได้ตั้งค่า GAS_WEB_APP_URL ในไฟล์ .env (จะรันเฉพาะโหมดบันทึกไฟล์ในโฟลเดอร์ output/)")
        else:
            print("กำลังเชื่อมต่อ Google Sheets ผ่าน GAS Web App...")
            sync_res = call_gas("sync_all", {})
            cases = sync_res.get("cases", [])
            closed_peas = [normalize_pea(c.get("peaNo")) for c in cases if c.get("scsStatus") == "CLOSED"]
            print(f"ซิงก์สำเร็จ: ทั้งหมด {len(cases)} เคส | ปิดงาน SCS แล้ว {len(closed_peas)} เคส")

    choice = args.mode
    if not choice:
        print("\nเลือกโหมดการทำงานของเลโอนาโด:")
        print("  1) SCS: ดึงเลข PEA ช่องที่ 1 แมตช์งาน Ucube")
        print("  2) Ucube: ดึงรายงาน NL1 & NL2 (ตัดเลข PEA ปิดงาน SCS อัตโนมัติ)")
        print("  3) MRM: ดึงรายงาน IM01 (1-3 เดือน รหัส 05/06/07/09) และหน้า 5.1")
        print("  4) SCS Auto-Close: ลงผลปิดใบงานในระบบ SCS")
        print("  5) MRM 5.1 Photo Sync: ดูดรูปหน้ามิเตอร์จาก MRM 5.1 ขึ้น Google Drive อัตโนมัติ")
        print("  login) เปิด MRM / SCS / Ucube เพื่อล็อกอินเก็บ Session ถาวรลงโปรไฟล์")
        choice = input("พิมพ์หมายเลข (1-5 หรือ login): ").strip().lower()

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir),
            headless=False,  # กติกาข้อ 5: บังคับ headless=False เสมอ
            viewport={"width": 1366, "height": 860},
        )
        page = context.pages[0] if context.pages else context.new_page()

        try:
            if choice == "login":
                run_login_setup(context)
            elif choice == "1":
                run_scs_fetch_col1(page)
            elif choice == "2":
                run_ucube_sync(page, closed_peas)
            elif choice == "3":
                m = args.months if args.mode == "3" else int(safe_prompt("เลือกช่วงเดือน IM01 (1, 2 หรือ 3): ", default=str(args.months)) or "2")
                run_mrm_pull(page, months=max(1, min(3, m)))
            elif choice == "4":
                if not GAS_WEB_APP_URL:
                    print("ต้องตั้งค่า GAS_WEB_APP_URL ใน .env ก่อนใช้โหมด Auto-Close")
                else:
                    sync_res = call_gas("sync_all", {})
                    pending_close = [
                        c for c in sync_res.get("cases", [])
                        if c.get("decision") in ("NORMAL", "DEFECTIVE") and c.get("scsStatus") != "CLOSED"
                    ]
                    run_scs_auto_close(page, pending_close)
            elif choice == "5":
                run_mrm51_photo_sync(page, cases)
            else:
                print("ยกเลิกการทำงาน")
        finally:
            context.close()


if __name__ == "__main__":
    main()
