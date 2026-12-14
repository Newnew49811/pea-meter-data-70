#!/usr/bin/env python3
"""
validate_meter_excel.py — Meter Automation Excel Integrity Validator

Validates Excel (.xlsx) files produced or consumed by the PEA automatic meter
pipeline (UCUBE, MRM, SCS) before syncing to Google Sheets or reporting results.

Checks:
  1. Leading-zero / Text (@) integrity on ID columns (CA, SixDigit, PEAMeter,
     Installation, TicketID, and common Thai headers).
  2. Float-string corruption (".0" suffix) and scientific notation ("E+").
  3. Duplicate primary IDs (e.g., duplicate CA) and blank ID rows.
  4. Excel formula errors (#REF!, #DIV/0!, #VALUE!, #NAME?, #N/A, #NUM!)
     and incompatible dynamic-array functions (XLOOKUP, FILTER, UNIQUE, SORT).

Exit codes:
  0 — Validation passed (no critical errors)
  1 — Critical errors found
  2 — File not found / unreadable / invalid arguments
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any

DEFAULT_ID_HEADERS = {
    "ca",
    "ca_no",
    "cano",
    "contractaccount",
    "sixdigit",
    "six_digit",
    "peameter",
    "pea_meter",
    "pea",
    "meterno",
    "meter_no",
    "installation",
    "ticketid",
    "ticket_id",
    "หมายเลขผู้ใช้ไฟ",
    "หมายเลขผู้ใช้ไฟฟ้า",
    "รหัส6หลัก",
    "เลขที่มิเตอร์",
    "รหัสเครื่องวัด",
    "เลขpea",
    "เลขใบสั่งงาน",
    "เลขที่ใบสั่งงาน",
}

PRIMARY_KEY_HEADERS = {
    "ca",
    "ca_no",
    "cano",
    "contractaccount",
    "หมายเลขผู้ใช้ไฟ",
    "หมายเลขผู้ใช้ไฟฟ้า",
}

EXCEL_ERRORS = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!", "#NULL!")
UNSUPPORTED_FUNCS_RE = re.compile(
    r"\b(XLOOKUP|XMATCH|FILTER|UNIQUE|SORT|SORTBY|SEQUENCE)\s*\(",
    re.IGNORECASE,
)
SCIENTIFIC_RE = re.compile(r"^\d+(\.\d+)?[eE][+-]?\d+$")
TRAILING_DOT_ZERO_RE = re.compile(r"^\d+\.0+$")


def normalize_header(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"[\s\-]+", "", str(value).strip().lower())


def is_id_column(header: str, custom_ids: set[str]) -> bool:
    norm = normalize_header(header)
    return bool(norm) and (norm in DEFAULT_ID_HEADERS or norm in custom_ids)


def is_primary_key(header: str) -> bool:
    return normalize_header(header) in PRIMARY_KEY_HEADERS


def validate_with_openpyxl(
    xlsx_path: Path, custom_ids: set[str], max_samples: int
) -> dict[str, Any]:
    from openpyxl import load_workbook

    wb_formulas = load_workbook(xlsx_path, data_only=False)
    wb_values = load_workbook(xlsx_path, data_only=True)

    sheets_report: list[dict[str, Any]] = []
    critical_errors: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []

    for sheet_name in wb_formulas.sheetnames:
        ws_f = wb_formulas[sheet_name]
        ws_v = wb_values[sheet_name]

        max_row = ws_f.max_row or 0
        max_col = ws_f.max_column or 0
        headers: dict[int, str] = {}
        id_cols: dict[int, str] = {}
        pk_cols: list[int] = []

        if max_row >= 1:
            for col in range(1, max_col + 1):
                raw_hdr = ws_f.cell(row=1, column=col).value
                hdr_text = "" if raw_hdr is None else str(raw_hdr).strip()
                headers[col] = hdr_text
                if is_id_column(hdr_text, custom_ids):
                    id_cols[col] = hdr_text
                if is_primary_key(hdr_text):
                    pk_cols.append(col)

        formula_count = 0
        non_empty_rows = 0
        pk_counter: Counter[str] = Counter()

        for row in range(1, max_row + 1):
            row_has_data = False
            for col in range(1, max_col + 1):
                cell_f = ws_f.cell(row=row, column=col)
                cell_v = ws_v.cell(row=row, column=col)
                val_f = cell_f.value
                val_v = cell_v.value
                coord = cell_f.coordinate

                if val_f is not None and str(val_f).strip() != "":
                    row_has_data = True

                # Check formulas & formula errors
                if isinstance(val_f, str) and val_f.startswith("="):
                    formula_count += 1
                    bad_fn = UNSUPPORTED_FUNCS_RE.search(val_f)
                    if bad_fn:
                        warnings.append(
                            {
                                "sheet": sheet_name,
                                "cell": coord,
                                "type": "incompatible_formula_function",
                                "detail": f"Uses {bad_fn.group(1).upper()}() which may fail in older Excel/LibreOffice",
                            }
                        )
                    if isinstance(val_v, str) and any(err in val_v for err in EXCEL_ERRORS):
                        critical_errors.append(
                            {
                                "sheet": sheet_name,
                                "cell": coord,
                                "type": "formula_error",
                                "detail": f"Formula {val_f} evaluated to {val_v}",
                            }
                        )
                elif isinstance(val_f, str) and any(err in val_f for err in EXCEL_ERRORS):
                    critical_errors.append(
                        {
                            "sheet": sheet_name,
                            "cell": coord,
                            "type": "cell_error_value",
                            "detail": f"Cell contains Excel error literal: {val_f}",
                        }
                    )

                # Skip header row for data integrity checks
                if row == 1 or col not in id_cols:
                    continue

                if val_f is None or str(val_f).strip() == "":
                    continue

                col_name = id_cols[col]
                if isinstance(val_f, (int, float)) and not isinstance(val_f, bool):
                    critical_errors.append(
                        {
                            "sheet": sheet_name,
                            "cell": coord,
                            "column": col_name,
                            "type": "numeric_id_column",
                            "detail": f"ID stored as {type(val_f).__name__} ({val_f!r}); leading zeros may be lost. Store as str with '@' format.",
                        }
                    )
                else:
                    s_val = str(val_f).strip()
                    if TRAILING_DOT_ZERO_RE.match(s_val):
                        critical_errors.append(
                            {
                                "sheet": sheet_name,
                                "cell": coord,
                                "column": col_name,
                                "type": "float_string_suffix",
                                "detail": f"ID string ends with '.0' ({s_val!r}) — likely converted from pandas float64.",
                            }
                        )
                    elif SCIENTIFIC_RE.match(s_val):
                        critical_errors.append(
                            {
                                "sheet": sheet_name,
                                "cell": coord,
                                "column": col_name,
                                "type": "scientific_notation_id",
                                "detail": f"ID corrupted into scientific notation ({s_val!r}).",
                            }
                        )

                    if cell_f.number_format != "@":
                        warnings.append(
                            {
                                "sheet": sheet_name,
                                "cell": coord,
                                "column": col_name,
                                "type": "id_format_not_text",
                                "detail": f"Cell number_format is {cell_f.number_format!r} instead of '@'.",
                            }
                        )

                    if col in pk_cols:
                        pk_counter[s_val] += 1

            if row > 1 and row_has_data:
                non_empty_rows += 1

        duplicates = {k: v for k, v in pk_counter.items() if v > 1}
        if duplicates:
            for dup_id, count in list(duplicates.items())[:max_samples]:
                warnings.append(
                    {
                        "sheet": sheet_name,
                        "type": "duplicate_primary_id",
                        "detail": f"CA '{dup_id}' appears {count} times in sheet '{sheet_name}'.",
                    }
                )

        sheets_report.append(
            {
                "name": sheet_name,
                "data_rows": non_empty_rows,
                "columns": max_col,
                "detected_id_columns": list(id_cols.values()),
                "formula_count": formula_count,
                "duplicate_primary_id_count": len(duplicates),
            }
        )

    wb_formulas.close()
    wb_values.close()

    return {
        "file": str(xlsx_path),
        "engine": "openpyxl",
        "status": "ok" if not critical_errors else "errors_found",
        "sheets": sheets_report,
        "critical_error_count": len(critical_errors),
        "warning_count": len(warnings),
        "critical_errors": critical_errors[:max_samples],
        "warnings": warnings[:max_samples],
        "truncated": {
            "critical_errors": len(critical_errors) > max_samples,
            "warnings": len(warnings) > max_samples,
        },
    }


def validate_with_stdlib(xlsx_path: Path, max_samples: int) -> dict[str, Any]:
    """Fallback lightweight validator using only Python stdlib when openpyxl is absent."""
    critical_errors: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    sheet_names: list[str] = []

    ns = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        wb_xml = ET.fromstring(zf.read("xl/workbook.xml"))
        for sheet in wb_xml.findall(".//main:sheet", ns):
            sheet_names.append(sheet.attrib.get("name", "unknown"))

        for member in zf.namelist():
            if not (member.startswith("xl/worksheets/sheet") and member.endswith(".xml")):
                continue
            root = ET.fromstring(zf.read(member))
            for cell in root.findall(".//main:c", ns):
                ref = cell.attrib.get("r", "?")
                cell_type = cell.attrib.get("t", "")
                f_el = cell.find("main:f", ns)
                v_el = cell.find("main:v", ns)
                if f_el is not None and f_el.text:
                    bad_fn = UNSUPPORTED_FUNCS_RE.search(f_el.text)
                    if bad_fn:
                        warnings.append(
                            {
                                "sheet_xml": member,
                                "cell": ref,
                                "type": "incompatible_formula_function",
                                "detail": f"Uses {bad_fn.group(1).upper()}()",
                            }
                        )
                if cell_type == "e" and v_el is not None and v_el.text:
                    critical_errors.append(
                        {
                            "sheet_xml": member,
                            "cell": ref,
                            "type": "formula_error",
                            "detail": f"Excel error cell: {v_el.text}",
                        }
                    )

    warnings.append(
        {
            "type": "openpyxl_not_installed",
            "detail": "Ran stdlib XML fallback (install openpyxl for full ID column & Text '@' checks).",
        }
    )
    return {
        "file": str(xlsx_path),
        "engine": "stdlib-xml",
        "status": "ok" if not critical_errors else "errors_found",
        "sheets": [{"name": name} for name in sheet_names],
        "critical_error_count": len(critical_errors),
        "warning_count": len(warnings),
        "critical_errors": critical_errors[:max_samples],
        "warnings": warnings[:max_samples],
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate PEA meter automation Excel (.xlsx) files for ID integrity and formula errors."
    )
    parser.add_argument("xlsx_file", help="Path to the .xlsx file to validate")
    parser.add_argument(
        "--id-cols",
        default="",
        help="Comma-separated extra column names to treat as zero-padded Text IDs (e.g. 'MeterCode,RefNo')",
    )
    parser.add_argument(
        "--max-samples",
        type=int,
        default=30,
        help="Maximum number of error/warning samples to print (default: 30)",
    )
    args = parser.parse_args()

    xlsx_path = Path(args.xlsx_file)
    if not xlsx_path.is_file():
        print(json.dumps({"error": f"File not found: {xlsx_path}"}, ensure_ascii=False, indent=2))
        return 2

    custom_ids = {
        normalize_header(c) for c in args.id_cols.split(",") if normalize_header(c)
    }

    try:
        try:
            import openpyxl  # noqa: F401
            report = validate_with_openpyxl(xlsx_path, custom_ids, args.max_samples)
        except ImportError:
            report = validate_with_stdlib(xlsx_path, args.max_samples)
    except Exception as exc:
        print(
            json.dumps(
                {"error": f"Failed to read workbook: {exc}", "file": str(xlsx_path)},
                ensure_ascii=False,
                indent=2,
            )
        )
        return 2

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
