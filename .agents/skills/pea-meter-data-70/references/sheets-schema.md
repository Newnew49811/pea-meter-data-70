# โครงสร้าง Google Sheets (5 ชีต) และ Script Properties — `pea-meter-data-70`

เขตเวลามาตรฐาน: **`Asia/Bangkok`** (`yyyy-MM-dd HH:mm:ss`)

## 1. โครงสร้างชีตทั้ง 5 ชีต

| ลำดับ | ชื่อชีต | ช่วงคอลัมน์ | รายการหัวคอลัมน์ |
| :--- | :--- | :--- | :--- |
| 1 | `Users` | A–E | `Username \| Password \| FullName \| Position \| Role` |
| 2 | `History` | A–R | `Timestamp \| Username \| SignerName \| PEAMeter \| SixDigit \| CA \| Installation \| CustomerName \| Address \| Product \| AmpSize \| Phase \| Wire \| Volt \| DefectReason \| PdfUrl \| TelegramStatus \| SyncStatus` |
| 3 | `InspectionResults` | A–J | `Timestamp \| CA \| PEAMeter \| SixDigit \| Installation \| CustomerName \| Status \| Remark \| Source \| SyncedAt` |
| 4 | `PendingTasks` | A–K | `TaskID \| CA \| PEAMeter \| SixDigit \| CustomerName \| Address \| DefectReason \| Status \| UpdatedAt \| Detail \| NotifiedAt` |
| 5 | `Logs` | A–E | `Timestamp \| Level \| FunctionName \| Message \| Detail` |

## 2. Script Properties (Google Apps Script)

ตั้งค่าที่ **Project Settings > Script Properties**:
- `SPREADSHEET_ID`: รหัส Spreadsheet (เว้นว่างได้ถ้าผูก Script กับชีตโดยตรง)
- `PDF_FOLDER_ID`: รหัสโฟลเดอร์ Google Drive สำหรับเก็บไฟล์ PDF ใบขออนุมัติ
- `TELEGRAM_BOT_TOKEN`: Token จาก `@BotFather`
- `TELEGRAM_CHAT_ID`: Chat ID / Group ID เป้าหมาย
- `SYNC_API_TOKEN`: รหัสลับที่ใช้ตรวจสอบคำขอ `doPost()` จาก `mrm_bot.py` (ต้องตรงกับ `GAS_SYNC_TOKEN` ใน `.env`)
- `PASSWORD_SALT`: ค่า Salt สำหรับแฮชรหัสผ่าน SHA-256 ในชีต `Users`

## 3. ฟังก์ชันหลักใน `Code.gs`
- `setupSpreadsheet()` — สร้างชีตทั้ง 5 ชีตพร้อมหัวตารางและฟอร์แมตข้อความ (`@`) ในคลิกเดียว
- `createUser(username, plainPassword, fullName, position, role)` — เพิ่มผู้ใช้งานพร้อมแฮชรหัสผ่านอัตโนมัติ
- `hashAllPlaintextPasswords()` — แปลงรหัสผ่าน Plaintext ที่มีอยู่ในชีต `Users` ให้เป็น `sha256:...`
- `syncPendingTasksWithInspectionResults()` — ซิงก์สถานะงานค้างจาก `InspectionResults` เข้า `PendingTasks`
- `sendDailyPendingSummaryToTelegram()` — ส่งสรุปงานค้างรายวันเข้า Telegram
- `installDailyTriggers()` — ตั้ง Trigger อัตโนมัติรายวัน (ซิงก์ 08:00 / แจ้ง Telegram 08:30 ตามเวลา `Asia/Bangkok`)
