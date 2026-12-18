#!/usr/bin/env python3
"""
PEA Meter Data 70 Office PC Bot v3.5
Uses visible Chromium only. No PEA credentials are stored or entered here.
"""

from __future__ import annotations

import argparse
import os
import sys
from typing import Any

import requests
from dotenv import load_dotenv


def call_gas(action: str, web_app_url: str, token: str, **payload: Any) -> dict[str, Any]:
    body = {"token": token, "action": action}
    body.update(payload)
    response = requests.post(web_app_url, json=body, timeout=60)
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, dict):
        raise RuntimeError("GAS returned a non-JSON-object response")
    return data


def main() -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(description="PEA Meter Data 70 Office Bot v3.5")
    parser.add_argument("action", nargs="?", default="ping", choices=["ping", "sync_all"])
    args = parser.parse_args()

    web_app_url = os.getenv("GAS_WEB_APP_URL", os.getenv("GAS_WEBHOOK_URL", "")).strip()
    token = os.getenv("SYNC_API_TOKEN", os.getenv("GAS_SYNC_TOKEN", "")).strip()
    if not web_app_url or not token:
        print("กรุณากรอก GAS_WEB_APP_URL และ SYNC_API_TOKEN ในไฟล์ .env")
        return 2

    try:
        result = call_gas(args.action, web_app_url, token)
        print(result)
        if not result.get("ok"):
            return 1
        return 0
    except requests.RequestException as exc:
        print("เชื่อมต่อ GAS ไม่สำเร็จ: {}".format(exc), file=sys.stderr)
        return 1
    except ValueError as exc:
        print("GAS ส่งผลลัพธ์ไม่ใช่ JSON: {}".format(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
