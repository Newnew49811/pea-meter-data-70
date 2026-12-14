export function getSlaBadge(dueDate?: string): string | null {
  if (!dueDate) return null;
  const [year, month, day] = dueDate.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return null;
  const dueDay = Date.UTC(year, month - 1, day);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const todayParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const today = Date.UTC(Number(todayParts.year), Number(todayParts.month) - 1, Number(todayParts.day));
  const days = Math.ceil((dueDay - today) / 86400000);
  if (days < 0) return `เกินกำหนด ${Math.abs(days)} วัน`;
  if (days < 2) return "เร่งด่วน < 2 วัน";
  return `เหลือ ${days} วัน`;
}
