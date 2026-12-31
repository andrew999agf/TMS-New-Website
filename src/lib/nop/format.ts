/** Money for NOP screens: "$1,201.32", negatives in parentheses "($1,399.50)". */
export function fmtMoney(v: number | string | null | undefined, opts: { blankZero?: boolean } = {}): string {
  if (v == null || v === "") return "";
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n)) return "";
  if (opts.blankZero && n === 0) return "";
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `($${s})` : `$${s}`;
}
export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00Z`) : new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" });
}
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
