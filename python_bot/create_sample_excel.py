#!/usr/bin/env python3
"""สร้างไฟล์ Excel ต้นทางตัวอย่าง (data/input_ca.xlsx) โดยบังคับฟอร์แมตข้อความเพื่อไม่ให้เลข 0 นำหน้าหาย."""

from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment


def main() -> None:
    output_path = Path("data/input_ca.xlsx")
    output_path.parent.mkdir(parents=True, exist_ok=True)

    wb = Workbook()
    ws = wb.active
    ws.title = "CA_List"

    headers = ["CA", "หมายเหตุอ้างอิง"]
    ws.append(headers)

    header_fill = PatternFill(start_color="74045F", end_color="74045F", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    sample_rows = [
        ("020012345678", "ตัวอย่างรายการที่ 1 (แก้เป็นหมายเลข CA จริง)"),
        ("020012345679", "ตัวอย่างรายการที่ 2 (แก้เป็นหมายเลข CA จริง)"),
    ]

    for row_idx, (ca_val, note) in enumerate(sample_rows, start=2):
        ca_cell = ws.cell(row=row_idx, column=1, value=str(ca_val))
        ca_cell.number_format = "@"  # บังคับเป็น Text เพื่อรักษาเลข 0 นำหน้า
        ws.cell(row=row_idx, column=2, value=note)

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 45
    ws.freeze_panes = "A2"

    wb.save(output_path)
    print(f"สร้างไฟล์ตัวอย่างเรียบร้อย: {output_path.resolve()}")


if __name__ == "__main__":
    main()
