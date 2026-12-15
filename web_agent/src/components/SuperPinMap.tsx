import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Download,
  ExternalLink,
  Layers,
  MapPin,
  Navigation,
} from "lucide-react";
import type { MeterAgentCase } from "../types/agent";
import { exportSuperPinsKml } from "../services/im01Importer";
import { FeederFilterSelect } from "./FeederFilter";
import { feederLabel, matchesFeeder, type FeederFilter } from "../services/feeder";
import { getSlaBadge } from "../services/sla";

interface SuperPinMapProps {
  cases: MeterAgentCase[];
  appSheetUrl: string;
  onOpenFieldForm: (meterCase: MeterAgentCase) => void;
  onSyncAppSheet: () => void;
  syncing: boolean;
}

function getPinColor(c: MeterAgentCase): string {
  if (c.fieldStatus === "INSPECTED") {
    return c.fieldResult.includes("ชำรุด") ? "#74045F" : "#15803d";
  }
  if (c.anomalyCode === "09") return "#dc2626";
  if (c.anomalyCode === "05") return "#d4a017";
  if (c.anomalyCode === "06") return "#d97706";
  return "#2563eb";
}

function createPinIcon(c: MeterAgentCase): L.DivIcon {
  const color = getPinColor(c);
  const doneMark = c.fieldStatus === "INSPECTED" ? "✓" : c.anomalyCode;
  return L.divIcon({
    className: "super-pin-wrapper",
    html: `<div style="
      width: 36px; height: 36px; border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg); background: ${color};
      border: 3px solid #ffffff; box-shadow: 0 4px 12px rgba(0,0,0,0.35);
      display: flex; align-items: center; justify-content: center;
    "><span style="
      transform: rotate(45deg); color: #ffffff; font-weight: 800;
      font-size: 12px; font-family: 'Noto Sans Thai', sans-serif;
    ">${doneMark}</span></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -34],
  });
}

export function SuperPinMap({
  cases,
  appSheetUrl,
  onOpenFieldForm,
  onSyncAppSheet,
  syncing,
}: SuperPinMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [satelliteMode, setSatelliteMode] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [pinFilter, setPinFilter] = useState<"ALL" | "PENDING" | "DONE">("ALL");
  const [feederFilter, setFeederFilter] = useState<FeederFilter>("ALL");

  const pinnedCases = useMemo(() => {
    return cases.filter((c) => {
      const isField = c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE";
      if (!isField) return false;
      if (!matchesFeeder(c.feeder, c.routeCode, feederFilter)) return false;
      if (pinFilter === "PENDING") return c.fieldStatus !== "INSPECTED";
      if (pinFilter === "DONE") return c.fieldStatus === "INSPECTED";
      return true;
    });
  }, [cases, feederFilter, pinFilter]);

  const selectedCase = useMemo(
    () => pinnedCases.find((c) => c.caseId === selectedPinId) ?? pinnedCases[0] ?? null,
    [pinnedCases, selectedPinId]
  );

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [13.865, 100.518],
      zoom: 12,
      zoomControl: true,
    });
    mapRef.current = map;
    markersLayerRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Switch tile layer (Street OSM vs Satellite Esri)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const url = satelliteMode
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
      : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
    const attribution = satelliteMode
      ? "Tiles &copy; Esri"
      : "&copy; OpenStreetMap contributors";

    tileLayerRef.current = L.tileLayer(url, { attribution, maxZoom: 19 }).addTo(map);
  }, [satelliteMode]);

  // Render markers
  useEffect(() => {
    const map = mapRef.current;
    const group = markersLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const bounds: Array<[number, number]> = [];

    pinnedCases.forEach((c) => {
      if (c.latitude === null || c.longitude === null) return;
      bounds.push([c.latitude, c.longitude]);
      const marker = L.marker([c.latitude, c.longitude], { icon: createPinIcon(c) });
      marker.on("click", () => setSelectedPinId(c.caseId));
      marker.bindTooltip(`${feederLabel(c.feeder || c.routeCode)} | ${c.anomalyCode} | ${c.customerName}`, {
        direction: "top",
        offset: [0, -32],
      });
      marker.addTo(group);
    });

    if (bounds.length > 0) {
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15 });
    }
  }, [pinnedCases]);

  const handleLocateMe = () => {
    if (!navigator.geolocation || !mapRef.current) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude, longitude } = pos.coords;
      mapRef.current?.setView([latitude, longitude], 15);
      if (markersLayerRef.current) {
        L.circleMarker([latitude, longitude], {
          radius: 9,
          fillColor: "#0ea5e9",
          color: "#ffffff",
          weight: 3,
          fillOpacity: 1,
        })
          .bindTooltip("ตำแหน่งปัจจุบันของคุณ")
          .addTo(markersLayerRef.current);
      }
    });
  };

  return (
    <div className="map-page">
      <div className="section-card map-toolbar-card">
        <div className="map-toolbar-top">
          <div>
            <h2 className="section-title">
              <MapPin size={20} /> หมุดเทพๆ (MAP ตรวจสอบหน้างาน)
            </h2>
            <p className="section-sub">
              รวมพิกัด lat/long งานที่ตัดสินใจ "ออกไปตรวจสอบหน้างาน" ({pinnedCases.length} หมุด)
            </p>
          </div>
          <div className="map-actions-inline">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setSatelliteMode((v) => !v)}
            >
              <Layers size={16} />
              {satelliteMode ? "แผนที่ถนน" : "ดาวเทียม"}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={handleLocateMe}>
              <Compass size={16} />
              GPS ฉัน
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => exportSuperPinsKml(pinnedCases)}
              disabled={pinnedCases.length === 0}
            >
              <Download size={16} />
              KML
            </button>
          </div>
        </div>

        <div className="chip-row">
          <FeederFilterSelect value={feederFilter} onChange={setFeederFilter} cases={cases} />
          <button
            type="button"
            className={`chip ${pinFilter === "ALL" ? "chip-active" : ""}`}
            onClick={() => setPinFilter("ALL")}
          >
            ทั้งหมด ({cases.filter((c) => c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE").length})
          </button>
          <button
            type="button"
            className={`chip ${pinFilter === "PENDING" ? "chip-active" : ""}`}
            onClick={() => setPinFilter("PENDING")}
          >
            รอตรวจหน้างาน ({cases.filter((c) => (c.userDecision === "FIELD_INSPECT" || c.fieldStatus !== "NONE") && c.fieldStatus !== "INSPECTED").length})
          </button>
          <button
            type="button"
            className={`chip ${pinFilter === "DONE" ? "chip-active" : ""}`}
            onClick={() => setPinFilter("DONE")}
          >
            ตรวจแล้ว ({cases.filter((c) => c.fieldStatus === "INSPECTED").length})
          </button>
          <button
            type="button"
            className="chip chip-purple"
            onClick={onSyncAppSheet}
            disabled={syncing}
          >
            ซิงก์ผลจาก AppSheet
          </button>
        </div>
      </div>

      <div className="map-canvas-wrap">
        <div ref={mapContainerRef} className="leaflet-canvas" />
        <div className="map-legend">
          <span><i style={{ background: "#d97706" }} /> รหัส 06</span>
          <span><i style={{ background: "#d4a017" }} /> รหัส 05</span>
          <span><i style={{ background: "#2563eb" }} /> รหัส 07</span>
          <span><i style={{ background: "#dc2626" }} /> รหัส 09</span>
          <span><i style={{ background: "#15803d" }} /> ตรวจแล้ว(ปกติ)</span>
          <span><i style={{ background: "#74045F" }} /> ตรวจแล้ว(ชำรุด)</span>
        </div>
      </div>

      {selectedCase ? (
        <div className="section-card selected-pin-card">
          <div className="pin-card-head">
            <div>
              <div className="badge-row">
                <span className={`code-badge code-${selectedCase.anomalyCode}`}>
                  รหัส {selectedCase.anomalyCode} • {selectedCase.anomalyMonths} เดือน
                </span>
                {feederLabel(selectedCase.feeder || selectedCase.routeCode) && (
                  <span className="status-pill status-field">
                    {feederLabel(selectedCase.feeder || selectedCase.routeCode)}
                  </span>
                )}
                {selectedCase.fieldStatus === "INSPECTED" ? (
                  <span className="status-pill status-done">
                    <CheckCircle2 size={14} /> ตรวจแล้ว: {selectedCase.fieldResult}
                  </span>
                ) : (
                  <span className="status-pill status-pending">รอตรวจสอบหน้างาน</span>
                )}
              </div>
              <h3 className="pin-customer">{selectedCase.customerName}</h3>
              <div className="pin-meta">
                CA: <strong>{selectedCase.ca}</strong> • PEA: <strong>{selectedCase.peaMeter || "-"}</strong>
              </div>
              <div className="pin-meta">{selectedCase.address}</div>
              <div className="pin-meta">
                พิกัด: <code>{selectedCase.latLong || "ไม่มีพิกัด"}</code>
              </div>
              {getSlaBadge(selectedCase.slaDueDate) && (
                <div className="sla-badge">{getSlaBadge(selectedCase.slaDueDate)}</div>
              )}
              {selectedCase.baseboardWorkType && (
                <div className="pin-meta">งานไม้แป้น: <strong>{selectedCase.baseboardWorkType}</strong></div>
              )}
            </div>
            {selectedCase.meterPhotoUrl && (
              <img
                src={selectedCase.meterPhotoUrl}
                alt="หน้ามิเตอร์"
                className="pin-thumb"
              />
            )}
          </div>

          <div className="pin-reason-box">
            <strong>สรุป AI Agent:</strong> {selectedCase.aiSummary}
          </div>

          <div className="pin-action-grid">
            {selectedCase.latitude !== null && selectedCase.longitude !== null && (
              <a
                className="btn btn-secondary"
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedCase.latitude},${selectedCase.longitude}`}
                target="_blank"
                rel="noreferrer"
              >
                <Navigation size={18} />
                นำทาง Google Maps
              </a>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onOpenFieldForm(selectedCase)}
            >
              <ClipboardCheck size={18} />
              บันทึกผลตรวจ (เว็บเบราว์เซอร์)
            </button>
            {appSheetUrl.trim() && (
              <a
                className="btn btn-outline"
                href={appSheetUrl.trim()}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={18} />
                เปิดบันทึกใน AppSheet
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="empty-box">
          ยังไม่มีหมุดในแผนที่ — ไปที่แท็บ <strong>วิเคราะห์</strong> แล้วกดเลือก{" "}
          <strong>"ออกไปตรวจสอบหน้างาน"</strong> เพื่อปักหมุดลงหมุดเทพๆ อัตโนมัติ
        </div>
      )}

      {pinnedCases.length > 0 && (
        <div className="section-card">
          <h3 className="sub-heading">รายการหมุดทั้งหมด ({pinnedCases.length})</h3>
          <div className="pin-list">
            {pinnedCases.map((c) => (
              <button
                key={c.caseId}
                type="button"
                className={`pin-list-item ${selectedCase?.caseId === c.caseId ? "active" : ""}`}
                onClick={() => {
                  setSelectedPinId(c.caseId);
                  if (c.latitude !== null && c.longitude !== null && mapRef.current) {
                    mapRef.current.setView([c.latitude, c.longitude], 16, { animate: true });
                  }
                }}
              >
                <div>
                  <strong>{c.customerName}</strong>
                  <div className="pin-meta">
                    {feederLabel(c.feeder || c.routeCode) && `${feederLabel(c.feeder || c.routeCode)} • `}
                    CA {c.ca} • รหัส {c.anomalyCode} ({c.anomalyMonths} ด.) • {c.latLong || "ไม่มีพิกัด"}
                  </div>
                </div>
                <span className={`status-pill ${c.fieldStatus === "INSPECTED" ? "status-done" : "status-pending"}`}>
                  {c.fieldStatus === "INSPECTED" ? c.fieldResult : "รอตรวจ"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
