# กติกากลางและบทเรียนที่บันทึกไว้ — งานข้อมูลมิเตอร์ กฟภ. ปี 70 (`pea-mrm-automation`)

## 1. สภาพแวดล้อมการทำงาน (Cloud vs คอมพิวเตอร์สำนักงาน)
- ก่อนรันคำสั่งติดตั้งบนเครื่อง (เช่น `npx skills ...`, `pip install ...`) หรือรัน Playwright เข้าเว็บ กฟภ. ให้ตรวจสอบก่อนเสมอว่าเซสชันปัจจุบันอยู่ที่ **คอมพิวเตอร์สำนักงาน (Remote Control / Desktop App)** หรืออยู่ที่ **คลาวด์ (Remote Conversations)**
- งานเข้าเว็บ กฟภ. (`ucube.pea.co.th`, `mrm.pea.co.th`, `scs.pea.co.th`) ต้องรันบน **คอมพิวเตอร์สำนักงาน** เท่านั้น เพื่อให้ผู้ใช้ Login เองและเข้าถึงเครือข่าย/เบราว์เซอร์บนเครื่องได้

## 2. กติกาเหล็กที่ห้ามละเมิดทุกกรณี (PEA Year 70 Iron Rules)
1. **ห้ามเขียนทับคอลัมน์รูปภาพ `G`, `H`, `I`** ในแท็บ `ข้อมูลมิเตอร์` (`ข้อมูลมิเตอร์ งานปี 70 (ใหม่)` / `งานตรวจสอบมิเตอร์ชำรุดปี 70`)
2. **ห้ามฮาร์ดโค้ดข้อมูลลับ:** ห้ามเก็บ `Username`, `Password`, `Token`, `Spreadsheet ID`, `Chat ID` ในโค้ดหรือ Git ให้ใช้ `.env` (ฝั่ง Python) หรือ `PropertiesService` (ฝั่ง Google Apps Script) เท่านั้น
3. **ป้องกันการทำงานซ้ำ (Idempotency):**
   - ข้ามการออกใบขออนุมัติ PDF หากคอลัมน์ `C` มีข้อความ `"ออกใบขออนุมัติแล้ว"`
   - ข้ามการลงผล/ปิดงาน SCS หากคอลัมน์ `N` มีข้อความ `"[SCS:"`
4. **คงเลข `0` นำหน้าเสมอ:** จัดเก็บ `CA`, รหัส 6 หลัก (`SixDigit`), เลข `PEA` (`PEAMeter`), `Installation`, และ `TicketID` เป็น `String` (ฟอร์แมต Text `@` ใน Excel/Sheets) ทุกครั้ง
5. **Browser Automation (Playwright + Chromium):**
   - ใช้ `headless=False` (เห็นหน้าต่างจริง) และ Persistent Browser Context (`browser_session`) เสมอ
   - ผู้ใช้เป็นผู้ Login ด้วยตนเองทุกครั้ง (ห้ามเก็บหรือกรอกรหัสผ่านอัตโนมัติ)
   - ห้ามหลบ CAPTCHA หรือข้ามระบบรักษาความปลอดภัย หาก Session หมดอายุหรือพบ CAPTCHA ให้หยุดรอผู้ใช้จัดการเองอย่างปลอดภัย
   - ต้องมี Timeout ทุกขั้นตอนสำคัญ และหน่วงเวลาอย่างน้อย **1 วินาที** ระหว่างการค้นหาแต่ละรายการ/เปลี่ยนหน้า
6. **ห้ามกดปิดงาน/อนุมัติจริงอัตโนมัติ:** ในระบบ `scs.pea.co.th` (`scs_bot.py` / `scs_auto_agent.py`) ต้องหยุดรอผู้ใช้ตรวจและกดปุ่มยืนยันปิดใบสั่งงานจริงด้วยตนเองทุกใบ
7. **เขตเวลาและภาษา:** ใช้เขตเวลา `Asia/Bangkok` และแสดงผล/รายงานเป็นภาษาไทยสมบูรณ์

## 3. โครงสร้างระบบและสกิลที่ใช้งานร่วมกัน
- **สกิลปฏิบัติงานรายระบบ:** `pea-meter-data-70` (ครอบคลุม `ucube.pea.co.th` → `mrm.pea.co.th` หน้า 5.1 / รายงาน IM01 รหัส 06/07/09 → `scs.pea.co.th` + Google Sheets + Telegram)
- **สกิลประสานงานหลาย Agent:** `pea-swarm` (เรียกด้วย `/swarm` เพื่อแบ่งงานขนาน 4 บทบาท: MRM Agent, GAS & Sheets Agent, SCS Agent, QA & Guardrail Agent)
- **สกิลวิศวกรรมและตรวจรับคุณภาพ:** `meter-automation-toolkit` (คัดสรรจาก GitHub Skills: Resilient Playwright Locators, 4-Phase Root-Cause Debugging 5 ชั้น, Safe Excel Guardrails และสคริปต์ `validate_meter_excel.py`)
- **ไฟล์ GAS หลักของงานปี 70:** `Code.gs`, `AgentBotManager.gs`, `ApprovalPdfService.gs`, `ScsQueueBridge.gs`, `Index.html`
