# Systematic Root-Cause Debugging for 5-Layer Meter Automation

> ดัดแปลงจาก `obra/superpowers` (`systematic-debugging` และ `verification-before-completion`)

## กฎเหล็กของการดีบัก

```text
NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST
```

ห้ามรีบแก้โค้ดจากความรู้สึก ห้ามเพิ่ม `try/except: pass` กลบ Error และห้ามแก้หลายจุดพร้อมกันโดยไม่รู้ว่าต้นตออยู่ที่ชั้นไหน

---

## แผนผัง 5 ชั้นของระบบมิเตอร์อัตโนมัติ (Multi-Component Boundary Map)

เมื่อเกิดปัญหา ให้ไล่ตรวจข้อมูล **ขาเข้า (In) → ขาออก (Out)** ที่แต่ละรอยต่อก่อนเสมอ:

| ชั้น (Layer) | ระบบ / ไฟล์หลัก | จุดตรวจรอยต่อ (Boundary Evidence) | อาการพบบ่อย |
|---|---|---|---|
| **L1: Web Portal** | `ucube.pea.co.th`, `mrm.pea.co.th`, `scs.pea.co.th` | URL ปัจจุบัน, HTTP status ใน Network/Trace, Screenshot | Session หมดอายุ, เปลี่ยน DOM/iframe, เซิร์ฟเวอร์ช้า |
| **L2: Bot Script** | `ucube_bot.py`, `mrm_bot.py`, `scs_bot.py`, `scs_auto_agent.py` | Selector config, CA input (`repr(ca)`), stdout/log, `trace.zip` | Selector ไม่ตรง, Strict mode เจอหลายปุ่ม, Timeout สั้นเกินไป |
| **L3: Excel Store** | `input_ca.xlsx`, `mrm_results_*.xlsx`, `scs_*.xlsx` | รัน `validate_meter_excel.py`, ตรวจ type (`str` vs `int/float`), sheet names | เลข `0` นำหน้าหาย, `.0` ท้ายรหัส, ไฟล์เปิดค้างใน Excel (`PermissionError`) |
| **L4: Sync Bridge** | `GAS_WEBHOOK_URL`, `GAS_SYNC_TOKEN`, `Code.gs`, `ScsQueueBridge.gs`, Firebase Functions | JSON payload ที่ส่งออก, HTTP response code + body, GAS Execution Log | Token/URL ผิด, Payload key ไม่ตรงกับ `doPost(e)`, Quota/Timeout |
| **L5: Output & Notify** | Google Sheets (5 ชีตมาตรฐาน / ชีตปี 70), `ApprovalPdfService.gs`, Telegram Bot | แถวที่อัปเดตจริง, คอลัมน์ `C`/`G`/`H`/`I`/`N`, `Logs` tab (`Asia/Bangkok`), Telegram API response | เขียนผิดคอลัมน์, ซ้ำแถวเพราะไม่เช็ค Idempotency, Telegram file/chat_id error |

---

## ขั้นตอน 4 ระยะ (ห้ามข้ามขั้น)

### Phase 1: Root Cause Investigation (หาหลักฐานจริง)
1. **อ่าน Error & Stack Trace ให้ครบทุกบรรทัด:** จดชื่อไฟล์, บรรทัด, ประเภท Exception และข้อความจริง
2. **ย่อปัญหาให้เล็กที่สุด (Minimal Repro):** ทดสอบกับ **CA เดียว** ที่พัง แทนการรันทั้ง 100 รายการ
3. **ตรวจความเปลี่ยนแปลงล่าสุด:** เช็ค `git diff`, `git log -n 5`, ไฟล์ `.env` (ตรวจเฉพาะชื่อคีย์ ห้ามพิมพ์ค่าความลับ), และไฟล์ `*_selectors.json`
4. **วาง Diagnostic Log ที่รอยต่อ (Boundary Instrumentation):**
   - **ตัวอย่างรอยต่อ L2 → L3:** พิมพ์ `repr(ca), type(ca)` เพื่อดูว่ามีช่องว่าง, newline, หรือกลายเป็น float หรือไม่
   - **ตัวอย่างรอยต่อ L2 → L4 (Python → GAS):** Log สรุปโครงสร้าง JSON (ชื่อคีย์, จำนวนรายการ, HTTP status, Response text — **ห้าม log `GAS_SYNC_TOKEN` หรือรหัสผ่าน**)

### Phase 2: Pattern Analysis (เปรียบเทียบเคสผ่าน vs เคสพัง)
- นำ CA ที่ทำงานสำเร็จ 1 ตัว มาเทียบกับ CA ที่พัง 1 ตัว:
  - ต่างกันที่ความยาวรหัสหรือเลข `0` นำหน้าหรือไม่?
  - ต่างกันที่ข้อมูลหน้าเว็บมีตารางว่าง / หลายหน้า / popup แจ้งเตือนหรือไม่?
  - ต่างกันที่แถวใน Google Sheets มี `"[SCS:"` หรือ `"ออกใบขออนุมัติแล้ว"` อยู่แล้วหรือไม่?

### Phase 3: Hypothesis & Single-Variable Test
- เขียนสมมติฐานให้ชัดเจนก่อนลงมือแก้:
  > *"คาดว่า `mrm_bot.py` ได้ `NOT_FOUND` เพราะตารางผลลัพธ์ยังโหลด Ajax ไม่เสร็จตอนอ่านข้อความ — จะทดสอบโดยเพิ่ม `expect_response` ก่อนอ่านตารางกับ CA `0200xxxxxx` 1 รายการ"*
- แก้ทีละ **1 จุด** แล้วทดสอบซ้ำทันที
- **กฎ 3 ครั้ง (3-Strike Rule):** หากลองแก้ไป **3 ครั้งแล้วยังไม่หาย** ให้หยุดแก้ทันที แล้วถอยกลับมาทบทวนสมมติฐานและสถาปัตยกรรมใหม่ (เช่น หน้าเว็บเปลี่ยน Flow หรือเปลี่ยน API endpoint จริงๆ)

### Phase 4: Fix, Guard & Fresh Verification
1. แก้ไขที่ต้นตอ (Root Cause) ไม่ใช่แค่เพิ่ม delay มั่วๆ หรือซ่อน error
2. เพิ่ม Guard ป้องกันเกิดซ้ำ (เช่น ตรวจ Schema, บันทึก Checkpoint, ตรวจ Idempotency)
3. รันการตรวจสอบจริงหลังแก้ครั้งสุดท้ายและเก็บหลักฐาน (stdout / exit code / ผล `validate_meter_excel.py`) ก่อนรายงานผู้ใช้

---

## สัญญาณอันตรายที่ต้องหยุดตัวเองทันที (Red Flags)
- กำลังจะพิมพ์คำว่า *"น่าจะหายแล้ว"*, *"ควรจะผ่าน"*, *"ลองเพิ่ม sleep เป็น 10 วิ"* โดยยังไม่มีหลักฐาน
- กำลังจะแก้ไขไฟล์พร้อมกันหลายชั้น (Python + GAS + Sheets) ในครั้งเดียวโดยไม่แยกทดสอบทีละชั้น
- รายงานว่าเสร็จแล้วโดยอ้างอิงผลรันเก่าก่อนการแก้โค้ดครั้งล่าสุด
