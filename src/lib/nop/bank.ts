import { createHash } from "node:crypto";

/**
 * Bank statement CSV handling for NOP. Pure functions (no database), so the
 * import's preview, its duplicate checks and the seed import all agree.
 *
 * The bank's CSV columns are: Date, Type, Description, Category, Amount,
 * Balance, Note. Dates are MM-DD-YYYY, there may be a space after commas,
 * money out is negative, and the file may start with a byte-order mark.
 */
export type BankRow = {
  line: number;          // line number in the file, for messages
  date: string;          // YYYY-MM-DD
  type: string;
  description: string;
  category: string;
  cents: number;         // money in positive, money out negative
  balanceCents: number | null;
  note: string;
  pending: boolean;
};

/** Upper-case, single spaces: "POS:12/29          SPECTRUM" and "POS:12/29 SPECTRUM" are the same text. */
export function normDesc(s: string): string {
  return String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();
}

/**
 * What makes a bank line the same line: the account, date, amount, full
 * description and running balance. Two real charges with the same amount on
 * the same day differ in their description or running balance, so both are kept.
 */
export function bankFingerprint(bankAccountId: number, date: string, cents: number, description: string, balanceCents: number | null): string {
  return createHash("sha256")
    .update([bankAccountId, date, (cents / 100).toFixed(2), normDesc(description), balanceCents == null ? "" : (balanceCents / 100).toFixed(2)].join("|"))
    .digest("hex");
}

/** Split one CSV line, honoring quotes; "a, b" and "a,b" are the same. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** "$1,234.56", "-1234.56", "(1,234.56)" → cents. */
export function parseMoney(s: string): number | null {
  const t = String(s ?? "").trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t.replace(/^\$/, ""));
  const n = Number(t.replace(/[()$,\s-]/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

function parseDate(s: string): string | null {
  const t = s.trim();
  let m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return m ? t : null;
}

export function parseBankCsv(text: string): { rows: BankRow[]; errors: string[] } {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const errors: string[] = [];
  const headerIdx = lines.findIndex((l) => l.trim());
  if (headerIdx < 0) return { rows: [], errors: ["The file is empty."] };
  const header = splitCsvLine(lines[headerIdx]).map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const need = ["date", "description", "amount"];
  const missing = need.filter((n) => col(n) < 0);
  if (missing.length) return { rows: [], errors: [`The file needs these columns: Date, Type, Description, Category, Amount, Balance, Note. Missing: ${missing.join(", ")}.`] };
  const rows: BankRow[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const c = splitCsvLine(lines[i]);
    const get = (n: string) => (col(n) >= 0 ? c[col(n)] ?? "" : "");
    const date = parseDate(get("date"));
    const cents = parseMoney(get("amount"));
    if (!date || cents == null) { errors.push(`Line ${i + 1}: could not read the date or amount.`); continue; }
    const type = get("type");
    rows.push({
      line: i + 1, date, type, description: get("description"), category: get("category"), cents,
      balanceCents: parseMoney(get("balance")), note: get("note"), pending: /pending/i.test(type),
    });
  }
  return { rows, errors };
}

/** A short key for "the same vendor": "POS:12/29 SPECTRUM SAINT LOUIS MO" → "SPECTRUM SAINT". */
export function vendorKey(description: string): string {
  const d = normDesc(description)
    .replace(/^POS:\d{1,2}\/\d{1,2}\s*/, "")
    .replace(/^(DEBIT CARD PURCHASE|CHECKCARD|PURCHASE)\s+/, "")
    .replace(/[#*]\S*/g, " ")
    .replace(/\b[A-Z0-9]*\d[A-Z0-9]*\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return d.split(" ").slice(0, 2).join(" ");
}

/** A readable vendor name for a ledger line, from the bank's description. */
export function vendorName(description: string): string {
  const k = vendorKey(description);
  return k ? k.replace(/\b([A-Z])([A-Z]*)\b/g, (_, a: string, b: string) => a + b.toLowerCase()) : description.slice(0, 60);
}

/** Money moved to or from an owner's personal account (for example checking ending 0394). */
export function isOwnerTransfer(description: string, personalLast4: string[] = ["0394"]): boolean {
  const d = normDesc(description);
  return /TRANSFER/.test(d) && personalLast4.some((l4) => d.includes(l4));
}
