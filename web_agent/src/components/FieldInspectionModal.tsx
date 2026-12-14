import { useState, type ChangeEvent, type FormEvent } from "react";
import { Camera, Compass, ExternalLink, Send, X } from "lucide-react";
import type { FieldInspectionSubmission, MeterAgentCase } from "../types/agent";

interface FieldInspectionModalProps {
  meterCase: MeterAgentCase;
  operatorName: string;
  appSheetUrl: string;
  submitting: boolean;
  onSubmit: (payload: FieldInspectionSubmission) => Promise<void>;
  onClose: () => void;
}

const RESULT_CHOICES = [
  "ปกติ - ลูกค้าใช้ไฟตามจริง",
  "ปกติ - จดหน่วยคลาดเคลื่อน",
  "ชำรุด - จอเสีย / หน้าปัดดับ / ไม่หมุน",
  "ชำรุด - ซีลขาด / ตัวถังแตก / ขั้วไหม้",
  "ชำรุด - สงสัยละเมิดการใช้ไฟ / ดัดแปลงมิเตอร์",
];

export function FieldInspectionModal({
  meterCase,
  operatorName,
  appSheetUrl,
  submitting,
  onSubmit,
  onClose,
}: FieldInspectionModalProps) {
  const [fieldResult, setFieldResult] = useState(
    meterCase.fieldResult || RESULT_CHOICES[0]
  );
  const [actualReading, setActualReading] = useState(
    meterCase.fieldReading !== null ? String(meterCase.fieldReading) : ""
  );
  const [sealIntact, setSealIntact] = useState(meterCase.fieldSealIntact ?? true);
  const [fieldNote, setFieldNote] = useState(meterCase.fieldNote || "");
  const [baseboardWorkType, setBaseboardWorkType] = useState<"ปรับปรุง M2" | "ปรับปรุง M4">(
    meterCase.baseboardWorkType === "ปรับปรุง M4" ? "ปรับปรุง M4" : "ปรับปรุง M2"
  );
  const [inspectedBy, setInspectedBy] = useState(
    meterCase.fieldInspectedBy || operatorName
  );
  const [photoPreview, setPhotoPreview] = useState(meterCase.fieldPhotoUrl || "");
  const [lat, setLat] = useState<number | null>(meterCase.latitude);
  const [lng, setLng] = useState<number | null>(meterCase.longitude);
  const [gpsLoading, setGpsLoading] = useState(false);

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPhotoPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setGpsLoading(false);
      },
      () => setGpsLoading(false),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onSubmit({
      caseId: meterCase.caseId,
      ca: meterCase.ca,
      fieldResult,
      actualReading: actualReading.trim() ? Number(actualReading) : null,
      sealIntact,
      fieldNote: fieldNote.trim(),
      fieldPhotoUrl: photoPreview,
      inspectedBy: inspectedBy.trim() || operatorName,
      updatedVia: "WebBrowser",
      baseboardWorkType,
      latitude: lat,
      longitude: lng,
    });
  };

  const isDefectiveResult = fieldResult.includes("ชำรุด");

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="บันทึกผลตรวจสอบหน้างาน">
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h3>บันทึกผลตรวจสอบหน้างาน</h3>
            <div className="pin-meta">
              CA {meterCase.ca} • {meterCase.customerName}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="ปิดหน้าต่าง">
            <X size={20} />
          </button>
        </div>

        <form className="field-form" onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="fieldResult">ผลการตรวจสอบจริงที่หน้างาน</label>
            <select
              id="fieldResult"
              value={fieldResult}
              onChange={(e) => setFieldResult(e.target.value)}
            >
              {RESULT_CHOICES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <div className="field-route-hint">
              {isDefectiveResult
                ? "⚡ เมื่อบันทึก: ระบบจะสร้างใบสับเปลี่ยนมิเตอร์ชำรุด + ส่งคิว SCS Agent + อัปเดต Google Sheets อัตโนมัติ"
                : "✅ เมื่อบันทึก: ระบบจะส่งคิว SCS Agent ปิดใบงาน + อัปเดต Google Sheets อัตโนมัติ"}
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label htmlFor="baseboardWorkType">งานปรับปรุงไม้แป้น</label>
              <select
                id="baseboardWorkType"
                value={baseboardWorkType}
                onChange={(e) => setBaseboardWorkType(e.target.value as "ปรับปรุง M2" | "ปรับปรุง M4")}
              >
                <option value="ปรับปรุง M2">ปรับปรุง M2</option>
                <option value="ปรับปรุง M4">ปรับปรุง M4</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="actualReading">เลขหน่วยที่อ่านได้จริง (kWh)</label>
              <input
                id="actualReading"
                type="number"
                inputMode="decimal"
                placeholder="เช่น 18540"
                value={actualReading}
                onChange={(e) => setActualReading(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label htmlFor="sealIntact">สภาพซีลมิเตอร์</label>
              <select
                id="sealIntact"
                value={sealIntact ? "OK" : "BROKEN"}
                onChange={(e) => setSealIntact(e.target.value === "OK")}
              >
                <option value="OK">ซีลปกติ / ครบถ้วน</option>
                <option value="BROKEN">ซีลขาด / ชำรุด / ผิดปกติ</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="fieldPhoto">ถ่ายรูปหน้ามิเตอร์ / หน้างาน</label>
            <label className="photo-upload-btn" htmlFor="fieldPhoto">
              <Camera size={18} />
              <span>{photoPreview ? "เปลี่ยนรูปถ่ายหน้างาน" : "เปิดกล้องถ่ายรูป / เลือกรูป"}</span>
            </label>
            <input
              id="fieldPhoto"
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              onChange={handlePhotoChange}
            />
            {photoPreview && (
              <img src={photoPreview} alt="รูปถ่ายหน้างาน" className="field-photo-preview" />
            )}
          </div>

          <div className="form-group">
            <label>พิกัด GPS หน้างาน</label>
            <div className="gps-row">
              <input
                type="text"
                readOnly
                value={lat !== null && lng !== null ? `${lat}, ${lng}` : "ยังไม่มีพิกัด"}
              />
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleCaptureGps}
                disabled={gpsLoading}
              >
                <Compass size={16} />
                {gpsLoading ? "กำลังจับ..." : "จับ GPS"}
              </button>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="inspectedBy">ผู้ปฏิบัติงานตรวจสอบ</label>
            <input
              id="inspectedBy"
              type="text"
              value={inspectedBy}
              onChange={(e) => setInspectedBy(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="fieldNote">หมายเหตุ / รายละเอียดเพิ่มเติม</label>
            <textarea
              id="fieldNote"
              rows={3}
              placeholder="เช่น ตรวจวัดกระแสได้ 12A แต่หน้าจอดับ แจ้งผู้ใช้ไฟเรื่องเปลี่ยนมิเตอร์แล้ว"
              value={fieldNote}
              onChange={(e) => setFieldNote(e.target.value)}
            />
          </div>

          <div className="modal-footer">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              <Send size={18} />
              {submitting ? "กำลังบันทึกเข้าชีต..." : "บันทึกผล & อัปเดต Google Sheets"}
            </button>
            {appSheetUrl.trim() && (
              <a
                className="btn btn-outline"
                href={appSheetUrl.trim()}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} />
                บันทึกผ่าน AppSheet แทน
              </a>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
