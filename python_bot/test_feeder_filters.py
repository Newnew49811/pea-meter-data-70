#!/usr/bin/env python3
"""Focused tests for ACHM feeder filtering in the SCS queue."""

from __future__ import annotations

import unittest

from scs_bot import CloseQueueItem, filter_queue_by_feeder, parse_feeder_code


class TestFeederFilters(unittest.TestCase):
    def test_parses_feeder_code_from_mru_text(self) -> None:
        self.assertEqual(parse_feeder_code("ACHM03-001"), "ACHM03")
        self.assertEqual(parse_feeder_code("หัวสาย 3 (ACHM03)"), "ACHM03")
        self.assertEqual(parse_feeder_code("prefix ACHM03-001"), "")
        self.assertEqual(parse_feeder_code("A014"), "")

    def test_filters_only_matching_feeder_and_preserves_all_for_default(self) -> None:
        queue = [
            CloseQueueItem("T1", "CA1", "", "DONE", "", "ACHM00"),
            CloseQueueItem("T2", "CA2", "", "DONE", "", "ACHM09"),
            CloseQueueItem("T3", "CA3", "", "DONE", "", ""),
        ]
        self.assertEqual([item.ticket_id for item in filter_queue_by_feeder(queue, "ACHM09")], ["T2"])
        self.assertEqual(filter_queue_by_feeder(queue, ""), queue)


if __name__ == "__main__":
    unittest.main()
