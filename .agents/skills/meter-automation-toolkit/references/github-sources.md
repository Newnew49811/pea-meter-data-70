# แหล่งที่มาของ GitHub Skills ที่คัดสรรและดัดแปลง

สกิล `meter-automation-toolkit` สร้างขึ้นโดยคัดเลือกแนวปฏิบัติที่น่าเชื่อถือและเหมาะกับงาน **โปรเจ็คมิเตอร์อัตโนมัติ** (`pea-meter-data-70`, `meter-anomaly-automation`, `mrm-browser-specialist-bot`) จาก GitHub repositories ยอดนิยม 4 แหล่งต่อไปนี้:

| แหล่ง GitHub Repository | สกิลต้นฉบับ | สิ่งที่คัดเลือกมาประยุกต์ใช้ในโปรเจ็คมิเตอร์อัตโนมัติ |
|---|---|---|
| [`anthropics/skills`](https://github.com/anthropics/skills) | `webapp-testing` | รูปแบบ **Reconnaissance-Then-Action** (รอ `networkidle` → inspect DOM/Screenshot → หา Selector → สั่งงาน) และแนวคิด **Black-box Helper Script** (`--help` ก่อนใช้งาน) |
| [`anthropics/skills`](https://github.com/anthropics/skills) | `xlsx` | กฎป้องกันกับดัก `openpyxl` (`data_only=True`, `MergedCell`, `number_format`), การเลือกสูตรที่เข้ากันได้ทุกเวอร์ชัน (หลีกเลี่ยง `XLOOKUP`/`FILTER`), และการตรวจคุณภาพไฟล์ Excel |
| [`testdino-hq/playwright-skill`](https://github.com/testdino-hq/playwright-skill) & [`lackeyjb/playwright-skill`](https://github.com/lackeyjb/playwright-skill) | `playwright-skill` (`locators.md`, `debugging.md`) | **Resilient Locator Hierarchy** (`get_by_role`/`get_by_label` ก่อน CSS/XPath), **Start Waiting Before Acting** (`expect_response`/`expect_download`), **Playwright Trace Debugging**, และ **Security Trust Boundary** ป้องกัน Indirect Prompt Injection |
| [`obra/superpowers`](https://github.com/obra/superpowers) | `systematic-debugging` & `verification-before-completion` | กฎเหล็ก **4-Phase Root-Cause Debugging** + การวาง Boundary Instrumentation ข้ามระบบ 5 ชั้น (Web → Bot → Excel → GAS/Firebase → Sheets/PDF/Telegram) และ **Verification Gate (Evidence Before Claims)** |

## การปรับให้เข้ากับกติกาเหล็กของโปรเจ็คมิเตอร์ กฟภ.
บางจุดจากสกิลต้นฉบับถูกปรับแก้โดยจงใจเพื่อให้ปลอดภัยและสอดคล้องกับนโยบายองค์กร:
- ต้นฉบับ `webapp-testing` แนะนำ `headless=True` → **ปรับเป็น `headless=False` + Persistent Context** เพื่อให้ผู้ใช้ Login และจัดการ CAPTCHA ด้วยตนเองบนเครื่องสำนักงาน
- ต้นฉบับ Playwright ห้าม `waitForTimeout` ทั้งหมด → **แยกชัดเจน**: ใช้ Web-first wait / `expect_response` สำหรับความเสถียรของ UI แต่ **คงหน่วงเวลา `>= 1.0` วินาทีระหว่าง CA** เพื่อมารยาทและป้องกันโหลดหนักบนเซิร์ฟเวอร์ กฟภ.
- เพิ่ม **Human-in-the-Loop Gate** สำหรับการปิดใบสั่งงาน SCS และการรักษาคอลัมน์รูปภาพ `G`, `H`, `I` บน Google Sheets
