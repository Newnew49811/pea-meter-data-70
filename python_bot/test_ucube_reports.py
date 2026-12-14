#!/usr/bin/env python3
"""Tests for U-CUBE report classification and import metadata."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from ucube_bot import classify_report_group, import_ucube_file, parse_anomaly_metadata, parse_feeder_code


class TestUcubeReports(unittest.TestCase):
    def test_classifies_abnormal_over_one_month_codes(self) -> None:
        self.assertEqual(classify_report_group("05", 2), "ABNORMAL_OVER_1M")
        self.assertEqual(classify_report_group("12", 2), "MONTHLY_7D")

    def test_parses_code_and_months_from_reason(self) -> None:
        self.assertEqual(parse_anomaly_metadata("รหัส 07 ผิดปกติต่อเนื่อง 3 เดือน"), ("07", 3))

    def test_parses_each_achm_feeder_prefix(self) -> None:
        self.assertEqual(
            [parse_feeder_code(f"ACHM0{index} route") for index in range(10)],
            [f"ACHM0{index}" for index in range(10)],
        )
        self.assertEqual(parse_feeder_code("MRU-A014"), "")
        self.assertEqual(parse_feeder_code("prefix ACHM09"), "")
        self.assertEqual(parse_feeder_code("หัวสาย 9 (ACHM09)"), "ACHM09")

    def test_import_preserves_pea_and_report_group(self) -> None:
        csv_text = (
            "CA,PEAMeter,SixDigit,CustomerName,MRU,AnomalyCode,AnomalyMonths,ReportGroup,AnomalyReason\n"
            "020014580005,0064882105,001205,ผู้ใช้ไฟทดสอบ,ACHM09-1,05,2,ABNORMAL_OVER_1M,มิเตอร์ห้อยเอียง\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ucube.csv"
            path.write_text(csv_text, encoding="utf-8")
            selectors = {
                "header_field_aliases": {
                    "CA": ["CA"],
                    "PEAMeter": ["PEAMeter"],
                    "SixDigit": ["SixDigit"],
                    "MRU": ["MRU"],
                    "CustomerName": ["CustomerName"],
                    "AnomalyCode": ["AnomalyCode"],
                    "AnomalyMonths": ["AnomalyMonths"],
                    "ReportGroup": ["ReportGroup"],
                    "AnomalyReason": ["AnomalyReason"],
                }
            }
            records = import_ucube_file(path, selectors, default_group="")
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0].pea_meter, "0064882105")
        self.assertEqual(records[0].anomaly_code, "05")
        self.assertEqual(records[0].anomaly_months, 2)
        self.assertEqual(records[0].report_group, "ABNORMAL_OVER_1M")
        self.assertEqual(records[0].route_code, "ACHM09-1")
        self.assertEqual(records[0].feeder, "ACHM09")


if __name__ == "__main__":
    unittest.main()
