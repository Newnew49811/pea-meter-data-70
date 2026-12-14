export type AnomalyCode = "05" | "06" | "07" | "09";
export type AnomalyMonths = number;
export type AiRecommendation = "NORMAL" | "DEFECTIVE" | "FIELD_INSPECT";
export type UserDecision = "PENDING" | "NORMAL" | "DEFECTIVE" | "FIELD_INSPECT";
export type ScsQueueStatus = "NONE" | "QUEUED" | "PREPARED" | "CLOSED";
export type FieldStatus = "NONE" | "PINNED" | "INSPECTED";

export interface AiAnalysisDetails {
  recommendation: AiRecommendation;
  recommendationTh: string;
  confidence: number;
  summary: string;
  usageInsight: string;
  photoInsight: string;
  reasonInsight: string;
  riskFlags: string[];
  engine: string;
}

export interface MeterAgentCase {
  caseId: string;
  createdAt: string;
  updatedAt: string;
  // 1. ข้อมูลผู้ใช้ไฟ (คงเลข 0 นำหน้าเป็น string เสมอ)
  ca: string;
  installation: string;
  customerName: string;
  address: string;
  routeCode: string;
  feeder?: string;
  // 2. ข้อมูลมิเตอร์
  peaMeter: string;
  sixDigit: string;
  meterBrand: string;
  ampSize: string;
  phaseWireVolt: string;
  // 3. สาเหตุความผิดปกติ (06, 07, 09 | 1, 2, 3 เดือน)
  anomalyCode: AnomalyCode;
  anomalyMonths: AnomalyMonths;
  anomalyGroup?: "MONTHLY_7D" | "ABNORMAL_OVER_1M" | string;
  receivedAt?: string;
  slaDueDate?: string;
  baseboardWorkType?: "ปรับปรุง M2" | "ปรับปรุง M4" | "";
  reportedReason: string;
  // 4. สถิติการใช้ไฟย้อนหลัง 3 เดือน + ปัจจุบัน
  usageM3: number;
  usageM2: number;
  usageM1: number;
  usageCurrent: number;
  avg3m: number;
  // 5. รูปถ่ายหน้ามิเตอร์
  meterPhotoUrl: string;
  photoObservation?: string;
  // 6. พิกัด lat/long
  latitude: number | null;
  longitude: number | null;
  latLong: string;
  // 7. ผลวิเคราะห์เบื้องต้นโดย AI Agent
  aiRecommendation: AiRecommendation;
  aiConfidence: number;
  aiSummary: string;
  aiDetails: AiAnalysisDetails;
  // 8. การตัดสินใจของผู้ใช้ (Human-in-the-Loop)
  userDecision: UserDecision;
  decisionBy: string;
  decisionAt: string;
  decisionNote: string;
  // 9. เส้นทางผลลัพธ์ (ใบสับเปลี่ยนมิเตอร์ชำรุด / คิว SCS / หมุดเทพๆ MAP)
  replacementDocNo: string;
  replacementPdfUrl: string;
  scsQueueStatus: ScsQueueStatus;
  scsTicketId: string;
  fieldStatus: FieldStatus;
  fieldResult: string;
  fieldReading: number | null;
  fieldSealIntact?: boolean;
  fieldNote: string;
  fieldPhotoUrl: string;
  fieldInspectedBy: string;
  fieldInspectedAt: string;
  finalSource: string;
}

export interface AgentCommand {
  commandId: string;
  createdAt: string;
  commandType: "PULL_MRM_IM01" | "PULL_UCUBE_REPORTS" | "RUN_SCS_PREPARE" | "SYNC_APPSHEET" | string;
  payload: Record<string, unknown>;
  requestedBy: string;
  status: "QUEUED" | "RUNNING" | "DONE" | "ERROR" | string;
  workerId: string;
  updatedAt: string;
  resultMessage: string;
}

export interface AgentSettings {
  gasWebhookUrl: string;
  gasSyncToken: string;
  appSheetUrl: string;
  operatorName: string;
  operatorPosition: string;
  geminiApiKey: string;
  geminiModel: string;
}

export interface FieldInspectionSubmission {
  caseId: string;
  ca: string;
  fieldResult: string;
  actualReading: number | null;
  sealIntact: boolean;
  fieldNote: string;
  fieldPhotoUrl: string;
  inspectedBy: string;
  updatedVia: "WebBrowser" | "AppSheet";
  baseboardWorkType?: "ปรับปรุง M2" | "ปรับปรุง M4" | "";
  latitude?: number | null;
  longitude?: number | null;
}
