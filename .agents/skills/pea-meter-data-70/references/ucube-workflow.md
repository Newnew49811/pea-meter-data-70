# คู่มือปฏิบัติงานระบบ UCUBE (`https://ucube.pea.co.th`)

ใช้สำหรับขั้นตอนที่ 1 ของรอบงานประจำเดือน: **ตรวจสอบรายการมิเตอร์ผิดปกติ / หน่วยผิดปกติ** → **ส่งออกไฟล์ Excel และสร้างไฟล์ `data/input_ca.xlsx` เพื่อส่งต่อไปค้นหาใน MRM (`https://mrm.pea.co.th`)** → **ซิงก์เข้า Google Sheets และแจ้งเตือน Telegram**

---

## 1. กติกาความปลอดภัยเฉพาะ UCUBE
- เปิด `https://ucube.pea.co.th` ด้วย Chromium แบบเห็นหน้าต่าง (`headless=False`) และใช้ Persistent Context (`browser_session`)
- ผู้ใช้เป็นผู้ Login ด้วยตนเองเสมอ (ห้ามเก็บ/กรอก Username หรือ Password และห้ามข้าม CAPTCHA)
- มี Timeout ในทุกขั้นตอน และหน่วงเวลาการเปลี่ยนหน้า/อ่านข้อมูลอย่างน้อย **1 วินาที** (`SEARCH_DELAY_SECONDS >= 1.0`)
- คอลัมน์รหัส (`CA`, `PEAMeter`, `SixDigit`, `Installation`) ต้องบันทึกเป็นข้อความ (`Text / @`) เพื่อไม่ให้เลข `0` นำหน้าสูญหาย

---

## 2. ขั้นตอนการเตรียม Selector ครั้งแรก (`--inspect`)
```bash
python scripts/ucube_bot.py --inspect
```
1. Login เข้า `https://ucube.pea.co.th` ด้วยตนเอง
2. เปิดไปที่หน้าเมนู **รายการมิเตอร์ผิดปกติ / หน่วยผิดปกติประจำเดือน** (และกดกรองรอบบิล/เดือนที่ต้องการให้ตารางแสดงผล)
3. กลับมาที่ Terminal แล้วกด `Enter` เพื่อให้บอทพิมพ์ `id`, `class`, หัวตาราง และปุ่มเปลี่ยนหน้า (Next)
4. นำค่าที่ได้ไปปรับใน [ucube_selectors.json](../resources/ucube_selectors.json) หากแตกต่างจากค่าเริ่มต้น

---

## 3. ขั้นตอนรันงานประจำเดือน (2 โหมด)

### โหมด A: ดึงรายการจากตารางหน้าเว็บ UCUBE โดยตรง (แนะนำ)
```bash
python scripts/ucube_bot.py --mode scrape
```
1. เปิด `https://ucube.pea.co.th` → ผู้ใช้ Login เอง → เปิดหน้ารายการมิเตอร์/หน่วยผิดปกติและเลือกตัวกรองประจำเดือน → กด `Enter`
2. บอทอ่านตารางผลลัพธ์ทีละหน้า (รองรับปุ่มหน้าถัดไปอัตโนมัติพร้อมหน่วงเวลา `>= 1s` ต่อหน้า และตรวจสอบ Session หมดอายุ/CAPTCHA ทุกหน้า)
3. บันทึกไฟล์ผลลัพธ์เต็มลง `output/ucube_anomalies_YYYYMMDD_HHMMSS.xlsx`
4. **ส่งต่ออัตโนมัติไป MRM:** สร้าง/อัปเดตไฟล์ `data/input_ca.xlsx` (คอลัมน์ `CA` ไม่ซ้ำ พร้อม `PEAMeter`, `SixDigit`, `AnomalyReason`) เพื่อให้รัน `python scripts/mrm_bot.py` ต่อได้ทันที
5. หากเปิด `GAS_SYNC_ENABLED=true` จะซิงก์รายการเข้าชีต `InspectionResults` และอัปเดต `PendingTasks`
6. หากเปิด `TELEGRAM_ENABLED=true` จะส่งข้อความสรุปภาษาไทย (`Asia/Bangkok`) พร้อมไฟล์ Excel เข้า Telegram

### โหมด B: แปลงไฟล์ Excel/CSV ที่ Export จาก UCUBE ด้วยตนเอง
กรณีหน้าเว็บ UCUBE มีปุ่ม Export Excel อยู่แล้วและผู้ใช้กดดาวน์โหลดมาเอง สามารถสั่งแปลงเพื่อส่งต่อเข้า MRM + Google Sheets + Telegram ได้ทันที:
```bash
python scripts/ucube_bot.py --mode import-file --source path/to/ucube_export.xlsx
```

---

## 4. ขั้นตอนถัดไปในรอบประจำเดือน
เมื่อได้ไฟล์ `data/input_ca.xlsx` จาก UCUBE แล้ว ให้รันขั้นตอน MRM ต่อทันที:
```bash
python scripts/mrm_bot.py
```
