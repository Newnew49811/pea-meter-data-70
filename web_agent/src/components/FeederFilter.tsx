import { FEEDER_CODES, feederLabel, type FeederFilter } from "../services/feeder";

interface FeederFilterProps {
  value: FeederFilter;
  onChange: (value: FeederFilter) => void;
}

export function FeederFilterSelect({ value, onChange }: FeederFilterProps) {
  return (
    <label className="feeder-filter">
      <span>กรองหัวสาย</span>
      <select value={value} onChange={(event) => onChange(event.target.value as FeederFilter)}>
        <option value="ALL">ทั้งหมด</option>
        {FEEDER_CODES.map((code) => (
          <option key={code} value={code}>{feederLabel(code)}</option>
        ))}
      </select>
    </label>
  );
}
