# AGENTS.md — PEA Meter Data 70 (กฟจ.เชียงใหม่ / A011)

> **Project Context & Iron Rules Handoff (`pea-mrm-automation` + PEA Meter Data 70 App v4.0)**
> Timezone: `Asia/Bangkok` | Language: ภาษาไทยสมบูรณ์ | Office PC: `n1chmme50-roving-luna`

---

## 1. System Architecture (Hybrid Cloud + Local Office Bot)
1. **Frontend Web App (GitHub Pages — `index.html`)**
   - Main App: `https://newnew49811.github.io/pea-meter-data-70/`
   - Boss Read-Only Dashboard: `?mode=boss`
   - Checker Form (`ข้อร้องเรียน ผบร.`): `?mode=pending-form`
   - External GIS Tool: `https://gisload.web.app/` (**GIS LOAD / MapBot AI v2.0**)
2. **Cloud Backend (Google Apps Script — `Code_v4_GAS.js`)**
   - อ่านค่า ID ชีตและ Token จาก **`PropertiesService` (Script Properties) เท่านั้น**
   - Required Script Properties: `SPREADSHEET_ID`, `PENDING_SPREADSHEET_ID`, `DEFECT_SPREADSHEET_ID`, `SYNC_API_TOKEN`, `ADMIN_PASSCODE`
   - Optional (ปิดไว้จนกว่าจะได้รับคำสั่ง): `TELEGRAM_BOT_ENABLED=FALSE`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
3. **Local Office Bot — เลโอนาโด (`pea_office_bot_v3.py` v3.2)**
   - รันบนคอมพิวเตอร์สำนักงานเท่านั้น (เข้าถึง `mrm.pea.co.th`, `scs.pea.co.th`, `ucube.pea.co.th`)
   - ใช้ Persistent Browser Context โฟลเดอร์ **`browser_session`** และ **`headless=False` เสมอ**
   - อ่าน `GAS_WEB_APP_URL` และ `SYNC_API_TOKEN` จากไฟล์ **`.env`** ในเครื่องเท่านั้น

---

## 2. Iron Rules (กติกาเหล็กที่ห้ามละเมิดทุกกรณี)
1. **ห้ามเขียนทับคอลัมน์รูปภาพ `G, H, I`** ในแท็บ `ข้อมูลมิเตอร์`
2. **ห้ามฮาร์ดโค้ดข้อมูลลับลงโค้ดหรือ Git** (`Username`, `Password`, `Token`, `Spreadsheet ID`, `Chat ID`) — ใช้ `.env` (Python) และ `PropertiesService` (GAS) เท่านั้น
3. **Idempotency (ป้องกันทำซ้ำ)**: ข้ามออก PDF หากคอลัมน์ `C` มี `"ออกใบขออนุมัติแล้ว"` และข้ามปิดงาน SCS หากคอลัมน์ `N` มี `"[SCS:"`
4. **Identifier Formatting**: คงเลข `0` นำหน้าสำหรับ `CA`, `SixDigit`, `Installation`, `TicketID` (Plain Text) ส่วน `peaNo` ตัด `00` นำหน้าและรองรับรหัสขึ้นต้นด้วย `MS` (`/^(?:MS)?\d{5,}$/i`)
5. **Browser Automation**: ใช้ `headless=False` + Persistent Context (`browser_session`) เสมอ ผู้ใช้ Login เอง ห้ามเก็บรหัสผ่าน/ข้าม CAPTCHA และหน่วงเวลาอย่างน้อย 1 วินาทีระหว่างรายการ
6. **ห้ามกดปิดงาน/อนุมัติจริงอัตโนมัติใน SCS**: ใน `scs.pea.co.th` ต้องหยุดรอผู้ใช้ตรวจและกดยืนยันปิดใบสั่งงานจริงด้วยตนเองทุกใบ
7. **Telegram Bot ปิดไว้เป็นค่าเริ่มต้น**: ห้ามเปิดใช้งานจนกว่าผู้ใช้จะสั่งตรงๆ ว่า `"เริ่มทำงาน telegram bot"`
8. **External `งานคงค้าง` (`Tasks`)**: แสดงเฉพาะรายการที่ `สถานะ === 'ค้าง'` เท่านั้น
9. **10 Feeders**: `ACHM00–ACHM09` (`ACHM91→ACHM01`, `ACHM93→ACHM03`)
10. **Mobile UI Lock**: คงกฎ `@media (max-width: 1023px) { #desktopSidebar { display: none !important; } }`

---

## 3. Field Meter Triage Experience Rules (เกณฑ์ตัดสินหน้างาน)
- **หน่วยลดลง 25% หรือ 50% (ยังมีหน่วยใช้ไฟ > 0)**: ปิดงานเป็น **ปกติไปก่อน** เพื่อเฝ้าระวังรอบบิลหน้า (ใช้ฟีเจอร์กรองสาเหตุ + ปิดงานเป็นชุดในแท็บ `ปิดงาน SCS`)
- **เดือนถัดไปสถิติการใช้ไฟเป็น 0 หน่วย**: พิจารณารูปถ่ายมิเตอร์คู่กับเครื่องวัด (Clamp Meter) — หากเครื่องวัดมีค่ากระแสไหล (> 0 A) ให้สรุปทันทีว่า **มิเตอร์ชำรุด (หมุนติดขัด)**
- **แป้นไม้เก่า**: จัดเป็น **ชำรุด (แป้นชำรุด)** → เปลี่ยนเป็นแป้นพลาสติก (`M2`/`M4`) พร้อมออกใบขออนุมัติ **`มต.ตม.4 ป.58`**

---

## 4. Leonardo (`pea_office_bot_v3.py`) CLI Commands
- ล็อกอินเก็บ Session ครั้งแรก: `python pea_office_bot_v3.py --mode login`
- ดูดรูป MRM 5.1 ขึ้น Drive: `python pea_office_bot_v3.py --mode 5`
- ดึงรายงาน IM01 (2 เดือน): `python pea_office_bot_v3.py --mode 3 --months 2`
- ปิดงาน SCS (หยุดรอผู้ใช้ยืนยันทุกใบ): `python pea_office_bot_v3.py --mode 4`
