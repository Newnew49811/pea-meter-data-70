---
name: pea-meter-data-70
description: >-
  คู่มือปฏิบัติงานอัตโนมัติสำหรับงานตรวจสอบมิเตอร์และระบบ กฟภ. (PEA) ปี 70 ประจำเดือนครบทั้ง 3 ระบบ:
  UCUBE (https://ucube.pea.co.th ตรวจมิเตอร์/หน่วยผิดปกติและส่งต่อ CA),
  MRM (https://mrm.pea.co.th หน้า 5.1, รายงาน IM01 รหัส 06/07/09, ค้นหาข้อมูลมิเตอร์ราย CA),
  และ SCS (https://scs.pea.co.th ดึงรายการใบสั่งงาน/Ticket และเตรียมปิดใบสั่งงานแบบหยุดรอผู้ใช้ยืนยันทุกใบ)
  พร้อมการบันทึก Excel, ซิงก์ Google Sheets (ชีตปี 70 / 5 ชีตมาตรฐาน), สร้างใบขออนุมัติ PDF และแจ้งเตือน Telegram
  ภายใต้เขตเวลา Asia/Bangkok ใช้สกิลนี้ทุกครั้งที่ผู้ใช้สั่งรัน ตรวจสอบ แก้ไข หรือสรุปงานมิเตอร์ กฟภ.
---

# PEA Meter Data 70 — คู่มือปฏิบัติงานตรวจสอบมิเตอร์ กฟภ. ปี 70 (UCUBE → MRM → SCS)

สกิลนี้เป็นคู่มือมาตรฐาน (SOP) สำหรับรอบงานประจำเดือนของ กฟภ. ปี 70 บนคอมพิวเตอร์สำนักงาน ภายใต้เขตเวลา **`Asia/Bangkok`** และภาษาไทยสมบูรณ์ *(ใช้ร่วมกับสกิล `pea-swarm` เมื่อต้องการแบ่งงานขนานหลาย Agent)*

```text
[1. UCUBE] ucube.pea.co.th  --> ดึงรายการมิเตอร์/หน่วยผิดปกติ --> สร้าง data/input_ca.xlsx + ซิงก์ Sheets
         ↓
[2. MRM]   mrm.pea.co.th    --> หน้า 5.1 / รายงาน IM01 (รหัส 06/07/09) / ค้นหาราย CA --> output/mrm_results_*.xlsx
         ↓
[3. SCS]   scs.pea.co.th    --> ดึงใบสั่งงาน (export) / เตรียมปิดใบสั่งงาน (หยุดรอผู้ใช้ยืนยันทุกใบ)
```

---

## 1. กติกาเหล็กที่บังคับใช้อย่างเข้มงวด (ใช้ร่วมกันทั้ง 3 ระบบ)

1. **ตรวจสอบเครื่องที่รันก่อนเสมอ:** งานเข้าเว็บ กฟภ. และการรัน Playwright ต้องทำบน **คอมพิวเตอร์สำนักงาน** (ผ่าน Antigravity App หรือสลับ Instance Switcher ไปเครื่องสำนักงาน) ไม่ใช่เซสชันคลาวด์
2. **Browser Automation:** ใช้ Playwright + Chromium แบบเห็นหน้าต่าง (`headless=False`) เท่านั้น พร้อม Persistent Browser Context เก็บ Session ในโฟลเดอร์ `browser_session`
3. **ห้ามยุ่งเกี่ยวกับรหัสผ่านและข้อมูลลับ:** ห้ามฮาร์ดโค้ด `Username`, `Password`, `Token`, `Spreadsheet ID`, `Chat ID` ในโค้ด ให้ใช้ `.env` หรือ `PropertiesService` เท่านั้น และผู้ใช้ต้อง Login ด้วยตนเองทุกครั้ง
4. **ห้ามข้ามระบบป้องกัน:** ห้ามหลบ CAPTCHA ห้ามข้ามระบบรักษาความปลอดภัย และหากพบหน้า Login ใหม่หรือ CAPTCHA ให้หยุดรอผู้ใช้จัดการเองอย่างปลอดภัย
5. **Timeout และ Delay:** มี Timeout ในทุกขั้นตอนสำคัญ และหน่วงเวลาระหว่างรายการ/เปลี่ยนหน้าอย่างน้อย **1 วินาที** (`SEARCH_DELAY_SECONDS >= 1.0`)
6. **ห้ามเขียนทับคอลัมน์รูปภาพ `G`, `H`, `I`:** ในแท็บ `ข้อมูลมิเตอร์` (`ข้อมูลมิเตอร์ งานปี 70 (ใหม่)` / `งานตรวจสอบมิเตอร์ชำรุดปี 70`) ห้ามเขียนทับคอลัมน์ `G`, `H`, `I` เด็ดขาด
7. **ป้องกันการทำงานซ้ำ (Idempotency):**
   - ข้ามการออกใบขออนุมัติ PDF หากคอลัมน์ `C` มีข้อความ `"ออกใบขออนุมัติแล้ว"`
   - ข้ามการลงผล/ปิดงาน SCS หากคอลัมน์ `N` มีข้อความ `"[SCS:"`
8. **ห้ามกดปิดงาน/อนุมัติจริงอัตโนมัติ:** ในระบบ `scs.pea.co.th` (`scs_bot.py` / `scs_auto_agent.py`) ต้องหยุดรอผู้ใช้ตรวจสอบและกดยืนยันปิดใบสั่งงานจริงด้วยตนเองทุกใบ
9. **คงเลข `0` นำหน้าเสมอ:** เก็บ `CA`, รหัส 6 หลัก (`SixDigit`), เลข `PEA` (`PEAMeter`), `Installation`, `TicketID` เป็น `String` (`Text / @`) เสมอ

---

## 2. ลำดับการทำงานประจำเดือนทั้ง 3 ระบบ

### ขั้นตอนที่ 1: UCUBE (`https://ucube.pea.co.th`) — ตรวจมิเตอร์/หน่วยผิดปกติและส่งต่อ CA
อ่านคู่มือละเอียดใน [ucube-workflow.md](./references/ucube-workflow.md) และตั้งค่า Selector ที่ [ucube_selectors.json](./resources/ucube_selectors.json)
- สแกน Selector ครั้งแรก: `python scripts/ucube_bot.py --inspect`
- ดึงรายการจากหน้าเว็บ UCUBE: `python scripts/ucube_bot.py --mode scrape`
- หรือนำเข้าไฟล์ที่ Export เอง: `python scripts/ucube_bot.py --mode import-file --source <file.xlsx|csv>`
- **ผลลัพธ์:** สร้างไฟล์ `output/ucube_anomalies_*.xlsx`, สร้าง/อัปเดต `data/input_ca.xlsx` เพื่อส่งต่อให้ MRM, ซิงก์เข้า Google Sheets และส่งสรุปเข้า Telegram

### ขั้นตอนที่ 2: MRM (`https://mrm.pea.co.th`) — หน้า 5.1 / รายงาน IM01 (รหัส 06/07/09) และค้นหาทีละ CA
ตั้งค่า Selector ที่ [selectors_config.json](./resources/selectors_config.json)
- สแกน Selector ครั้งแรก: `python scripts/mrm_bot.py --inspect`
- สร้างไฟล์ต้นทางตัวอย่าง (กรณีไม่ได้ดึงจาก UCUBE): `python scripts/create_sample_excel.py`
- รันค้นหาจริง: `python scripts/mrm_bot.py`
- **ลำดับมาตรฐาน:** เปิด Chromium → ผู้ใช้ Login เอง → เปิดเมนูค้นหา (หรือหน้า 5.1 / IM01 รหัส 06/07/09) → กด `Enter` ใน Terminal → วนค้นหาทุก CA จาก `data/input_ca.xlsx` พร้อม Delay `>= 1s` → บันทึก `output/mrm_results_*.xlsx` ทีละรายการ → ซิงก์เข้า Google Sheets → ส่งสรุป + ไฟล์เข้า Telegram

### ขั้นตอนที่ 3: SCS (`https://scs.pea.co.th`) — ดึงใบสั่งงานและเตรียมปิดใบสั่งงาน (Close Ticket)
อ่านคู่มือละเอียดใน [scs-workflow.md](./references/scs-workflow.md) และตั้งค่า Selector ที่ [scs_selectors.json](./resources/scs_selectors.json)
- สแกน Selector ครั้งแรก: `python scripts/scs_bot.py --inspect`
- **โหมดดึงรายการใบสั่งงาน (Ticket/คำร้อง) เป็น Excel:**
  ```bash
  python scripts/scs_bot.py --mode export
  ```
- **โหมดเตรียมปิดใบสั่งงาน (หยุดรอผู้ใช้กดยืนยันปิดงานจริงทุกใบ และข้ามรายการที่คอลัมน์ N มี `"[SCS:"`):**
  ```bash
  python scripts/scs_bot.py --create-template
  python scripts/scs_bot.py --mode prepare-close --input data/scs_close_queue.xlsx
  ```
- **ผลลัพธ์:** สร้างไฟล์ `output/scs_tickets_*.xlsx` หรือ `output/scs_close_log_*.xlsx`, ซิงก์รายการที่ผู้ใช้ยืนยันปิดแล้วเข้า Google Sheets และส่งสรุปเข้า Telegram

---

## 3. โครงสร้าง Google Sheets & Google Apps Script (งานปี 70)

อ้างอิงรายละเอียดเต็มและ Script Properties ใน [sheets-schema.md](./references/sheets-schema.md):
- **ไฟล์ GAS ในระบบปี 70:** `Code.gs`, `AgentBotManager.gs`, `ApprovalPdfService.gs`, `ScsQueueBridge.gs`, `Index.html`
- **ชีตหลัก:** `ข้อมูลมิเตอร์ งานปี 70 (ใหม่)` / `งานตรวจสอบมิเตอร์ชำรุดปี 70` และชุดชีตมาตรฐาน 5 ชีต (`Users` A–E, `History` A–R, `InspectionResults` A–J, `PendingTasks` A–K, `Logs` A–E)
- เชื่อมต่อผ่าน `GAS_WEBHOOK_URL` และ `GAS_SYNC_TOKEN` ใน [.env.example](./resources/.env.example)

---

## 4. เกณฑ์ตรวจรับงานก่อนรายงานเสร็จสิ้น (Validation)

- [ ] **UCUBE:** มีไฟล์ `output/ucube_anomalies_*.xlsx` และสร้าง `data/input_ca.xlsx` (รักษาเลข `0` นำหน้าครบ)
- [ ] **MRM:** มีไฟล์ `output/mrm_results_*.xlsx` พร้อมชีต `Summary` และแยกสรุปรายการ `NOT_FOUND` / `ERROR` (ถ้ามี)
- [ ] **SCS:** มีไฟล์ `output/scs_tickets_*.xlsx` หรือ `output/scs_close_log_*.xlsx` โดยทุกรายการที่ปิดงานต้องผ่านการกดยืนยันด้วยตนเองจากผู้ใช้ (`CONFIRMED_CLOSED_BY_USER`) และไม่ทำซ้ำรายการที่มี `"[SCS:"` ในคอลัมน์ `N`
- [ ] **Google Sheets & Guardrails:** คอลัมน์รูปภาพ `G`, `H`, `I` ไม่ถูกเขียนทับ, ไม่มีการออก PDF ซ้ำในแถวที่คอลัมน์ `C` มี `"ออกใบขออนุมัติแล้ว"`, ชีตและ `Logs` อัปเดตตามเวลา `Asia/Bangkok` และส่งสรุป/ไฟล์เข้า Telegram เรียบร้อย
