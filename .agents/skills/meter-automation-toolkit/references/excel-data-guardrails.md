# Safe Excel Data Engineering Guardrails (Meter Project)

> ดัดแปลงจาก `anthropics/skills` (`xlsx`) ให้สอดคล้องกับกติการักษาข้อมูลมิเตอร์ กฟภ. ปี 70

---

## 1. การรักษาเลข `0` นำหน้า (Zero-Loss ID Preservation)

รหัสสำคัญในโปรเจ็คมิเตอร์ต้องเก็บเป็น **ข้อความ (`String` / `@`)** เสมอ:
- `CA` (หมายเลขผู้ใช้ไฟฟ้า)
- `SixDigit` (รหัส 6 หลัก)
- `PEAMeter` (เลขที่มิเตอร์ กฟภ.)
- `Installation` (หมายเลขติดตั้ง)
- `TicketID` (เลขที่ใบสั่งงาน SCS)

### อ่านด้วย `pandas` อย่างปลอดภัย
```python
import pandas as pd

ID_COLS = ["CA", "SixDigit", "PEAMeter", "Installation", "TicketID"]
df = pd.read_excel("data/input_ca.xlsx", dtype=str, keep_default_na=False)
for col in ID_COLS:
    if col in df.columns:
        df[col] = df[col].str.strip()
```
*(หากไมระบุ `dtype=str`, pandas จะแปลง `0200123456` เป็น `200123456` หรือ `200123456.0` ทันที!)*

### เขียนด้วย `openpyxl` อย่างปลอดภัย
```python
from openpyxl import Workbook

wb = Workbook()
ws = wb.active
ws.title = "Results"

headers = ["CA", "PEAMeter", "UnitDiff", "Status", "UpdatedAt"]
ws.append(headers)

id_col_indices = {1, 2}  # คอลัมน์ CA และ PEAMeter (1-indexed)

def append_meter_row(ws, row_values):
    ws.append(row_values)
    r = ws.max_row
    for c_idx in id_col_indices:
        cell = ws.cell(row=r, column=c_idx)
        cell.value = "" if cell.value is None else str(cell.value).strip()
        cell.number_format = "@"  # บังคับ Text format ใน Excel
```

---

## 2. กับดัก `openpyxl` ที่พบบ่อยและวิธีเลี่ยง

1. **ห้ามโหลด `data_only=True` แล้วเซฟทับ:**
   - `load_workbook(path, data_only=True)` จะอ่านเฉพาะค่าที่คำนวณไว้แล้วและ **ลบสูตรทั้งหมดออก** หากเผลอ `.save(path)` สูตรในชีต `Summary` จะหายถาวร
   - ถ้าต้องการทั้งสูตรและค่าคำนวณ ต้องโหลดแยก 2 รอบ (รอบอ่านค่าใช้ `data_only=True` แบบ read-only, รอบแก้ไขใช้ค่าเริ่มต้น `data_only=False`)
2. **สูตรที่เขียนใหม่ยังไม่มี Cached Value:**
   - `openpyxl` เขียนเฉพาะข้อความสูตร (เช่น `=COUNTIF(Results!D:D,"FOUND")`) โดยไม่คำนวณผลลัพธ์ล่วงหน้า ทำให้เครื่องมือที่อ่าน `data_only=True` จะได้ `None` จนกว่า Excel หรือ LibreOffice จะเปิดคำนวณใหม่
3. **เลือกใช้สูตร Excel 2007+ ที่เสถียรทุกเครื่อง:**
   - **ใช้ได้ปลอดภัย:** `SUM`, `SUMIFS`, `COUNTIF`, `COUNTIFS`, `AVERAGE`, `INDEX`, `MATCH`, `IFERROR`, `SUMPRODUCT`
   - **ฟังก์ชันหลังปี 2007 ที่ต้องใส่ prefix `_xlfn.` เมื่อเขียนผ่าน `openpyxl`:** `_xlfn.IFS`, `_xlfn.SWITCH`, `_xlfn.MAXIFS`, `_xlfn.MINIFS`, `_xlfn.TEXTJOIN`, `_xlfn.CONCAT`
   - **ห้ามใช้ในไฟล์ที่สร้างอัตโนมัติ:** `XLOOKUP`, `XMATCH`, `FILTER`, `UNIQUE`, `SORT`, `SEQUENCE` (เกิด `#NAME?` หรือ spill error บน Excel รุ่นเก่าและ LibreOffice ให้ sort/filter/deduplicate ด้วย Python ก่อนเขียนแทน)
4. **ชื่อชีตที่มีช่องว่างต้องครอบด้วย Single Quote:**
   - ตัวอย่าง: `='ข้อมูลมิเตอร์ ปี 70'!$A$2:$A$500` (ถ้าไม่ใส่ `'` จะขึ้น `#VALUE!`)
5. **Merged Cells (`MergedCell`):**
   - เขียนค่าได้เฉพาะเซลล์มุมซ้ายบนของช่วงที่ Merge เท่านั้น เซลล์อื่นเป็น read-only
6. **กำหนด `number_format` ทุกคอลัมน์ตัวเลขและวันที่:**
   - วันที่เวลาไทย (`Asia/Bangkok`): `yyyy-mm-dd hh:mm:ss`
   - หน่วยไฟฟ้า/จำนวนเงิน: `#,##0.00`
   - จำนวนนับ: `#,##0`
   - เปอร์เซ็นต์: `0.0%`

---

## 3. Atomic Checkpointing ระหว่างบอททำงาน

การรัน MRM / UCUBE หลายร้อย CA มีโอกาสที่เน็ตสำนักงานหลุดหรือ Session หมดอายุกลางทาง:
- เขียนไฟล์ลง path ชั่วคราวก่อน (`output/.tmp_mrm_results.xlsx`) แล้วค่อย `os.replace(tmp_path, final_path)` เพื่อให้ไฟล์ผลลัพธ์ไม่เสียหาย (corrupt zip) แม้โปรแกรมถูกปิดกะทันหัน
- เมื่อรันซ้ำ สามารถอ่าน CA ที่สถานะเป็น `FOUND` / `CONFIRMED_CLOSED_BY_USER` จากไฟล์เดิมเพื่อ **Resume** ข้ามรายการที่สำเร็จแล้วได้โดยไม่ซ้ำซ้อน

---

## 4. เกณฑ์ตรวจรับไฟล์ Excel ก่อนส่งต่อ (Validation Checklist)

รันสคริปต์ตรวจสอบก่อนทุกครั้งที่จบรอบงานหรือแก้ไขโค้ดสร้าง Excel:
```bash
python scripts/validate_meter_excel.py output/mrm_results_2026-12.xlsx
```
ตรวจยืนยันว่า:
- `status == "ok"` และ `critical_errors == 0`
- ไม่มีคอลัมน์รหัสที่ถูกเก็บเป็นตัวเลข (`int`/`float`) หรือติด `.0` / `E+`
- ไม่มีสูตร Error (`#REF!`, `#DIV/0!`, `#VALUE!`, `#NAME?`, `#N/A`, `#NUM!`)
- มีชีต `Summary` ครบถ้วนและตัวเลขรวมสอดคล้องกับชีตข้อมูลหลัก
