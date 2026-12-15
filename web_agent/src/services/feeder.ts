export type FeederCode = `ACHM${string}`;
export type FeederFilter = "ALL" | FeederCode;

export const FEEDER_CODES: FeederCode[] = Array.from(
  { length: 10 },
  (_, index) => `ACHM0${index}` as FeederCode
);

export function parseFeederCode(value: unknown): FeederCode | "" {
  const text = String(value ?? "").trim().toUpperCase();
  const match =
    text.match(/^(ACHM[0-9]{2})/) ?? text.match(/\((ACHM[0-9]{2})\)$/);
  return match ? (match[1] as FeederCode) : "";
}

export function getAvailableFeederCodes(
  cases: Array<{ feeder?: unknown; routeCode?: unknown }>
): FeederCode[] {
  const available = new Set<FeederCode>();
  for (const meterCase of cases) {
    const feeder = parseFeederCode(meterCase.feeder);
    const routeCode = parseFeederCode(meterCase.routeCode);
    if (feeder) available.add(feeder);
    if (routeCode) available.add(routeCode);
  }
  return [...available].sort();
}

export function feederLabel(value: unknown): string {
  const code = parseFeederCode(value);
  return code ? `หัวสาย ${Number(code.slice(4))} (${code})` : "";
}

export function matchesFeeder(
  feeder: unknown,
  routeCode: unknown,
  filter: FeederFilter
): boolean {
  if (filter === "ALL") return true;
  return parseFeederCode(feeder) === filter || parseFeederCode(routeCode) === filter;
}
