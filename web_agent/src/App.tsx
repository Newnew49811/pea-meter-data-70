import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  Bot,
  CheckCircle2,
  ClipboardList,
  Cloud,
  CloudOff,
  FileSpreadsheet,
  FileText,
  MapPin,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import type {
  AgentCommand,
  AgentSettings,
  AnomalyCode,
  AnomalyMonths,
  FieldInspectionSubmission,
  MeterAgentCase,
  UserDecision,
} from "./types/agent";
import { DEMO_MRM_CASES } from "./data/demoCases";
import {
  ANOMALY_CODE_DESC,
  REC_LABELS_TH,
  analyzeCaseRuleBased,
  analyzeCaseWithOptionalGemini,
} from "./services/aiAgentAnalyzer";
import {
  gasEnqueueAgentCommand,
  gasFetchCasesAndCommands,
  gasHealthCheck,
  gasSubmitDecision,
  gasSubmitFieldInspection,
  gasSyncAppSheetResults,
  gasSyncMasterSheet,
  gasUpsertCases,
  isGasConnected,
  loadLocalCases,
  loadLocalCommands,
  loadSettings,
  saveLocalCases,
  saveLocalCommands,
  saveSettings,
} from "./services/gasSyncService";
import { parseIm01SpreadsheetFile } from "./services/im01Importer";
import { UsageSparkChart } from "./components/UsageSparkChart";
import { SuperPinMap } from "./components/SuperPinMap";
import { ReplacementSlipModal } from "./components/ReplacementSlipModal";
import { FieldInspectionModal } from "./components/FieldInspectionModal";
import { FeederFilterSelect } from "./components/FeederFilter";
import { getSlaBadge } from "./services/sla";
import { feederLabel, matchesFeeder, type FeederFilter } from "./services/feeder";

type ActiveTab = "agent" | "review" | "map" | "ops" | "settings";

function nowBangkokStr(): string {
  return new Date().toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("review");
  const [settings, setSettings] = useState<AgentSettings>(() => loadSettings());
  const [cases, setCases] = useState<MeterAgentCase[]>(() => loadLocalCases() ?? DEMO_MRM_CASES);
  const [commands, setCommands] = useState<AgentCommand[]>(() => loadLocalCommands());

  // MRM Agent extraction parameters (06, 07, 09 | 1, 2, 3 เดือน)
  const [selectedCodes, setSelectedCodes] = useState<AnomalyCode[]>(["05", "06", "07", "09"]);
  const [selectedMonths, setSelectedMonths] = useState<AnomalyMonths[]>([1, 2, 3]);

  // Filters in Review tab
  const [filterCode, setFilterCode] = useState<"ALL" | AnomalyCode>("ALL");
  const [filterMonth, setFilterMonth] = useState<"ALL" | AnomalyMonths>("ALL");
  const [filterDecision, setFilterDecision] = useState<"ALL" | UserDecision>("ALL");
  const [filterFeeder, setFilterFeeder] = useState<FeederFilter>(() => {
    const saved = window.localStorage.getItem("pea-meter-filter-feeder");
    return saved && (saved === "ALL" || /^ACHM[0-9]{2}$/.test(saved))
      ? (saved as FeederFilter)
      : "ALL";
  });
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    window.localStorage.setItem("pea-meter-filter-feeder", filterFeeder);
  }, [filterFeeder]);

  // Per-case decision note drafts
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [baseboardDrafts, setBaseboardDrafts] = useState<Record<string, "ปรับปรุง M2" | "ปรับปรุง M4">>({});

  // Modals & UI feedback
  const [zoomPhotoCase, setZoomPhotoCase] = useState<MeterAgentCase | null>(null);
  const [slipCase, setSlipCase] = useState<MeterAgentCase | null>(null);
  const [fieldModalCase, setFieldModalCase] = useState<MeterAgentCase | null>(null);
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [healthResult, setHealthResult] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: "info" | "success" | "error" } | null>(
    null
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const connected = isGasConnected(settings);

  useEffect(() => {
    saveLocalCases(cases);
  }, [cases]);

  useEffect(() => {
    saveLocalCommands(commands);
  }, [commands]);

  const showToast = (text: string, kind: "info" | "success" | "error" = "info") => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), 4500);
  };

  // Summary metrics
  const stats = useMemo(() => {
    const total = cases.length;
    const pending = cases.filter((c) => c.userDecision === "PENDING").length;
    const defective = cases.filter(
      (c) => c.userDecision === "DEFECTIVE" || c.fieldResult.includes("ชำรุด")
    ).length;
    const mapPins = cases.filter(
      (c) => c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE"
    ).length;
    const scsQueue = cases.filter((c) => c.scsQueueStatus === "QUEUED").length;
    return { total, pending, defective, mapPins, scsQueue };
  }, [cases]);

  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (filterCode !== "ALL" && c.anomalyCode !== filterCode) return false;
      if (filterMonth !== "ALL" && c.anomalyMonths !== filterMonth) return false;
      if (filterDecision !== "ALL" && c.userDecision !== filterDecision) return false;
      if (!matchesFeeder(c.feeder, c.routeCode, filterFeeder)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${c.ca} ${c.peaMeter} ${c.sixDigit} ${c.customerName} ${c.address} ${c.reportedReason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cases, filterCode, filterMonth, filterDecision, filterFeeder, searchQuery]);

  const toggleCode = (code: AnomalyCode) => {
    setSelectedCodes((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code].sort()
    );
  };

  const toggleMonth = (m: AnomalyMonths) => {
    setSelectedMonths((prev) =>
      prev.includes(m)
        ? prev.length > 1
          ? prev.filter((x) => x !== m)
          : prev
        : [...prev, m].sort()
    );
  };

  // Pull from Google Sheets
  const handleSyncFromSheets = async () => {
    if (!connected) {
      showToast("กำลังใช้งานโหมดออฟไลน์/ตัวอย่าง — ตั้งค่า GAS URL ในแท็บตั้งค่าเพื่อซิงก์ Google Sheets จริง", "info");
      return;
    }
    setSyncing(true);
    try {
      const res = await gasFetchCasesAndCommands(settings);
      if (res.cases.length > 0) {
        const needsAnalysis: MeterAgentCase[] = [];
        const hydrated = res.cases.map((c) => {
          if (c.aiSummary && c.aiDetails?.usageInsight) return c;
          const details = analyzeCaseRuleBased({
            ca: c.ca,
            peaMeter: c.peaMeter,
            customerName: c.customerName,
            anomalyCode: c.anomalyCode,
            anomalyMonths: c.anomalyMonths,
            reportedReason: c.reportedReason,
            usageM3: c.usageM3,
            usageM2: c.usageM2,
            usageM1: c.usageM1,
            usageCurrent: c.usageCurrent,
            meterPhotoUrl: c.meterPhotoUrl,
          });
          const updated = {
            ...c,
            aiRecommendation: details.recommendation,
            aiConfidence: details.confidence,
            aiSummary: details.summary,
            aiDetails: details,
          };
          needsAnalysis.push(updated);
          return updated;
        });
        setCases(hydrated);
        if (needsAnalysis.length > 0) {
          await gasUpsertCases(settings, needsAnalysis);
        }
      }
      setCommands(res.commands || []);
      showToast(`ซิงก์ข้อมูลจาก Google Sheets สำเร็จ (${res.cases.length} เคส)`, "success");
    } catch (err) {
      showToast(`ซิงก์ไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
    }
  };

  // Auto-pull real cases from Google Sheets on startup whenever GAS is configured
  useEffect(() => {
    if (connected) {
      void handleSyncFromSheets();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const handleSyncMasterSheet = async () => {
    if (!connected) {
      showToast("กรุณาตั้งค่า GAS Web App URL และ Sync API Token ในแท็บตั้งค่าก่อน", "info");
      setActiveTab("settings");
      return;
    }
    setSyncing(true);
    try {
      const syncRes = await gasSyncMasterSheet(settings);
      await handleSyncFromSheets();
      showToast(
        `ดึงข้อมูลจากชีตหลัก "${syncRes.sourceSheet || "งานตรวจสอบมิเตอร์ชำรุดปี 70"}" สำเร็จ (ใหม่ ${syncRes.inserted ?? 0}, อัปเดต ${syncRes.updated ?? 0})`,
        "success"
      );
      setActiveTab("review");
    } catch {
      // Fallback: if GAS Web App has not yet been redeployed with syncMasterSheet, pull existing AgentCases
      await handleSyncFromSheets();
      setActiveTab("review");
    } finally {
      setSyncing(false);
    }
  };

  // Push local cases up to Google Sheets
  const handlePushCasesToSheets = async (targetCases = cases) => {
    if (!connected) {
      showToast("บันทึกไว้ในเครื่องมือถือแล้ว (เชื่อมต่อ GAS เพื่ออัปเดตลง Google Sheets จริง)", "info");
      return;
    }
    setSyncing(true);
    try {
      const res = await gasUpsertCases(settings, targetCases);
      showToast(`อัปเดต Google Sheets สำเร็จ (เพิ่มใหม่ ${res.inserted}, อัปเดต ${res.updated})`, "success");
    } catch (err) {
      showToast(`ส่งข้อมูลเข้าชีตไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
    }
  };

  // Trigger Office PC MRM IM01 Agent (05/06/07/09, 1-3 months)
  const handleTriggerMrmAgent = async () => {
    const payload = {
      codes: selectedCodes,
      months: selectedMonths,
      feeder: filterFeeder === "ALL" ? "" : filterFeeder,
    };
    const localCmd: AgentCommand = {
      commandId: `CMD-${Date.now()}`,
      createdAt: nowBangkokStr(),
      commandType: "PULL_MRM_IM01",
      payload,
      requestedBy: settings.operatorName,
      status: connected ? "QUEUED" : "DONE",
      workerId: connected ? "รอเครื่องสำนักงานรับงาน" : "Demo Mobile Agent",
      updatedAt: nowBangkokStr(),
      resultMessage: connected
        ? `ส่งคำสั่งดึง MRM รหัส ${selectedCodes.join(",")} (${selectedMonths.join(",")} เดือน) ให้เครื่องสำนักงานแล้ว`
        : `จำลองการดึง MRM รหัส ${selectedCodes.join(",")} (${selectedMonths.join(",")} เดือน) และวิเคราะห์ด้วย AI Agent เรียบร้อย`,
    };

    if (connected) {
      setSyncing(true);
      try {
        const res = await gasEnqueueAgentCommand(
          settings,
          "PULL_MRM_IM01",
          payload,
          settings.operatorName
        );
        localCmd.commandId = res.commandId;
        setCommands((prev) => [localCmd, ...prev]);
        showToast(
          `ส่งคำสั่ง ${res.commandId} ให้ MRM Agent เครื่องสำนักงานแล้ว — เมื่อดึงเสร็จจะซิงก์เข้ามือถืออัตโนมัติ`,
          "success"
        );
      } catch (err) {
        showToast(`ส่งคำสั่งไม่สำเร็จ: ${(err as Error).message}`, "error");
      } finally {
        setSyncing(false);
      }
    } else {
      const demoMatched = DEMO_MRM_CASES.filter(
        (c) =>
          selectedCodes.includes(c.anomalyCode) &&
          selectedMonths.includes(c.anomalyMonths) &&
          matchesFeeder(c.feeder, c.routeCode, filterFeeder)
      );
      setCases((prev) => {
        const map = new Map(prev.map((p) => [p.caseId, p]));
        demoMatched.forEach((d) => {
          if (!map.has(d.caseId)) map.set(d.caseId, d);
        });
        return Array.from(map.values());
      });
      setCommands((prev) => [localCmd, ...prev]);
      showToast(
        `Agent ดึงและวิเคราะห์ข้อมูลตัวอย่าง รหัส ${selectedCodes.join(",")} (${selectedMonths.join(",")} ด.) สำเร็จ ${demoMatched.length} รายการ`,
        "success"
      );
      setActiveTab("review");
    }
  };

  const handleTriggerUcubeAgent = async () => {
    if (!connected) {
      showToast("ตั้งค่า GAS URL เพื่อส่งคำสั่งดึงรายงาน U-CUBE ทั้ง 2 กลุ่มไปยังเครื่องสำนักงาน", "info");
      return;
    }
    setSyncing(true);
    try {
      const res = await gasEnqueueAgentCommand(
        settings,
        "PULL_UCUBE_REPORTS",
        {
          reportGroups: ["MONTHLY_7D", "ABNORMAL_OVER_1M"],
          anomalyCodes: ["05", "06", "07", "09"],
          feeder: filterFeeder === "ALL" ? "" : filterFeeder,
        },
        settings.operatorName
      );
      setCommands((prev) => [{
        commandId: res.commandId,
        createdAt: res.createdAt,
        commandType: "PULL_UCUBE_REPORTS",
        payload: { reportGroups: ["MONTHLY_7D", "ABNORMAL_OVER_1M"] },
        requestedBy: settings.operatorName,
        status: res.status as AgentCommand["status"],
        workerId: "รอเครื่องสำนักงานรับงาน",
        updatedAt: res.createdAt,
        resultMessage: "ส่งคำสั่งดึงรายงานประจำเดือนและรายการผิดปกติเกิน 1 เดือนแล้ว",
      }, ...prev]);
      showToast("ส่งคำสั่งดึงรายงาน U-CUBE ทั้ง 2 กลุ่มให้เครื่องสำนักงานแล้ว", "success");
    } catch (err) {
      showToast(`ส่งคำสั่ง U-CUBE ไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
    }
  };

  // Import IM01 Excel/CSV directly on mobile browser
  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSyncing(true);
    try {
      const importedCases = await parseIm01SpreadsheetFile(file, selectedCodes, selectedMonths);
      const parsed = importedCases.filter((meterCase) =>
        matchesFeeder(meterCase.feeder, meterCase.routeCode, filterFeeder)
      );
      if (parsed.length === 0) {
        showToast(
          `ไม่พบรายการรหัส ${selectedCodes.join("/")} (${selectedMonths.join(",")} เดือน) ในไฟล์ ${file.name}`,
          "error"
        );
      } else {
        setCases((prev) => {
          const map = new Map(prev.map((p) => [p.caseId, p]));
          parsed.forEach((p) => map.set(p.caseId, p));
          return Array.from(map.values());
        });
        if (connected) {
          await gasUpsertCases(settings, parsed);
        }
        showToast(
          `นำเข้าและให้ AI Agent วิเคราะห์ ${parsed.length} รายการจาก ${file.name} สำเร็จ!`,
          "success"
        );
        setActiveTab("review");
      }
    } catch (err) {
      showToast(`อ่านไฟล์ไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Re-run AI Agent analysis (supports Gemini Vision if key configured)
  const handleRerunAi = async (c: MeterAgentCase) => {
    setBusyCaseId(c.caseId);
    try {
      const details = await analyzeCaseWithOptionalGemini(
        c,
        settings.geminiApiKey,
        settings.geminiModel
      );
      setCases((prev) =>
        prev.map((item) =>
          item.caseId === c.caseId
            ? {
                ...item,
                aiRecommendation: details.recommendation,
                aiConfidence: details.confidence,
                aiSummary: details.summary,
                aiDetails: details,
                updatedAt: nowBangkokStr(),
              }
            : item
        )
      );
      showToast(
        `AI Agent (${details.engine}) วิเคราะห์ CA ${c.ca} เสร็จแล้ว → แนะนำ "${details.recommendationTh}" (${details.confidence}%)`,
        "success"
      );
    } finally {
      setBusyCaseId(null);
    }
  };

  // Human-in-the-Loop Decision Routing (NORMAL | DEFECTIVE | FIELD_INSPECT)
  const handleUserDecision = async (
    c: MeterAgentCase,
    decision: Exclude<UserDecision, "PENDING">
  ) => {
    setBusyCaseId(c.caseId);
    const note = (noteDrafts[c.caseId] ?? c.decisionNote ?? "").trim();
    const ts = nowBangkokStr();

    let replacementDocNo = c.replacementDocNo;
    let replacementPdfUrl = c.replacementPdfUrl;
    let scsQueueStatus = c.scsQueueStatus;
    let fieldStatus = c.fieldStatus;

    if (decision === "DEFECTIVE") {
      if (!replacementDocNo) {
        replacementDocNo = `REP-${ts.replace(/\D/g, "").slice(0, 14)}-${c.ca.slice(-4)}`;
      }
      scsQueueStatus = "QUEUED";
    } else if (decision === "NORMAL") {
      scsQueueStatus = "QUEUED";
    } else if (decision === "FIELD_INSPECT") {
      fieldStatus = "PINNED";
    }

    if (connected) {
      try {
        const res = await gasSubmitDecision(settings, {
          caseId: c.caseId,
          ca: c.ca,
          decision,
          decisionBy: settings.operatorName,
          decisionNote: note,
          baseboardWorkType: baseboardDrafts[c.caseId] || c.baseboardWorkType || "",
        });
        if (res.replacementDocNo) replacementDocNo = res.replacementDocNo;
        if (res.replacementPdfUrl) replacementPdfUrl = res.replacementPdfUrl;
      } catch (err) {
        showToast(`บันทึกในเครื่องแล้ว แต่ซิงก์ GAS ขัดข้อง: ${(err as Error).message}`, "error");
      }
    }

    const updatedCase: MeterAgentCase = {
      ...c,
      userDecision: decision,
      decisionBy: settings.operatorName,
      decisionAt: ts,
      decisionNote: note,
      baseboardWorkType: decision === "FIELD_INSPECT"
        ? baseboardDrafts[c.caseId] || c.baseboardWorkType || "ปรับปรุง M2"
        : c.baseboardWorkType,
      replacementDocNo,
      replacementPdfUrl,
      scsQueueStatus,
      fieldStatus,
      finalSource: "INITIAL_ANALYSIS",
      updatedAt: ts,
    };

    setCases((prev) => prev.map((item) => (item.caseId === c.caseId ? updatedCase : item)));
    setBusyCaseId(null);

    if (decision === "DEFECTIVE") {
      showToast(
        `ตัดสินใจ "ชำรุด" CA ${c.ca} → สร้างใบสับเปลี่ยน ${replacementDocNo} + ส่งเข้าคิว SCS Agent + อัปเดตชีตแล้ว`,
        "success"
      );
      setSlipCase(updatedCase);
    } else if (decision === "FIELD_INSPECT") {
      showToast(
        `ตัดสินใจ "ตรวจสอบหน้างาน" CA ${c.ca} → ปักหมุดลง "หมุดเทพๆ (MAP)" และแท็บ AppSheet แล้ว`,
        "success"
      );
    } else {
      showToast(
        `ตัดสินใจ "ปกติ" CA ${c.ca} → ส่งเข้าคิว SCS Agent เตรียมปิดใบงาน + อัปเดตชีตแล้ว`,
        "success"
      );
    }
  };

  // Field inspection submission (Web Browser -> Google Sheets + auto route)
  const handleSubmitFieldInspection = async (payload: FieldInspectionSubmission) => {
    setSyncing(true);
    const ts = nowBangkokStr();
    const isDefective = payload.fieldResult.includes("ชำรุด");

    let remoteDocNo = "";
    let remotePdfUrl = "";
    if (connected) {
      try {
        const res = await gasSubmitFieldInspection(settings, payload);
        remoteDocNo = res.replacementDocNo || "";
        remotePdfUrl = res.replacementPdfUrl || "";
      } catch (err) {
        showToast(`บันทึกในเครื่องแล้ว แต่ซิงก์ GAS ขัดข้อง: ${(err as Error).message}`, "error");
      }
    }

    setCases((prev) =>
      prev.map((item) => {
        if (item.caseId !== payload.caseId) return item;
        const docNo = isDefective
          ? remoteDocNo ||
            item.replacementDocNo ||
            `REP-${ts.replace(/\D/g, "").slice(0, 14)}-${item.ca.slice(-4)}`
          : item.replacementDocNo;
        return {
          ...item,
          latitude: payload.latitude ?? item.latitude,
          longitude: payload.longitude ?? item.longitude,
          latLong:
            payload.latitude != null && payload.longitude != null
              ? `${payload.latitude.toFixed(6)},${payload.longitude.toFixed(6)}`
              : item.latLong,
          fieldStatus: "INSPECTED",
          fieldResult: payload.fieldResult,
          fieldReading: payload.actualReading,
          fieldSealIntact: payload.sealIntact,
          fieldNote: payload.fieldNote,
          baseboardWorkType: payload.baseboardWorkType || item.baseboardWorkType,
          fieldPhotoUrl: payload.fieldPhotoUrl || item.fieldPhotoUrl,
          fieldInspectedBy: payload.inspectedBy,
          fieldInspectedAt: ts,
          replacementDocNo: docNo,
          replacementPdfUrl: remotePdfUrl || item.replacementPdfUrl,
          scsQueueStatus: "QUEUED",
          finalSource: "WEB_FIELD",
          updatedAt: ts,
        };
      })
    );

    setSyncing(false);
    setFieldModalCase(null);
    showToast(
      `บันทึกผลตรวจหน้างาน CA ${payload.ca} (${payload.fieldResult}) อัปเดตชีตและส่งคิว SCS แล้ว`,
      "success"
    );
  };

  // Trigger SCS Agent Prepare-Close Queue
  const handleTriggerScsAgent = async () => {
    const queued = cases.filter(
      (c) => c.scsQueueStatus === "QUEUED" && matchesFeeder(c.feeder, c.routeCode, filterFeeder)
    );
    if (queued.length === 0) {
      showToast("ยังไม่มีรายการในคิว SCS Agent", "info");
      return;
    }

    const cmd: AgentCommand = {
      commandId: `CMD-SCS-${Date.now()}`,
      createdAt: nowBangkokStr(),
      commandType: "RUN_SCS_PREPARE",
      payload: {
        count: queued.length,
        cas: queued.map((q) => q.ca),
        feeder: filterFeeder === "ALL" ? "" : filterFeeder,
      },
      requestedBy: settings.operatorName,
      status: connected ? "QUEUED" : "DONE",
      workerId: connected ? "รอเครื่องสำนักงานรับงาน" : "Demo SCS Agent",
      updatedAt: nowBangkokStr(),
      resultMessage: `เตรียมปิดใบงาน SCS จำนวน ${queued.length} รายการ (หยุดรอผู้ใช้กดยืนยันปิดงานจริงทุกใบตามกติกาเหล็ก)`,
    };

    if (connected) {
      setSyncing(true);
      try {
        const res = await gasEnqueueAgentCommand(
          settings,
          "RUN_SCS_PREPARE",
          cmd.payload,
          settings.operatorName
        );
        cmd.commandId = res.commandId;
        setCommands((prev) => [cmd, ...prev]);
        showToast(
          `ส่งคิวปิดงาน SCS ${queued.length} ใบให้เครื่องสำนักงานแล้ว (Agent จะหยุดรอผู้ใช้กดปิดจริงทุกใบ)`,
          "success"
        );
      } catch (err) {
        showToast(`ส่งคำสั่ง SCS ไม่สำเร็จ: ${(err as Error).message}`, "error");
      } finally {
        setSyncing(false);
      }
    } else {
      setCases((prev) =>
        prev.map((c) =>
          c.scsQueueStatus === "QUEUED" && matchesFeeder(c.feeder, c.routeCode, filterFeeder)
            ? { ...c, scsQueueStatus: "PREPARED" }
            : c
        )
      );
      setCommands((prev) => [cmd, ...prev]);
      showToast(
        `จำลอง SCS Agent เตรียมร่างปิดใบงาน ${queued.length} ใบแล้ว — รอผู้ใช้ยืนยันปิดจริงใน scs.pea.co.th`,
        "success"
      );
    }
  };

  const handleSyncAppSheet = async () => {
    if (!connected) {
      showToast(
        "เมื่อเชื่อมต่อ GAS แล้ว ปุ่มนี้จะดึงผลตรวจที่ช่างกรอกผ่าน AppSheet (แท็บ FieldMapPins) อัปเดตเข้าชีตหลักอัตโนมัติ",
        "info"
      );
      return;
    }
    setSyncing(true);
    try {
      const res = await gasSyncAppSheetResults(settings);
      await handleSyncFromSheets();
      showToast(`ซิงก์ผลตรวจสอบจาก AppSheet สำเร็จ ${res.synced} รายการ`, "success");
    } catch (err) {
      showToast(`ซิงก์ AppSheet ไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleHealthCheck = async () => {
    if (!connected) {
      setHealthResult("กรุณากรอก GAS Web App URL และ Sync API Token ก่อนทดสอบ");
      return;
    }
    setSyncing(true);
    try {
      const res = await gasHealthCheck(settings);
      setHealthResult(
        `เชื่อมต่อสำเร็จ! ชีต: ${res.spreadsheetName || "-"} | เวลาเซิร์ฟเวอร์: ${res.serverTime || "-"}`
      );
      showToast("เชื่อมต่อ Google Sheets & GAS สำเร็จ", "success");
    } catch (err) {
      setHealthResult(`เชื่อมต่อไม่สำเร็จ: ${(err as Error).message}`);
      showToast(`เชื่อมต่อไม่สำเร็จ: ${(err as Error).message}`, "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveSettings = () => {
    saveSettings(settings);
    showToast("บันทึกการตั้งค่าเรียบร้อยแล้ว", "success");
  };

  return (
    <div className="app-shell">
      {/* Top PEA Mobile Browser Header */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-badge">
            <Bot size={20} />
          </div>
          <div>
            <div className="brand-title">PEA Agent Browser</div>
            <div className="brand-sub">U-CUBE SLA 7 วัน • MRM 05/06/07/09 • AI วิเคราะห์ • หมุดเทพๆ • SCS</div>
          </div>
        </div>
        <div className="topbar-right">
          <button
            type="button"
            className={`conn-pill ${connected ? "conn-on" : "conn-demo"}`}
            onClick={() => (connected ? handleSyncFromSheets() : setActiveTab("settings"))}
            disabled={syncing}
          >
            {connected ? <Cloud size={15} /> : <CloudOff size={15} />}
            <span>{connected ? (syncing ? "กำลังซิงก์..." : "Sheets Online") : "Demo / ตั้งค่า"}</span>
          </button>
        </div>
      </header>

      {/* Quick KPI Strip */}
      <div className="kpi-strip">
        <button type="button" className="kpi-pill" onClick={() => { setFilterDecision("PENDING"); setActiveTab("review"); }}>
          <span className="kpi-num">{stats.pending}</span>
          <span className="kpi-label">รอตัดสินใจ</span>
        </button>
        <button type="button" className="kpi-pill kpi-red" onClick={() => setActiveTab("ops")}>
          <span className="kpi-num">{stats.defective}</span>
          <span className="kpi-label">ชำรุด/สับเปลี่ยน</span>
        </button>
        <button type="button" className="kpi-pill kpi-amber" onClick={() => setActiveTab("map")}>
          <span className="kpi-num">{stats.mapPins}</span>
          <span className="kpi-label">หมุดเทพๆ MAP</span>
        </button>
        <button type="button" className="kpi-pill kpi-purple" onClick={() => setActiveTab("ops")}>
          <span className="kpi-num">{stats.scsQueue}</span>
          <span className="kpi-label">คิว SCS</span>
        </button>
      </div>

      {/* Toast Notification */}
      {toast && <div className={`toast toast-${toast.kind}`}>{toast.text}</div>}

      {/* Main Content Area */}
      <main className="main-content">
        {/* ==================== TAB 1: MRM AGENT COMMAND CENTER ==================== */}
        {activeTab === "agent" && (
          <div className="stack-gap">
            <section className="section-card">
              <div className="section-head-row">
                <div>
                  <h2 className="section-title">
                    <Bot size={20} /> ศูนย์สั่งงาน MRM Agent (mrm.pea.co.th)
                  </h2>
                  <p className="section-sub">
                    ดึงรายงานมิเตอร์ผิดปกติรหัส 05, 06, 07, 09 (1–3 เดือน) พร้อมข้อมูลและรูปหน้ามิเตอร์เพื่อวิเคราะห์เบื้องต้น
                  </p>
                </div>
              </div>

              <div className="agent-filter-box">
                <FeederFilterSelect value={filterFeeder} onChange={setFilterFeeder} cases={cases} />
                <div className="filter-label">1. เลือกรหัสความผิดปกติ (IM01):</div>
                <div className="chip-row">
                  {(["05", "06", "07", "09"] as AnomalyCode[]).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`chip ${selectedCodes.includes(code) ? "chip-active" : ""}`}
                      onClick={() => toggleCode(code)}
                    >
                      รหัส {code}
                    </button>
                  ))}
                </div>
                <div className="code-hints">
                  {selectedCodes.map((c) => (
                    <div key={c} className="pin-meta">• {ANOMALY_CODE_DESC[c]}</div>
                  ))}
                </div>

                <div className="filter-label" style={{ marginTop: 12 }}>
                  2. เลือกระยะเวลาความผิดปกติ:
                </div>
                <div className="chip-row">
                  {([1, 2, 3] as AnomalyMonths[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip ${selectedMonths.includes(m) ? "chip-active" : ""}`}
                      onClick={() => toggleMonth(m)}
                    >
                      ผิดปกติ {m} เดือน
                    </button>
                  ))}
                </div>
              </div>

              <div className="checklist-6">
                <div className="filter-label">ข้อมูล 6 หมวดที่ Agent ค้นหาอัตโนมัติต่อ CA:</div>
                <div className="grid-6">
                  <span>✓ ข้อมูลผู้ใช้ไฟ</span>
                  <span>✓ สถิติย้อนหลัง 3 เดือน</span>
                  <span>✓ ข้อมูลมิเตอร์</span>
                  <span>✓ รูปถ่ายหน้ามิเตอร์</span>
                  <span>✓ สาเหตุผิดปกติ 05/06/07/09</span>
                  <span>✓ พิกัด Lat / Long</span>
                </div>
              </div>

              <div className="agent-cta-stack">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={handleTriggerMrmAgent}
                  disabled={syncing}
                >
                  <Sparkles size={20} />
                  สั่ง MRM Agent ดึงข้อมูล & วิเคราะห์ทันที
                </button>

                <div className="cta-row-2">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleSyncMasterSheet}
                    disabled={syncing}
                  >
                    <FileSpreadsheet size={18} />
                    ดึงรายการจริงจากชีตหลักปี 70
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleTriggerUcubeAgent}
                    disabled={syncing || !connected}
                  >
                    <RefreshCw size={18} />
                    สั่ง U-CUBE ดึงรายงาน 2 กลุ่ม
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={syncing}
                  >
                    <Upload size={18} />
                    นำเข้าไฟล์ IM01 (.xlsx/.csv)
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setCases(DEMO_MRM_CASES);
                      showToast("โหลดชุดข้อมูลตัวอย่าง 05/06/07/09 (1-3 เดือน) ครบ 5 เคสแล้ว", "success");
                      setActiveTab("review");
                    }}
                  >
                    <RefreshCw size={18} />
                    โหลดเคสตัวอย่าง
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: "none" }}
                  onChange={handleFileImport}
                />
              </div>

              <div className="iron-rule-note">
                <ShieldCheck size={16} />
                <span>
                  <strong>กติกาเหล็ก กฟภ. ปี 70:</strong> การเข้าเว็บ mrm.pea.co.th / scs.pea.co.th รันผ่านคอมพิวเตอร์สำนักงาน (<code>mobile_agent_bridge.py</code>) แบบเปิดหน้าต่างจริง ผู้ใช้ Login เอง ไม่เก็บรหัสผ่าน ไม่ข้าม CAPTCHA และหยุดรอผู้ใช้กดยืนยันปิดใบงาน SCS จริงทุกใบ
                </span>
              </div>
            </section>

            {/* 4-Agent Status Cards */}
            <section className="section-card">
              <h3 className="sub-heading">สถานะ Agent 4 บทบาท</h3>
              <div className="agent-grid">
                <div className="agent-tile">
                  <strong>1. MRM Extraction Agent</strong>
                  <span>ดึง IM01 รหัส 05/06/07/09 + รายละเอียด 6 หมวด</span>
                  <em className="tag-ok">{connected ? "เชื่อมต่อ Bridge" : "พร้อมใช้ (Demo/File)"}</em>
                </div>
                <div className="agent-tile">
                  <strong>2. AI Analyzer Agent</strong>
                  <span>วิเคราะห์ 3 เดือน + รูปหน้ามิเตอร์ + สาเหตุ</span>
                  <em className="tag-ok">
                    {settings.geminiApiKey ? `Gemini (${settings.geminiModel})` : "Rule-Based AI พร้อม"}
                  </em>
                </div>
                <div className="agent-tile">
                  <strong>3. หมุดเทพๆ MAP Agent</strong>
                  <span>ปักพิกัด Lat/Long + Export KML + AppSheet</span>
                  <em className="tag-amber">{stats.mapPins} หมุดในแผนที่</em>
                </div>
                <div className="agent-tile">
                  <strong>4. SCS Close-Ticket Agent</strong>
                  <span>เตรียมปิดงาน scs.pea.co.th (หยุดรอยืนยัน)</span>
                  <em className="tag-purple">{stats.scsQueue} รายการรอคิว</em>
                </div>
              </div>
            </section>

            {/* Recent Commands Log */}
            <section className="section-card">
              <div className="section-head-row">
                <h3 className="sub-heading">ประวัติคำสั่งงาน Agent ล่าสุด</h3>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleSyncFromSheets}
                  disabled={syncing}
                >
                  <RefreshCw size={14} /> รีเฟรช
                </button>
              </div>
              {commands.length === 0 ? (
                <div className="pin-meta">ยังไม่มีคำสั่งงาน — กดปุ่ม "สั่ง MRM Agent" ด้านบนเพื่อเริ่มต้น</div>
              ) : (
                <div className="cmd-list">
                  {commands.slice(0, 8).map((cmd) => (
                    <div key={cmd.commandId} className="cmd-item">
                      <div>
                        <strong>{cmd.commandType}</strong>{" "}
                        <span className={`status-pill status-${cmd.status.toLowerCase()}`}>
                          {cmd.status}
                        </span>
                        <div className="pin-meta">{cmd.resultMessage}</div>
                      </div>
                      <div className="pin-meta">{cmd.createdAt}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ==================== TAB 2: AI ANALYSIS & USER DECISION ==================== */}
        {activeTab === "review" && (
          <div className="stack-gap">
            <section className="section-card filter-card">
              <div className="search-box">
                <Search size={18} />
                <input
                  type="search"
                  placeholder="ค้นหา CA, เลขมิเตอร์ PEA, ชื่อผู้ใช้ไฟ..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div className="chip-row">
                <FeederFilterSelect value={filterFeeder} onChange={setFilterFeeder} cases={cases} />
                {(["ALL", "05", "06", "07", "09"] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    className={`chip ${filterCode === code ? "chip-active" : ""}`}
                    onClick={() => setFilterCode(code)}
                  >
                    {code === "ALL" ? "ทุกรหัส" : `รหัส ${code}`}
                  </button>
                ))}
                {([1, 2, 3] as AnomalyMonths[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`chip ${filterMonth === m ? "chip-active" : ""}`}
                    onClick={() => setFilterMonth((prev) => (prev === m ? "ALL" : m))}
                  >
                    {m} เดือน
                  </button>
                ))}
              </div>

              <div className="chip-row">
                {(
                  [
                    ["ALL", "ทุกสถานะ"],
                    ["PENDING", "รอตัดสินใจ"],
                    ["DEFECTIVE", "ชำรุด"],
                    ["FIELD_INSPECT", "ตรวจหน้างาน"],
                    ["NORMAL", "ปกติ"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`chip ${filterDecision === val ? "chip-purple" : ""}`}
                    onClick={() => setFilterDecision(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>

            {filteredCases.length === 0 ? (
              <div className="empty-box">ไม่พบรายการที่ตรงกับเงื่อนไขการกรอง</div>
            ) : (
              filteredCases.map((c) => {
                const isBusy = busyCaseId === c.caseId;
                return (
                  <article key={c.caseId} className="case-card">
                    {/* Card Header */}
                    <div className="case-head">
                      <div className="badge-row">
                        <span className={`code-badge code-${c.anomalyCode}`}>
                          รหัส {c.anomalyCode} • {c.anomalyMonths} เดือน
                        </span>
                        {feederLabel(c.feeder || c.routeCode) && (
                          <span className="status-pill status-field">
                            {feederLabel(c.feeder || c.routeCode)}
                          </span>
                        )}
                        {c.userDecision === "PENDING" ? (
                          <span className="status-pill status-pending">รอคุณตัดสินใจ</span>
                        ) : c.userDecision === "DEFECTIVE" ? (
                          <span className="status-pill status-defective">ตัดสินใจ: ชำรุด</span>
                        ) : c.userDecision === "FIELD_INSPECT" ? (
                          <span className="status-pill status-field">ปักหมุดตรวจหน้างาน</span>
                        ) : (
                          <span className="status-pill status-normal">ตัดสินใจ: ปกติ</span>
                        )}
                      </div>
                      <span className="pin-meta">สาย {c.routeCode || "-"}</span>
                    </div>
                    {getSlaBadge(c.slaDueDate) && (
                      <div className="sla-badge">
                        SLA 7 วัน • {getSlaBadge(c.slaDueDate)}
                      </div>
                    )}
                    {c.anomalyGroup && (
                      <div className="pin-meta">กลุ่มรายงาน U-CUBE: {c.anomalyGroup}</div>
                    )}

                    {/* 1. Customer Info + 3. Meter Info */}
                    <div className="case-identity">
                      <h3 className="case-customer">{c.customerName}</h3>
                      <div className="info-grid">
                        <div>
                          <span className="info-k">CA:</span> <strong>{c.ca}</strong>
                        </div>
                        <div>
                          <span className="info-k">PEA มิเตอร์:</span>{" "}
                          <strong>{c.peaMeter || "-"}</strong> ({c.sixDigit || "-"})
                        </div>
                        <div>
                          <span className="info-k">รุ่น/ขนาด:</span>{" "}
                          {[c.meterBrand, c.ampSize, c.phaseWireVolt].filter(Boolean).join(" • ") || "-"}
                        </div>
                        <div>
                          <span className="info-k">พิกัด Lat/Long:</span>{" "}
                          <code>{c.latLong || "ไม่มีพิกัด"}</code>
                        </div>
                      </div>
                      <div className="pin-meta">📍 {c.address || "-"}</div>
                    </div>

                    {/* 5. Reported Anomaly Reason */}
                    <div className="reported-box">
                      <strong>สาเหตุที่รายงานเข้ามา (MRM):</strong> {c.reportedReason}
                    </div>

                    {/* 2. 3-Month Usage Stats + 4. Meter Face Photo */}
                    <div className="evidence-grid">
                      <UsageSparkChart
                        usageM3={c.usageM3}
                        usageM2={c.usageM2}
                        usageM1={c.usageM1}
                        usageCurrent={c.usageCurrent}
                      />

                      <div className="photo-card">
                        <div className="photo-card-label">รูปถ่ายหน้ามิเตอร์</div>
                        {c.meterPhotoUrl ? (
                          <button
                            type="button"
                            className="photo-zoom-btn"
                            onClick={() => setZoomPhotoCase(c)}
                          >
                            <img src={c.meterPhotoUrl} alt={`หน้ามิเตอร์ ${c.peaMeter}`} />
                            <span className="photo-zoom-hint">แตะเพื่อขยายดู</span>
                          </button>
                        ) : (
                          <div className="no-photo">ไม่พบรูปถ่ายหน้ามิเตอร์ในรายงาน</div>
                        )}
                      </div>
                    </div>

                    {/* AI Agent Preliminary Analysis */}
                    <div className={`ai-box ai-${c.aiRecommendation.toLowerCase()}`}>
                      <div className="ai-box-head">
                        <div className="ai-title">
                          <Sparkles size={17} />
                          <span>
                            Agent วิเคราะห์เบื้องต้น: <strong>{REC_LABELS_TH[c.aiRecommendation]}</strong>{" "}
                            (มั่นใจ {c.aiConfidence}%)
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => handleRerunAi(c)}
                          disabled={isBusy}
                        >
                          {isBusy ? "กำลังวิเคราะห์..." : "วิเคราะห์ใหม่"}
                        </button>
                      </div>
                      <p className="ai-summary">{c.aiSummary}</p>
                      <ul className="ai-reasons">
                        <li><strong>สถิติ 3 เดือน:</strong> {c.aiDetails.usageInsight}</li>
                        <li><strong>รูปหน้ามิเตอร์:</strong> {c.aiDetails.photoInsight}</li>
                        <li><strong>สาเหตุรหัส {c.anomalyCode}:</strong> {c.aiDetails.reasonInsight}</li>
                      </ul>
                    </div>

                    {/* Decision Note + Human-in-the-Loop 3-Way Decision Gate */}
                    <div className="decision-panel">
                      {(c.anomalyCode === "05" || c.userDecision === "FIELD_INSPECT") && (
                        <label className="form-group">
                          งานปรับปรุงไม้แป้น
                          <select
                            value={baseboardDrafts[c.caseId] || c.baseboardWorkType || "ปรับปรุง M2"}
                            onChange={(e) =>
                              setBaseboardDrafts((prev) => ({
                                ...prev,
                                [c.caseId]: e.target.value as "ปรับปรุง M2" | "ปรับปรุง M4",
                              }))
                            }
                          >
                            <option value="ปรับปรุง M2">ปรับปรุง M2</option>
                            <option value="ปรับปรุง M4">ปรับปรุง M4</option>
                          </select>
                        </label>
                      )}
                      <input
                        type="text"
                        className="decision-note-input"
                        placeholder="หมายเหตุเพิ่มเติมก่อนตัดสินใจ (ไม่บังคับ)..."
                        value={noteDrafts[c.caseId] ?? c.decisionNote ?? ""}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({ ...prev, [c.caseId]: e.target.value }))
                        }
                      />

                      <div className="decision-buttons">
                        <button
                          type="button"
                          className={`btn-decide decide-normal ${c.userDecision === "NORMAL" ? "selected" : ""}`}
                          disabled={isBusy}
                          onClick={() => handleUserDecision(c, "NORMAL")}
                        >
                          <CheckCircle2 size={18} />
                          <span>ปกติ</span>
                          <small>ส่งคิว SCS ปิดงาน</small>
                        </button>

                        <button
                          type="button"
                          className={`btn-decide decide-defective ${c.userDecision === "DEFECTIVE" ? "selected" : ""}`}
                          disabled={isBusy}
                          onClick={() => handleUserDecision(c, "DEFECTIVE")}
                        >
                          <Wrench size={18} />
                          <span>ชำรุด</span>
                          <small>ใบสับเปลี่ยน + SCS</small>
                        </button>

                        <button
                          type="button"
                          className={`btn-decide decide-field ${c.userDecision === "FIELD_INSPECT" ? "selected" : ""}`}
                          disabled={isBusy}
                          onClick={() => handleUserDecision(c, "FIELD_INSPECT")}
                        >
                          <MapPin size={18} />
                          <span>ตรวจหน้างาน</span>
                          <small>ปักหมุดเทพๆ MAP</small>
                        </button>
                      </div>

                      {/* Outcome links after decision */}
                      {(c.replacementDocNo || c.fieldStatus !== "NONE" || c.scsQueueStatus !== "NONE") && (
                        <div className="outcome-strip">
                          {c.replacementDocNo && (
                            <button
                              type="button"
                              className="chip chip-red"
                              onClick={() => setSlipCase(c)}
                            >
                              <FileText size={14} /> ใบสับเปลี่ยน: {c.replacementDocNo}
                            </button>
                          )}
                          {c.fieldStatus !== "NONE" && (
                            <button
                              type="button"
                              className="chip chip-amber"
                              onClick={() => setActiveTab("map")}
                            >
                              <MapPin size={14} /> ดูในหมุดเทพๆ ({c.fieldStatus === "INSPECTED" ? c.fieldResult : "รอตรวจ"})
                            </button>
                          )}
                          {c.scsQueueStatus !== "NONE" && (
                            <span className="chip chip-purple">
                              SCS: {c.scsQueueStatus}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* ==================== TAB 3: หมุดเทพๆ (INTERACTIVE MAP) ==================== */}
        {activeTab === "map" && (
          <SuperPinMap
            cases={cases}
            appSheetUrl={settings.appSheetUrl}
            onOpenFieldForm={(c) => setFieldModalCase(c)}
            onSyncAppSheet={handleSyncAppSheet}
            syncing={syncing}
          />
        )}

        {/* ==================== TAB 4: REPLACEMENT SLIPS, FIELD & SCS QUEUE ==================== */}
        {activeTab === "ops" && (
          <div className="stack-gap">
            {/* SCS Agent Queue */}
            <section className="section-card">
              <FeederFilterSelect value={filterFeeder} onChange={setFilterFeeder} cases={cases} />
              <div className="section-head-row">
                <div>
                  <h2 className="section-title">
                    <Send size={20} /> คิว SCS Agent (scs.pea.co.th)
                  </h2>
                  <p className="section-sub">
                    รวบรวมเคส "ปกติ" และ "ชำรุด" เพื่อส่งให้ SCS Agent เตรียมปิดใบงาน (หยุดรอผู้ใช้กดยืนยันปิดจริงทุกใบ)
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleTriggerScsAgent}
                  disabled={syncing || !cases.some(
                    (c) => c.scsQueueStatus === "QUEUED" && matchesFeeder(c.feeder, c.routeCode, filterFeeder)
                  )}
                >
                  <Send size={15} /> สั่ง SCS Agent ({cases.filter(
                    (c) => c.scsQueueStatus === "QUEUED" && matchesFeeder(c.feeder, c.routeCode, filterFeeder)
                  ).length})
                </button>
              </div>

              {cases.filter((c) => c.scsQueueStatus !== "NONE" && matchesFeeder(c.feeder, c.routeCode, filterFeeder)).length === 0 ? (
                <div className="pin-meta">
                  ยังไม่มีรายการในคิว SCS — ตัดสินใจ "ปกติ" หรือ "ชำรุด" ในแท็บวิเคราะห์เพื่อส่งเข้าคิว
                </div>
              ) : (
                <div className="ops-list">
                  {cases
                    .filter((c) => c.scsQueueStatus !== "NONE" && matchesFeeder(c.feeder, c.routeCode, filterFeeder))
                    .map((c) => (
                      <div key={c.caseId} className="ops-item">
                        <div>
                          <strong>{c.customerName}</strong>
                          <div className="pin-meta">
                            {feederLabel(c.feeder || c.routeCode) && `${feederLabel(c.feeder || c.routeCode)} • `}
                            CA {c.ca} • Ticket: {c.scsTicketId || "-"} • ผล:{" "}
                            {c.fieldResult || REC_LABELS_TH[c.userDecision === "PENDING" ? c.aiRecommendation : c.userDecision]}
                          </div>
                        </div>
                        <span className={`status-pill status-${c.scsQueueStatus.toLowerCase()}`}>
                          {c.scsQueueStatus}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* Meter Replacement Forms */}
            <section className="section-card">
              <h2 className="section-title">
                <FileText size={20} /> ใบสับเปลี่ยนมิเตอร์ชำรุด
              </h2>
              {cases.filter((c) => Boolean(c.replacementDocNo) && matchesFeeder(c.feeder, c.routeCode, filterFeeder)).length === 0 ? (
                <div className="pin-meta">ยังไม่มีใบสับเปลี่ยนมิเตอร์ชำรุด</div>
              ) : (
                <div className="ops-list">
                  {cases
                    .filter((c) => Boolean(c.replacementDocNo) && matchesFeeder(c.feeder, c.routeCode, filterFeeder))
                    .map((c) => (
                      <div key={c.caseId} className="ops-item">
                        <div>
                          <strong>{c.replacementDocNo}</strong> — {c.customerName}
                          <div className="pin-meta">
                            {feederLabel(c.feeder || c.routeCode) && `${feederLabel(c.feeder || c.routeCode)} • `}
                            CA {c.ca} • PEA {c.peaMeter} • รหัส {c.anomalyCode} ({c.anomalyMonths} ด.)
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setSlipCase(c)}
                        >
                          เปิดใบสับเปลี่ยน
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {/* Field Inspection Queue */}
            <section className="section-card">
              <div className="section-head-row">
                <div>
                  <h2 className="section-title">
                    <ClipboardList size={20} /> บันทึกผลตรวจสอบหน้างาน (Web / AppSheet)
                  </h2>
                  <p className="section-sub">
                    ผลจากการวิเคราะห์ขั้นแรกและการตรวจหน้างานจะอัปเดตลง Google Sheets ครบทุกชีต
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleSyncAppSheet}
                  disabled={syncing}
                >
                  ซิงก์ AppSheet
                </button>
              </div>

              {cases.filter((c) => (c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE") && matchesFeeder(c.feeder, c.routeCode, filterFeeder)).length === 0 ? (
                <div className="pin-meta">ยังไม่มีรายการออกไปตรวจสอบหน้างาน</div>
              ) : (
                <div className="ops-list">
                  {cases
                    .filter((c) => (c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE") && matchesFeeder(c.feeder, c.routeCode, filterFeeder))
                    .map((c) => (
                      <div key={c.caseId} className="ops-item">
                        <div>
                          <strong>{c.customerName}</strong>
                          <div className="pin-meta">
                            {feederLabel(c.feeder || c.routeCode) && `${feederLabel(c.feeder || c.routeCode)} • `}
                            CA {c.ca} • {c.fieldStatus === "INSPECTED" ? `ตรวจแล้ว: ${c.fieldResult} (${c.fieldReading ?? "-"} kWh)` : "รอออกไปตรวจหน้างาน"}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => setFieldModalCase(c)}
                        >
                          {c.fieldStatus === "INSPECTED" ? "แก้ไขผลตรวจ" : "บันทึกผลตรวจ"}
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ==================== TAB 5: SETTINGS & GOOGLE SHEETS SYNC ==================== */}
        {activeTab === "settings" && (
          <div className="stack-gap">
            <section className="section-card">
              <h2 className="section-title">
                <Settings size={20} /> เชื่อมต่อ Google Sheets, AppSheet และ AI Vision
              </h2>
              <p className="section-sub">
                ค่าที่ตั้งจะเก็บไว้เฉพาะในเบราว์เซอร์เครื่องมือถือนี้เท่านั้น (ไม่บันทึกรหัสผ่านหรือ Token ลงโค้ดตามกติกาเหล็ก)
              </p>

              <div className="field-form">
                <div className="form-group">
                  <label htmlFor="gasUrl">GAS Web App URL (Deploy จากโฟลเดอร์ gas/)</label>
                  <input
                    id="gasUrl"
                    type="url"
                    placeholder="https://script.google.com/macros/s/.../exec"
                    value={settings.gasWebhookUrl}
                    onChange={(e) => setSettings({ ...settings, gasWebhookUrl: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="gasToken">SYNC_API_TOKEN (ตรงกับ Script Properties และ .env)</label>
                  <input
                    id="gasToken"
                    type="password"
                    placeholder="กรอก SYNC_API_TOKEN ของคุณ"
                    value={settings.gasSyncToken}
                    onChange={(e) => setSettings({ ...settings, gasSyncToken: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="appSheetUrl">AppSheet App URL (ลิงก์เปิดแอปบันทึกผลหน้างาน)</label>
                  <input
                    id="appSheetUrl"
                    type="url"
                    placeholder="https://www.appsheet.com/start/..."
                    value={settings.appSheetUrl}
                    onChange={(e) => setSettings({ ...settings, appSheetUrl: e.target.value })}
                  />
                </div>

                <div className="form-grid-2">
                  <div className="form-group">
                    <label htmlFor="opName">ชื่อผู้ตัดสินใจ / ผู้ปฏิบัติงาน</label>
                    <input
                      id="opName"
                      type="text"
                      value={settings.operatorName}
                      onChange={(e) => setSettings({ ...settings, operatorName: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="opPos">ตำแหน่ง</label>
                    <input
                      id="opPos"
                      type="text"
                      value={settings.operatorPosition}
                      onChange={(e) => setSettings({ ...settings, operatorPosition: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="geminiKey">
                    Gemini API Key (ตัวเลือกเสริมสำหรับวิเคราะห์ภาพถ่ายหน้ามิเตอร์ด้วย Vision AI)
                  </label>
                  <input
                    id="geminiKey"
                    type="password"
                    placeholder="เว้นว่างได้ — หากไม่กรอกจะใช้ PEA Rule-Based AI อัตโนมัติ"
                    value={settings.geminiApiKey}
                    onChange={(e) => setSettings({ ...settings, geminiApiKey: e.target.value })}
                  />
                </div>

                <div className="cta-row-2">
                  <button type="button" className="btn btn-primary" onClick={handleSaveSettings}>
                    บันทึกการตั้งค่า
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleHealthCheck}
                    disabled={syncing}
                  >
                    ทดสอบเชื่อมต่อ Sheets
                  </button>
                </div>

                {healthResult && <div className="health-banner">{healthResult}</div>}

                <div className="cta-row-2" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleSyncFromSheets}
                    disabled={syncing}
                  >
                    <RefreshCw size={16} /> ดึงเคสจาก Google Sheets
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => handlePushCasesToSheets(cases)}
                    disabled={syncing}
                  >
                    <FileSpreadsheet size={16} /> อัปเดตเคสทั้งหมดลงชีต
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Bottom Mobile Navigation Bar */}
      <nav className="bottom-nav" aria-label="เมนูหลัก">
        <button
          type="button"
          className={`nav-btn ${activeTab === "agent" ? "active" : ""}`}
          onClick={() => setActiveTab("agent")}
        >
          <Bot size={20} />
          <span>MRM Agent</span>
        </button>
        <button
          type="button"
          className={`nav-btn ${activeTab === "review" ? "active" : ""}`}
          onClick={() => setActiveTab("review")}
        >
          <Sparkles size={20} />
          <span>วิเคราะห์ ({stats.pending})</span>
        </button>
        <button
          type="button"
          className={`nav-btn ${activeTab === "map" ? "active" : ""}`}
          onClick={() => setActiveTab("map")}
        >
          <MapPin size={20} />
          <span>หมุดเทพๆ ({stats.mapPins})</span>
        </button>
        <button
          type="button"
          className={`nav-btn ${activeTab === "ops" ? "active" : ""}`}
          onClick={() => setActiveTab("ops")}
        >
          <Send size={20} />
          <span>หน้างาน/SCS</span>
        </button>
        <button
          type="button"
          className={`nav-btn ${activeTab === "settings" ? "active" : ""}`}
          onClick={() => setActiveTab("settings")}
        >
          <Settings size={20} />
          <span>ตั้งค่า</span>
        </button>
      </nav>

      {/* Photo Zoom Modal */}
      {zoomPhotoCase && (
        <div className="modal-backdrop" onClick={() => setZoomPhotoCase(null)}>
          <div className="modal-sheet photo-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>รูปถ่ายหน้ามิเตอร์ • {zoomPhotoCase.peaMeter}</h3>
                <div className="pin-meta">CA {zoomPhotoCase.ca} — {zoomPhotoCase.customerName}</div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setZoomPhotoCase(null)}>
                <X size={20} />
              </button>
            </div>
            <img src={zoomPhotoCase.meterPhotoUrl} alt="หน้ามิเตอร์ขยายใหญ่" className="zoom-img" />
            {zoomPhotoCase.photoObservation && (
              <div className="pin-reason-box">
                <strong>ข้อสังเกตจากภาพ:</strong> {zoomPhotoCase.photoObservation}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Replacement Slip Modal */}
      {slipCase && (
        <ReplacementSlipModal
          meterCase={slipCase}
          operatorName={settings.operatorName}
          operatorPosition={settings.operatorPosition}
          onClose={() => setSlipCase(null)}
        />
      )}

      {/* Field Inspection Recording Modal */}
      {fieldModalCase && (
        <FieldInspectionModal
          meterCase={fieldModalCase}
          operatorName={settings.operatorName}
          appSheetUrl={settings.appSheetUrl}
          submitting={syncing}
          onSubmit={handleSubmitFieldInspection}
          onClose={() => setFieldModalCase(null)}
        />
      )}
    </div>
  );
}
