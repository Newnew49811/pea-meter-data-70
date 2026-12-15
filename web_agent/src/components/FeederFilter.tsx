import {
  FEEDER_CODES,
  feederLabel,
  getAvailableFeederCodes,
  type FeederCode,
  type FeederFilter,
} from "../services/feeder";
import type { MeterAgentCase } from "../types/agent";

interface FeederFilterProps {
  value: FeederFilter;
  onChange: (value: FeederFilter) => void;
  cases?: MeterAgentCase[];
}

export function FeederFilterSelect({ value, onChange, cases = [] }: FeederFilterProps) {
  const availableCodes = getAvailableFeederCodes(cases);
  const codes = availableCodes.length > 0
    ? availableCodes
    : FEEDER_CODES;

  return (
    <label className="feeder-filter">
      <span>กรองหัวสาย</span>
      <select value={value} onChange={(event) => onChange(event.target.value as FeederFilter)}>
        <option value="ALL">ทั้งหมด</option>
        {codes.map((code: FeederCode) => (
          <option key={code} value={code}>{feederLabel(code)}</option>
        ))}
      </select>
    </label>
  );
}
