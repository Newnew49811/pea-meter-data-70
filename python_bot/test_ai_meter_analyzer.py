#!/usr/bin/env python3
"""Unit tests for ai_meter_analyzer.py and mrm_im01_agent.py."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from ai_meter_analyzer import MeterAnalysisInput, analyze_meter_case
from mrm_im01_agent import import_cases_from_file


class TestAiMeterAnalyzer(unittest.TestCase):
    def test_code_05_hanging_meter_recommends_field_inspection(self) -> None:
        res = analyze_meter_case(
            MeterAnalysisInput(
                ca="020014580005",
                pea_meter="0064882105",
                anomaly_code="05",
                anomaly_months=1,
                reported_reason="มิเตอร์ห้อยเอียง ต้องตรวจไม้แป้น",
                meter_photo_url="https://example.invalid/meter.jpg",
            ),
            use_gemini=False,
        )
        self.assertEqual(res.recommendation, "FIELD_INSPECT")
        self.assertIn("ไม้แป้น", " ".join(res.risk_flags))

    def test_zero_usage_3_months_code_06_recommends_defective(self) -> None:
        res = analyze_meter_case(
            MeterAnalysisInput(
                ca="020014580001",
                pea_meter="64-882101",
                anomaly_code="06",
                anomaly_months=3,
                reported_reason="หน่วยเป็น 0 ต่อเนื่อง จอดับไม่แสดงเลข",
                usage_m3=450,
                usage_m2=460,
                usage_m1=440,
                usage_current=0,
                photo_observation="หน้าจอมิเตอร์ดับสนิท",
            ),
            use_gemini=False,
        )
        self.assertEqual(res.recommendation, "DEFECTIVE")
        self.assertGreaterEqual(res.confidence, 70)

    def test_normal_usage_with_clear_reason_recommends_normal(self) -> None:
        res = analyze_meter_case(
            MeterAnalysisInput(
                ca="020014580002",
                pea_meter="64-882102",
                anomaly_code="07",
                anomaly_months=1,
                reported_reason="ปกติ ลูกค้าเพิ่มเครื่องปรับอากาศช่วงฤดูกาล",
                usage_m3=320,
                usage_m2=310,
                usage_m1=330,
                usage_current=360,
                meter_photo_url="https://example.invalid/meter.jpg",
            ),
            use_gemini=False,
        )
        self.assertEqual(res.recommendation, "NORMAL")

    def test_missing_photo_and_sharp_drop_recommends_field_inspect(self) -> None:
        res = analyze_meter_case(
            MeterAnalysisInput(
                ca="020014580003",
                pea_meter="64-882103",
                anomaly_code="06",
                anomaly_months=1,
                reported_reason="บ้านล็อกประตู เข้าไม่ถึง ถ่ายไม่ชัด",
                usage_m3=500,
                usage_m2=520,
                usage_m1=490,
                usage_current=120,
                meter_photo_url="",
            ),
            use_gemini=False,
        )
        self.assertEqual(res.recommendation, "FIELD_INSPECT")

    def test_import_csv_preserves_leading_zeros_and_filters_06_07_09(self) -> None:
        csv_text = (
            "CA,PEAMeter,SixDigit,CustomerName,AnomalyCode,AnomalyMonths,ReportedReason,"
            "UsageM3,UsageM2,UsageM1,UsageCurrent,Latitude,Longitude\n"
            "020014580001,0064882101,001234,นายทดสอบ หนึ่ง,06,3,หน่วยศูนย์ต่อเนื่อง,400,410,390,0,13.7563,100.5018\n"
            "020014580002,0064882102,001235,นายทดสอบ สอง,07,2,หน่วยพุ่งสูง,200,210,190,620,13.8021,100.6062\n"
            "020014580003,0064882103,001236,นายทดสอบ สาม,09,1,หน้าปัดมัว,300,310,295,120,13.9912,100.6185\n"
            "020014580004,0064882104,001237,นายข้าม สี่,12,1,รหัสอื่น,300,300,300,300,13.9000,100.5000\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "im01_sample.csv"
            p.write_text(csv_text, encoding="utf-8")
            cases = import_cases_from_file(p)
            self.assertEqual(len(cases), 3)
            self.assertEqual(cases[0].ca, "020014580001")
            self.assertEqual(cases[0].six_digit, "001234")
            self.assertEqual([c.anomaly_code for c in cases], ["06", "07", "09"])
            self.assertAlmostEqual(cases[0].latitude or 0, 13.7563, places=4)


if __name__ == "__main__":
    unittest.main()
