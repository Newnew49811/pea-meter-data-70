import type { FC } from "react";
import { computeAvgAndDelta } from "../services/aiAgentAnalyzer";

interface UsageSparkChartProps {
  usageM3: number;
  usageM2: number;
  usageM1: number;
  usageCurrent: number;
}

export const UsageSparkChart: FC<UsageSparkChartProps> = ({
  usageM3,
  usageM2,
  usageM1,
  usageCurrent,
}) => {
  const { avg3m, deltaPct } = computeAvgAndDelta(usageM3, usageM2, usageM1, usageCurrent);
  const points = [
    { label: "ย้อนหลัง 3 ด.", value: usageM3, isCurrent: false },
    { label: "ย้อนหลัง 2 ด.", value: usageM2, isCurrent: false },
    { label: "ย้อนหลัง 1 ด.", value: usageM1, isCurrent: false },
    { label: "เดือนนี้", value: usageCurrent, isCurrent: true },
  ];
  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const deltaClass =
    deltaPct <= -50 ? "delta-bad" : deltaPct >= 100 ? "delta-warn" : "delta-ok";

  return (
    <div className="usage-card">
      <div className="usage-header">
        <div>
          <span className="usage-title">สถิติการใช้ไฟย้อนหลัง 3 เดือน</span>
          <div className="usage-avg">เฉลี่ย 3 เดือน: {avg3m.toLocaleString()} kWh</div>
        </div>
        <span className={`delta-badge ${deltaClass}`}>
          {deltaPct >= 0 ? "+" : ""}
          {deltaPct}%
        </span>
      </div>

      <div className="usage-bars" aria-label="กราฟแท่งสถิติการใช้ไฟฟ้า">
        {points.map((pt) => {
          const pct = Math.max(6, Math.round((pt.value / maxVal) * 100));
          return (
            <div key={pt.label} className="usage-bar-col">
              <div className="usage-bar-val">{pt.value.toLocaleString()}</div>
              <div className="usage-bar-track">
                <div
                  className={`usage-bar-fill ${pt.isCurrent ? "is-current" : ""}`}
                  style={{ height: `${pct}%` }}
                />
              </div>
              <div className="usage-bar-label">{pt.label}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
