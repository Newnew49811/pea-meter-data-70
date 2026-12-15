import type {
  AgentCommand,
  AgentSettings,
  FieldInspectionSubmission,
  MeterAgentCase,
  UserDecision,
} from "../types/agent";

const STORAGE_CASES_KEY = "pea_mobile_agent_cases_v1";
const STORAGE_COMMANDS_KEY = "pea_mobile_agent_commands_v1";
const STORAGE_SETTINGS_KEY = "pea_mobile_agent_settings_v1";

export const DEFAULT_SETTINGS: AgentSettings = {
  gasWebhookUrl: "",
  gasSyncToken: "",
  appSheetUrl: "",
  operatorName: "เจ้าหน้าที่ตรวจสอบมิเตอร์ กฟภ.",
  operatorPosition: "พนักงานช่าง แผนกมิเตอร์และหม้อแปลง",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
};

export function loadSettings(): AgentSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AgentSettings): void {
  localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
}

export function loadLocalCases(): MeterAgentCase[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_CASES_KEY);
    return raw ? (JSON.parse(raw) as MeterAgentCase[]) : null;
  } catch {
    return null;
  }
}

export function saveLocalCases(cases: MeterAgentCase[]): void {
  localStorage.setItem(STORAGE_CASES_KEY, JSON.stringify(cases));
}

export function loadLocalCommands(): AgentCommand[] {
  try {
    const raw = localStorage.getItem(STORAGE_COMMANDS_KEY);
    return raw ? (JSON.parse(raw) as AgentCommand[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalCommands(commands: AgentCommand[]): void {
  localStorage.setItem(STORAGE_COMMANDS_KEY, JSON.stringify(commands.slice(0, 30)));
}

export function isGasConnected(settings: AgentSettings): boolean {
  return Boolean(settings.gasWebhookUrl.trim() && settings.gasSyncToken.trim());
}

async function callGasApi<T = Record<string, unknown>>(
  settings: AgentSettings,
  body: Record<string, unknown>
): Promise<T> {
  const url = settings.gasWebhookUrl.trim();
  const token = settings.gasSyncToken.trim();
  if (!url || !token) {
    throw new Error("ยังไม่ได้ตั้งค่า GAS Web App URL และ Sync API Token");
  }

  // ใช้ text/plain เพื่อหลีกเลี่ยง CORS Preflight (OPTIONS) ของ Google Apps Script Web App
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ token, ...body }),
  });

  const text = await resp.text();
  let parsed: T & { ok?: boolean; error?: string };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("คำตอบจาก GAS ไม่ใช่ JSON (ตรวจสอบการ Deploy Web App: Anyone)");
  }
  if (parsed.ok === false) {
    throw new Error(parsed.error || "GAS API error");
  }
  return parsed;
}

export async function gasHealthCheck(settings: AgentSettings): Promise<{
  ok: boolean;
  serverTime?: string;
  spreadsheetName?: string;
  sheets?: Record<string, { exists: boolean; rows: number }>;
}> {
  return callGasApi(settings, { action: "healthCheck" });
}

export async function gasFetchCasesAndCommands(settings: AgentSettings): Promise<{
  ok: boolean;
  serverTime: string;
  cases: MeterAgentCase[];
  commands: AgentCommand[];
}> {
  return callGasApi(settings, { action: "listAgentCases" });
}

export async function gasUpsertCases(
  settings: AgentSettings,
  records: MeterAgentCase[]
): Promise<{ ok: boolean; inserted: number; updated: number }> {
  return callGasApi(settings, { action: "upsertAgentCases", records });
}

export async function gasSubmitDecision(
  settings: AgentSettings,
  payload: {
    caseId: string;
    ca: string;
    decision: Exclude<UserDecision, "PENDING">;
    decisionBy: string;
    decisionNote: string;
    baseboardWorkType?: "ปรับปรุง M2" | "ปรับปรุง M4" | "";
  }
): Promise<{
  ok: boolean;
  replacementDocNo?: string;
  replacementPdfUrl?: string;
  scsQueueStatus?: string;
  pinCreated?: boolean;
  updatedAt?: string;
}> {
  return callGasApi(settings, { action: "submitDecision", ...payload });
}

export async function gasSubmitFieldInspection(
  settings: AgentSettings,
  payload: FieldInspectionSubmission
): Promise<{
  ok: boolean;
  replacementDocNo?: string;
  replacementPdfUrl?: string;
  scsQueueStatus?: string;
  inspectedAt?: string;
}> {
  return callGasApi(settings, { action: "submitFieldInspection", ...payload });
}

export async function gasEnqueueAgentCommand(
  settings: AgentSettings,
  commandType: AgentCommand["commandType"],
  payload: Record<string, unknown>,
  requestedBy: string
): Promise<{ ok: boolean; commandId: string; status: string; createdAt: string }> {
  return callGasApi(settings, {
    action: "enqueueAgentCommand",
    commandType,
    payload,
    requestedBy,
  });
}

export async function gasSyncAppSheetResults(
  settings: AgentSettings
): Promise<{ ok: boolean; synced: number }> {
  return callGasApi(settings, { action: "syncAppSheetResults" });
}

export async function gasSyncMasterSheet(
  settings: AgentSettings
): Promise<{
  ok: boolean;
  sourceSheet?: string;
  totalMasterRows?: number;
  inserted?: number;
  updated?: number;
}> {
  return callGasApi(settings, { action: "syncMasterSheet" });
}
