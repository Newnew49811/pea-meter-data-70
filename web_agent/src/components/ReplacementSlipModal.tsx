import { ExternalLink, Printer, X } from "lucide-react";
import type { MeterAgentCase } from "../types/agent";

interface ReplacementSlipModalProps {
  meterCase: MeterAgentCase;
  operatorName: string;
  operatorPosition: string;
  onClose: () => void;
}

export function ReplacementSlipModal({
  meterCase,
  operatorName,
  operatorPosition,
  onClose,
}: ReplacementSlipModalProps) {
  const docNo = meterCase.replacementDocNo || `REP-${meterCase.ca.slice(-6)}`;
  const timestamp =
    meterCase.decisionAt ||
    meterCase.fieldInspectedAt ||
    new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" });

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="ใบสับเปลี่ยนมิเตอร์ชำรุด">
      <div className="modal-sheet print-area">
        <div className="modal-header no-print">
          <h3>ใบสับเปลี่ยนมิเตอร์ชำรุด (กฟภ.)</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="ปิดหน้าต่าง">
            <X size={20} />
          </button>
        </div>

        <div className="slip-doc">
          <div className="slip-banner">
            <div className="slip-org">การไฟฟ้าส่วนภูมิภาค (PEA)</div>
            <div className="slip-title">บันทึกขออนุมัติและใบสับเปลี่ยนมิเตอร์ชำรุด</div>
            <div className="slip-meta">
              เลขที่เอกสาร: <strong>{docNo}</strong> • วันที่: {timestamp} (Asia/Bangkok)
            </div>
          </div>

          <table className="slip-table">
            <tbody>
              <tr>
                <th>หมายเลขผู้ใช้ไฟ (CA)</th>
                <td><strong>{meterCase.ca}</strong></td>
              </tr>
              <tr>
                <th>เลขที่มิเตอร์ PEA / 6 หลัก</th>
                <td>{meterCase.peaMeter || "-"} / {meterCase.sixDigit || "-"}</td>
              </tr>
              <tr>
                <th>หมายเลขติดตั้ง (Installation)</th>
                <td>{meterCase.installation || "-"}</td>
              </tr>
              <tr>
                <th>ชื่อผู้ใช้ไฟ</th>
                <td>{meterCase.customerName}</td>
              </tr>
              <tr>
                <th>ที่อยู่ / สถานที่ใช้ไฟ</th>
                <td>{meterCase.address || "-"}</td>
              </tr>
              <tr>
                <th>ข้อมูลมิเตอร์</th>
                <td>
                  {[meterCase.meterBrand, meterCase.ampSize, meterCase.phaseWireVolt]
                    .filter(Boolean)
                    .join(" | ") || "-"}
                </td>
              </tr>
              <tr>
                <th>รหัสผิดปกติ / ระยะเวลา</th>
                <td>
                  รหัส {meterCase.anomalyCode} (ผิดปกติต่อเนื่อง {meterCase.anomalyMonths} เดือน)
                </td>
              </tr>
              <tr>
                <th>สถิติย้อนหลัง 3 เดือน (kWh)</th>
                <td>
                  M-3: {meterCase.usageM3} | M-2: {meterCase.usageM2} | M-1: {meterCase.usageM1} | เดือนนี้:{" "}
                  <strong>{meterCase.usageCurrent}</strong> (เฉลี่ย {meterCase.avg3m} kWh)
                </td>
              </tr>
              <tr>
                <th>สาเหตุการชำรุด / ผลตรวจ</th>
                <td>
                  {meterCase.fieldResult
                    ? `[ผลตรวจหน้างาน: ${meterCase.fieldResult}] ${meterCase.fieldNote}`
                    : meterCase.decisionNote || meterCase.reportedReason || meterCase.aiSummary}
                </td>
              </tr>
              <tr>
                <th>พิกัด GPS (Lat, Long)</th>
                <td>{meterCase.latLong || "-"}</td>
              </tr>
              <tr>
                <th>เลขที่ใบงาน SCS / คิวปิดงาน</th>
                <td>{meterCase.scsTicketId || "-"} ({meterCase.scsQueueStatus})</td>
              </tr>
            </tbody>
          </table>

          <div className="slip-sign">
            <div>ลงชื่อ ...................................................... ผู้รายงาน</div>
            <div>({meterCase.decisionBy || meterCase.fieldInspectedBy || operatorName})</div>
            <div className="pin-meta">{operatorPosition}</div>
          </div>
        </div>

        <div className="modal-footer no-print">
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Printer size={18} />
            พิมพ์ / บันทึก PDF
          </button>
          {meterCase.replacementPdfUrl && (
            <a
              className="btn btn-secondary"
              href={meterCase.replacementPdfUrl}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={18} />
              เปิด PDF ใน Google Drive
            </a>
          )}
          <button type="button" className="btn btn-outline" onClick={onClose}>
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
