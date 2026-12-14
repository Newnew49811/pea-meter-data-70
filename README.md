# PEA Year 70 Meter Data Automation (`/home/antigravity/pea-mrm-automation/`)

ระบบอัตโนมัติครบวงจรสำหรับงานตรวจสอบมิเตอร์และระบบ กฟภ. ปี 70 ภายใต้เขตเวลา **`Asia/Bangkok`** และภาษาไทยสมบูรณ์ ครอบคลุมครบทั้ง 3 เว็บไซต์ (**UCUBE → MRM → SCS**), **Google Sheets & Apps Script (4 โมดูล + Web App)**, **Telegram Bot** และ **Antigravity Skills (`pea-meter-data-70` + `pea-swarm` + `meter-automation-toolkit`)**

---

## โครงสร้างโปรเจกต์ทั้งหมด

```text
pea-mrm-automation/
├── AGENTS.md                                  # กติกากลางและกติกาเหล็กปี 70 ประจำโปรเจกต์
├── .gitignore                                 # ป้องกันการ commit .env, browser_session, ไฟล์ข้อมูล
├── README.md                                  # คู่มือติดตั้งและใช้งาน (ไฟล์นี้)
├── .agents/
│   └── skills/
│       ├── pea-meter-data-70/                 # สกิล SOP ครบทั้ง 3 ระบบ + สคริปต์ + references
│       ├── pea-swarm/                         # สกิลประสานงาน 4 Agent แบบขนาน (/swarm)
│       └── meter-automation-toolkit/          # สกิลวิศวกรรม (Playwright/Debugging/Excel/Validator) จาก GitHub Skills
├── python_bot/                                # ส่วนรันบนคอมพิวเตอร์สำนักงาน (Python + Playwright)
│   ├── setup_office_pc.bat                    # ติดตั้ง .venv + Playwright + .env ใน 1 คลิก (Windows)
│   ├── run_office_menu.bat                    # เปิดเมนูสั่งงานภาษาไทยใน 1 คลิก (Windows)
│   ├── run_monthly_pipeline.py                # ศูนย์ควบคุมหลัก (เมนู 0–7, Health Check, Pull SCS Queue)
│   ├── ucube_bot.py                           # ขั้นที่ 1: ดึงรายการผิดปกติ UCUBE -> สร้าง data/input_ca.xlsx
│   ├── mrm_bot.py                             # ขั้นที่ 2: ค้นหาข้อมูลมิเตอร์ราย CA บน MRM -> Excel/Sheets/TG
│   ├── scs_bot.py                             # ขั้นที่ 3–4: ดึงใบสั่งงาน SCS / เตรียมปิดงาน (หยุดรอยืนยันทุกใบ)
│   ├── create_sample_excel.py                 # สร้างไฟล์ต้นแบบ data/input_ca.xlsx
│   ├── ucube_selectors.json                   # Selector ของ https://ucube.pea.co.th
│   ├── selectors_config.json                  # Selector ของ https://mrm.pea.co.th
│   ├── scs_selectors.json                     # Selector ของ https://scs.pea.co.th
│   ├── requirements.txt                       # แพ็กเกจ Python ที่ต้องใช้
│   └── .env.example                           # ต้นแบบการตั้งค่า (ห้ามใส่ Username/Password กฟภ.)
└── gas/                                       # ส่วน Google Sheets + Google Apps Script Web App
    ├── appsscript.json                        # Manifest (timeZone: Asia/Bangkok + OAuth scopes)
    ├── Code.gs                                # Core, setupSpreadsheet(), Auth SHA-256, doGet/doPost Router
    ├── AgentBotManager.gs                     # Health Check และรอบประสานงานประจำวัน
    ├── ApprovalPdfService.gs                  # ออก PDF กันซ้ำคอลัมน์ C + ล็อกคอลัมน์รูปภาพ G, H, I
    ├── ScsQueueBridge.gs                      # ส่งคิว SCS & ลงผลปิดงานคอลัมน์ N ([SCS:]) กันซ้ำ
    └── Index.html                             # หน้า Web App ภาษาไทยรองรับมือถือ
```

---

## ขั้นตอนเริ่มใช้งานจริง (Quick Start)

### ขั้นที่ 1: ติดตั้งฝั่ง Google Sheets & Apps Script (`gas/`)
1. เปิด Google Spreadsheet งานมิเตอร์ปี 70 → **Extensions > Apps Script**
2. เปิดแสดง `appsscript.json` ใน **Project Settings** แล้วคัดลอกไฟล์ใน `gas/` ทั้ง 6 ไฟล์ลงไป (`appsscript.json`, `Code.gs`, `AgentBotManager.gs`, `ApprovalPdfService.gs`, `ScsQueueBridge.gs` และไฟล์ HTML ชื่อ `Index` จาก `Index.html`)
3. ตั้งค่า **Project Settings > Script Properties**:
   - `SPREADSHEET_ID` *(เว้นว่างได้หากผูกกับชีตโดยตรง)*
   - `PDF_FOLDER_ID` *(ID โฟลเดอร์ Google Drive เก็บใบขออนุมัติ PDF)*
   - `TELEGRAM_BOT_TOKEN` และ `TELEGRAM_CHAT_ID`
   - `SYNC_API_TOKEN` *(ตั้งให้ตรงกับ `GAS_SYNC_TOKEN` ใน `.env`)*
   - `PASSWORD_SALT` *(ข้อความสุ่มยาวๆ สำหรับแฮชรหัสผ่าน)*
4. รัน `setupSpreadsheet()` 1 ครั้ง → เพิ่มผู้ใช้ด้วย `createUser(...)` → กด **Deploy > New deployment > Web app** → คัดลอก **Web App URL**
5. รัน `installDailyTriggers()` เพื่อเปิดซิงก์และส่งสรุปงานค้างรายวันทาง Telegram เวลา 08:00 / 08:30 น. (`Asia/Bangkok`)

### ขั้นที่ 2: ติดตั้งฝั่งคอมพิวเตอร์สำนักงาน (`python_bot/`)
1. นำโฟลเดอร์ `pea-mrm-automation` ไปวางบนคอมพิวเตอร์สำนักงาน (Windows)
2. เข้าโฟลเดอร์ `python_bot` แล้วดับเบิลคลิก **`setup_office_pc.bat`** (จะสร้าง `.venv`, ติดตั้งแพ็กเกจ + Chromium, สร้าง `.env` และรัน Health Check ให้อัตโนมัติ)
3. เปิดไฟล์ `python_bot/.env` เพื่อกรอก `GAS_WEBHOOK_URL`, `GAS_SYNC_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` และตั้ง `GAS_SYNC_ENABLED=true` / `TELEGRAM_ENABLED=true` ตามต้องการ
4. ดับเบิลคลิก **`run_office_menu.bat`**:
   - ครั้งแรกเลือกเมนู **`[7]`** ตรวจความพร้อมระบบ และเมนู **`[6]`** สแกน Selector (`--inspect`) ของ `ucube`, `mrm`, `scs`
   - รอบงานประจำเดือนเลือกเมนู **`[3]`** (รันต่อเนื่อง UCUBE → MRM → ออก PDF กันซ้ำ) และเมนู **`[5]`** (ดึงคิวจาก Sheets & เตรียมปิดใบสั่งงาน SCS แบบหยุดรอผู้ใช้กดปิดจริงทุกใบ)

---

## กติกาเหล็กที่บังคับใช้อย่างเข้มงวด
- ห้ามเขียนทับคอลัมน์รูปภาพ `G`, `H`, `I` ในแท็บ `ข้อมูลมิเตอร์`
- กันทำงานซ้ำ: ข้าม PDF หากคอลัมน์ `C` มี `"ออกใบขออนุมัติแล้ว"` และข้าม SCS หากคอลัมน์ `N` มี `"[SCS:"`
- คงเลข `0` นำหน้า (`CA`, รหัส 6 หลัก, เลข `PEA`, `Installation`, `TicketID`) เป็น `String / @` เสมอ
- ใช้ Chromium `headless=False` + `browser_session`, ผู้ใช้ Login ด้วยตนเองทุกครั้ง, ห้ามข้าม CAPTCHA, Delay `>= 1.0` วินาที และห้ามกดปิดงาน SCS จริงอัตโนมัติ

---

## เว็บเบราว์เซอร์ Mobile Agent (`web_agent/`) — MRM 06/07/09 • AI วิเคราะห์ • หมุดเทพๆ • SCS

ส่วนเสริมสำหรับสั่งงานและตัดสินใจผ่าน **เว็บเบราว์เซอร์บนโทรศัพท์มือถือ (PWA)** ครบทั้งโฟลว์:
1. **MRM IM01 Agent (`python_bot/mrm_im01_agent.py` + `mobile_agent_bridge.py`):** ดึงรายงานมิเตอร์ผิดปกติรหัส **`06`, `07`, `09`** (ผิดปกติ **`1`, `2`, `3` เดือน**) พร้อมข้อมูล 6 หมวด (ข้อมูลผู้ใช้ไฟ, สถิติย้อนหลัง 3 เดือน, ข้อมูลมิเตอร์, รูปถ่ายหน้ามิเตอร์, สาเหตุความผิดปกติ, พิกัด `lat/long`)
2. **AI Meter Analyzer Agent (`python_bot/ai_meter_analyzer.py` + `web_agent/src/services/aiAgentAnalyzer.ts`):** วิเคราะห์เบื้องต้นจากสถิติ 3 เดือน + รูปหน้ามิเตอร์ + รหัส 06/07/09 (รองรับทั้ง Rule-Based ในตัวและ Gemini Vision API เมื่อตั้งค่าคีย์เอง) แล้วส่งให้ผู้ใช้ตัดสินใจ 3 ทางเลือก:
   - **ปกติ** → ส่งเข้าคิว **SCS Agent** เตรียมปิดใบงานใน `scs.pea.co.th`
   - **ชำรุด** → สร้าง **ใบสับเปลี่ยนมิเตอร์ชำรุด (PDF / พิมพ์จากมือถือ)** + ส่งเข้าคิว **SCS Agent**
   - **ออกไปตรวจสอบหน้างาน** → ปักหมุดลงแผนที่ **หมุดเทพๆ (MAP)** (Leaflet ถนน/ดาวเทียม + นำทาง Google Maps + ส่งออก KML + ซิงก์แท็บ `FieldMapPins` สำหรับ AppSheet Map View)
3. **บันทึกผลตรวจสอบหน้างาน (Web Browser / AppSheet) → อัปเดต Google Sheets:** รองรับบันทึกผลผ่านฟอร์มบนเว็บเบราว์เซอร์มือถือหรือผ่าน AppSheet โดยซิงก์อัปเดตเข้า `AgentCases`, `FieldMapPins`, `InspectionResults`, `PendingTasks` และแท็บ `ข้อมูลมิเตอร์` (ไม่ทับคอลัมน์รูปภาพ `G`, `H`, `I`)

### วิธีเริ่มใช้งาน Mobile Web Agent
1. คัดลอกไฟล์ `gas/MobileAgentApi.gs` เพิ่มลงในโปรเจกต์ Google Apps Script (พร้อมอัปเดต `gas/Code.gs`) → รัน `setupSpreadsheet()` 1 ครั้ง → Deploy Web App
2. บนคอมพิวเตอร์สำนักงาน รันสะพานเชื่อมคำสั่งจากมือถือ:
   ```powershell
   cd python_bot
   python mobile_agent_bridge.py
   ```
3. รันหรือ Deploy เว็บเบราว์เซอร์มือถือ `web_agent/`:
   ```bash
   cd web_agent
   npm install
   npm run build   # นำโฟลเดอร์ dist/ ไปขึ้น Firebase Hosting / Cloudflare Pages / Netlify หรือรัน npm run dev
   ```
4. เปิด URL บนเบราว์เซอร์โทรศัพท์มือถือ → เข้าแท็บ **ตั้งค่า** กรอก `GAS Web App URL` และ `SYNC_API_TOKEN` (สามารถทดลองใช้งานในโหมด Demo หรือนำเข้าไฟล์ IM01 `.xlsx`/`.csv` ได้ทันทีแม้ยังไม่เชื่อมต่อ GAS)

