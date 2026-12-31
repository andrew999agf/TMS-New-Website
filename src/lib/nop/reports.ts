import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rowsOf, type Runner } from "./audit";
import { computeStatements, propertyShortName, type Statements } from "./statements";
import { leaseDetail } from "./leases";
import { loanDetail } from "./loans";

/**
 * The reports beyond the financial statements: general ledger, rent roll,
 * loans, owner activity, payments by vendor (1099 review) and income and
 * expense by property in the Schedule E layout. All cash basis, in cents,
 * built from the same ledger as the statements.
 */

type Obj = Record<string, unknown>;
const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? "").slice(0, 10));

/* ---------- comparison ranges ---------- */

export type CompareMode = "none" | "prior" | "year";
const addMonths = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10); };
const monthEnd = (iso: string) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** The range to compare with: the period just before (same number of months, or days), or the same dates a year earlier. */
export function compareRange(from: string, to: string, mode: CompareMode): { from: string; to: string } | null {
  if (mode === "none") return null;
  if (mode === "year") { const f = addMonths(from, -12), t = to === monthEnd(to) ? monthEnd(addMonths(to, -12)) : addMonths(to, -12); return { from: f, to: t }; }
  if (from.endsWith("-01") && to === monthEnd(to)) {
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    const f = addMonths(from, -months);
    return { from: f, to: addDays(from, -1) };
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

/* ---------- general ledger ---------- */

export type LedgerFilter = { account?: string; property?: string; vendor?: string };
export type GlAccount = { account: string; name: string; type: string; opening: number; lines: { entryId: number; date: string; description: string; vendor: string; property: string; debit: number; credit: number; balance: number }[]; closing: number; debit: number; credit: number };

const debitNormal = (type: string) => type === "Asset" || type === "Expense";

export async function generalLedger(run: Runner, from: string, to: string, f: LedgerFilter = {}): Promise<GlAccount[]> {
  const yearStart = `${from.slice(0, 4)}-01-01`;
  const where = sql`${f.account ? sql`and l.account_number = ${f.account}` : sql``}
    ${f.property === "none" ? sql`and l.property_id is null` : f.property ? sql`and p.code = ${f.property}` : sql``}
    ${f.vendor ? sql`and (l.vendor ilike ${"%" + f.vendor + "%"} or t.description ilike ${"%" + f.vendor + "%"} or e.memo ilike ${"%" + f.vendor + "%"})` : sql``}`;
  const opening = rowsOf<Obj>(await run.execute(sql`
    select l.account_number, sum(l.debit - l.credit) v from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted'
    join nop.account a on a.number = l.account_number left join nop.property p on p.id = l.property_id left join nop.bank_txn t on t.id = e.bank_txn_id
    where e.entry_date < ${from}::date and (a.type not in ('Income','Expense') or e.entry_date >= ${yearStart}::date) ${where}
    group by l.account_number`));
  const open = new Map(opening.map((r) => [String(r.account_number), c(r.v)]));
  const lines = rowsOf<Obj>(await run.execute(sql`
    select l.account_number, a.name, a.type, e.id entry_id, e.entry_date, coalesce(t.description, e.memo, '') description, coalesce(l.vendor, '') vendor, p.address, l.debit, l.credit
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    left join nop.property p on p.id = l.property_id left join nop.bank_txn t on t.id = e.bank_txn_id
    where e.entry_date between ${from}::date and ${to}::date ${where}
    order by l.account_number, e.entry_date, e.id, l.id`));
  const accounts = rowsOf<Obj>(await run.execute(sql`select number, name, type from nop.account order by number`));
  const out: GlAccount[] = [];
  for (const a of accounts) {
    const num = String(a.number);
    const mine = lines.filter((l) => l.account_number === num);
    const o = open.get(num) ?? 0;
    if (!mine.length && !o) continue;
    const sign = debitNormal(String(a.type)) ? 1 : -1;
    let bal = sign * o;
    const rows = mine.map((l) => {
      const d = c(l.debit), cr = c(l.credit);
      bal += sign * (d - cr);
      return { entryId: Number(l.entry_id), date: ymd(l.entry_date), description: String(l.description), vendor: String(l.vendor), property: l.address ? propertyShortName(String(l.address)) : "", debit: d, credit: cr, balance: bal };
    });
    out.push({ account: num, name: String(a.name), type: String(a.type), opening: sign * o, lines: rows, closing: bal, debit: rows.reduce((t, r) => t + r.debit, 0), credit: rows.reduce((t, r) => t + r.credit, 0) });
  }
  return out;
}

/* ---------- rent roll ---------- */

export type RentRollRow = { code: string; property: string; tenant: string; status: string; related: boolean; monthly: number; deposit: number; start: string | null; end: string | null; charged: number; received: number; balance: number };

export async function rentRoll(from: string, to: string): Promise<RentRollRow[]> {
  if (!db) return [];
  const codes = rowsOf<Obj>(await db.execute(sql`select code from nop.lease where direction = 'nop_collecting' order by id`)).map((r) => String(r.code));
  const out: RentRollRow[] = [];
  for (const code of codes) {
    const d = await leaseDetail(code);
    if (!d) continue;
    const l = d.lease;
    const live = d.charges.filter((x) => !x.waived);
    const charged = live.filter((x) => x.due >= from && x.due <= to).reduce((t, x) => t + x.amount, 0);
    const received = d.payments.filter((p) => p.date >= from && p.date <= to).reduce((t, p) => t + p.amount, 0);
    const balance = live.filter((x) => x.due <= to).reduce((t, x) => t + x.amount, 0) - d.payments.filter((p) => p.date <= to).reduce((t, p) => t + p.amount, 0);
    out.push({ code, property: propertyShortName(l.address), tenant: l.party ?? "", status: l.status, related: l.relatedParty, monthly: l.base + l.nnn, deposit: l.deposit, start: l.startsOn, end: l.endsOn, charged, received, balance });
  }
  return out;
}

/* ---------- loans ---------- */

export type LoanReportRow = { code: string; direction: string; party: string; holder: string | null; property: string; rate: number; confirmed: boolean; start: number; added: number; principal: number; interest: number; end: number; account: string | null; accountBalance: number | null };
export type LoanReport = { rows: LoanReportRow[]; byYear: { year: number; code: string; label: string; interest: number; principal: number }[] };

export async function loanReport(run: Runner, from: string, to: string): Promise<LoanReport> {
  if (!db) return { rows: [], byYear: [] };
  const codes = rowsOf<Obj>(await run.execute(sql`select code from nop.loan order by direction desc, id`)).map((r) => String(r.code));
  const rows: LoanReportRow[] = [], byYear: LoanReport["byYear"] = [];
  for (const code of codes) {
    const d = await loanDetail(code);
    if (!d) continue;
    const L = d.loan;
    const paidBefore = (date: string) => d.payments.filter((p) => p.date < date).reduce((t, p) => t + p.principal, 0);
    const opening = L.balance + d.payments.reduce((t, p) => t + p.principal, 0); // balance before any payment in the books
    const inRange = d.payments.filter((p) => p.date >= from && p.date <= to);
    const noteAfter = L.noteDate > to;
    const start = noteAfter || L.noteDate >= from ? 0 : opening - paidBefore(from);
    const end = noteAfter ? 0 : opening - paidBefore(addDays(to, 1));
    let accountBalance: number | null = null;
    if (L.account) {
      const v = c(rowsOf<Obj>(await run.execute(sql`select coalesce(sum(l.debit - l.credit), 0) v from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' where l.account_number = ${L.account} and e.entry_date <= ${to}::date`))[0]?.v);
      accountBalance = L.direction === "nop_paying" ? -v : v;
    }
    rows.push({ code, direction: L.direction, party: L.party, holder: L.holder, property: L.address ? propertyShortName(L.address) : "", rate: L.rate, confirmed: L.confirmed, start, added: !noteAfter && L.noteDate >= from ? opening : 0, principal: inRange.reduce((t, p) => t + p.principal, 0), interest: inRange.reduce((t, p) => t + p.interest, 0), end, account: L.account, accountBalance });
    for (const y of d.byYear) if ((y.interest || y.principal) && y.year >= Number(from.slice(0, 4)) && y.year <= Number(to.slice(0, 4))) byYear.push({ year: y.year, code, label: `${L.holder ?? L.party}${L.address ? `, ${propertyShortName(L.address)}` : ""}`, interest: y.interest, principal: y.principal });
  }
  return { rows, byYear };
}

/* ---------- owner contributions and draws ---------- */

export type OwnerActivity = { accounts: { account: string; name: string; total: number }[]; lines: { date: string; account: string; name: string; description: string; amount: number }[] };

export async function ownerActivity(run: Runner, from: string, to: string): Promise<OwnerActivity> {
  const lines = rowsOf<Obj>(await run.execute(sql`
    select e.entry_date, l.account_number, a.name, coalesce(t.description, e.memo, l.note, '') description, l.credit - l.debit amount
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number left join nop.bank_txn t on t.id = e.bank_txn_id
    where a.type = 'Equity' and a.name !~* '^opening' and e.entry_date between ${from}::date and ${to}::date order by e.entry_date, e.id`)).map((r) => ({ date: ymd(r.entry_date), account: String(r.account_number), name: String(r.name), description: String(r.description), amount: c(r.amount) }));
  const accounts = [...new Map(lines.map((l) => [l.account, l.name])).entries()].sort().map(([account, name]) => ({ account, name, total: lines.filter((l) => l.account === account).reduce((t, l) => t + l.amount, 0) }));
  return { accounts, lines };
}

/* ---------- payments by vendor, for 1099 review ---------- */

export type VendorRow = { payee: string; kind: "interest" | "rent" | "services" | "other"; accounts: string[]; total: number; card: number; other: number; w9: string; mayNeed: string; note: string };
export type VendorReport = { year: number; threshold: number | null; thresholdSource: string | null; rows: VendorRow[] };

const SERVICE_ACCOUNTS = new Set(["6120", "6150", "6450", "6600"]);
const INTEREST_FORM_MIN = 60000; // Form 1099-INT: interest of $600 or more paid in the course of a business (IRS instructions for Form 1099-INT)

async function threshold(run: Runner, year: number): Promise<{ value: number | null; source: string | null }> {
  const sets = rowsOf<Obj>(await run.execute(sql`select payload from nop.tax_rule_set where status <> 'retired' order by (status = 'approved') desc, tax_year desc, version desc`));
  for (const s of sets) {
    const rules = ((s.payload as Obj)?.rules as Obj[] | undefined) ?? [];
    const hit = rules.find((r) => r.key === `form_1099_threshold_${year}`) ?? rules.find((r) => String(r.key).startsWith("form_1099_threshold"));
    if (hit && Number.isFinite(Number(hit.value))) return { value: Math.round(Number(hit.value) * 100), source: (hit.source as string) ?? null };
  }
  return { value: null, source: null };
}

export async function vendorReport(run: Runner, from: string, to: string): Promise<VendorReport> {
  const year = Number(to.slice(0, 4));
  const t = await threshold(run, year);
  // Interest goes to whoever held the note on the payment date.
  const lines = rowsOf<Obj>(await run.execute(sql`
    select l.account_number, l.debit - l.credit amount, coalesce(t.type, '') ttype, coalesce(t.description, '') descr, e.entry_date,
      coalesce(ct.name,
        case when l.account_number = '6300' then (
          select h.holder_name from nop.loan lo join nop.loan_holder h on h.loan_id = lo.id
          where (lo.id = l.loan_id or (l.loan_id is null and lo.property_id = l.property_id and lo.direction = 'nop_paying'))
            and (h.from_date is null or h.from_date <= e.entry_date) and (h.to_date is null or h.to_date > e.entry_date)
          order by h.from_date desc nulls last limit 1) end,
        nullif(l.vendor, ''), 'Not named') payee
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    left join nop.contact ct on ct.id = l.contact_id left join nop.bank_txn t on t.id = e.bank_txn_id
    where a.type = 'Expense' and e.entry_date between ${from}::date and ${to}::date`));
  const contacts = rowsOf<Obj>(await run.execute(sql`select name, tax_form_status from nop.contact`));
  const w9 = (payee: string) => {
    const p = payee.toLowerCase().split(/,\s*(?=p\.?\s?o\.?\s?box|\d)/)[0];
    const m = contacts.find((x) => String(x.name).toLowerCase() === p) ?? contacts.find((x) => String(x.name).toLowerCase().startsWith(p) || p.startsWith(String(x.name).toLowerCase().split(/,\s*(?=p\.?\s?o\.?\s?box|\d)/)[0]));
    return m ? String(m.tax_form_status) : "no contact";
  };
  const groups = new Map<string, VendorRow>();
  for (const l of lines) {
    const acct = String(l.account_number);
    const kind: VendorRow["kind"] = acct === "6300" ? "interest" : acct === "6550" ? "rent" : SERVICE_ACCOUNTS.has(acct) ? "services" : "other";
    const payee = String(l.payee).split(/,\s*(?=P\.?\s?O\.?\s?Box|\d)/i)[0].replace(/,\s*interest$/i, "");
    const key = `${payee}|${kind}`;
    const g = groups.get(key) ?? { payee, kind, accounts: [], total: 0, card: 0, other: 0, w9: w9(payee), mayNeed: "", note: "" };
    const amt = c(l.amount);
    const card = /POS|debit card|card purchase/i.test(`${l.ttype} ${l.descr}`);
    g.total += amt; if (card) g.card += amt; else g.other += amt;
    if (!g.accounts.includes(acct)) g.accounts.push(acct);
    groups.set(key, g);
  }
  const corp = (n: string) => /\b(inc|corp|corporation|co|llp|pllc|company)\b\.?/i.test(n);
  for (const g of groups.values()) {
    if (g.kind === "interest" && g.other >= INTEREST_FORM_MIN) {
      if (corp(g.payee)) { g.mayNeed = "Probably not (looks like a corporation)"; g.note = "Interest paid to a corporation is usually not reported."; }
      else { g.mayNeed = "Form 1099-INT"; g.note = "Interest of $600 or more paid in the business is usually reported."; }
    }
    else if (g.kind === "rent" && t.value != null && g.other >= t.value) { g.mayNeed = "Form 1099-MISC (rent)"; g.note = corp(g.payee) ? "Looks like a corporation, which is usually not reported." : ""; }
    else if (g.kind === "services" && t.value != null && g.other >= t.value) { g.mayNeed = corp(g.payee) ? "Probably not (looks like a corporation)" : "Form 1099-NEC"; g.note = corp(g.payee) ? "Corporations are usually not reported, except law firms." : ""; }
    if (g.card && !g.other) g.note = g.note || "Paid by card; the card company reports card payments.";
  }
  const order = { interest: 0, rent: 1, services: 2, other: 3 };
  return { year, threshold: t.value, thresholdSource: t.source, rows: [...groups.values()].filter((g) => g.total !== 0).sort((a, b) => order[a.kind] - order[b.kind] || b.total - a.total) };
}

/* ---------- Schedule E layout ---------- */

export const SCHEDULE_E_LINES: { line: string; label: string; accounts: string[] }[] = [
  { line: "5", label: "Advertising", accounts: ["6000"] },
  { line: "6", label: "Auto and travel", accounts: ["6050"] },
  { line: "7", label: "Cleaning and maintenance", accounts: ["6120"] },
  { line: "8", label: "Commissions", accounts: [] },
  { line: "9", label: "Insurance", accounts: ["6250"] },
  { line: "10", label: "Legal and other professional fees", accounts: ["6450"] },
  { line: "11", label: "Management fees", accounts: [] },
  { line: "12", label: "Mortgage interest paid to banks, etc.", accounts: [] },
  { line: "13", label: "Other interest", accounts: ["6300"] },
  { line: "14", label: "Repairs", accounts: ["6600"] },
  { line: "15", label: "Supplies", accounts: ["6400", "6620"] },
  { line: "16", label: "Taxes", accounts: ["6500"] },
  { line: "17", label: "Utilities", accounts: ["6700", "6750"] },
];
export type ScheduleE = { columns: { code: string; label: string }[]; rents: number[]; otherIncome: number[]; lines: { line: string; label: string; accounts: string[]; values: number[] }[]; other: { account: string; name: string; values: number[] }[]; totalExpenses: number[]; net: number[] };

export function scheduleE(s: Statements): ScheduleE {
  const g = s.byProperty;
  const cols = g.columns.slice(0, -1).map((label, i) => ({ code: g.keys[i], label }));
  const n = cols.length;
  const zero = () => Array(n).fill(0) as number[];
  const val = (rows: { account: string; values: number[] }[], acct: string) => rows.find((r) => r.account === acct)?.values.slice(0, n) ?? zero();
  const add = (a: number[], b: number[]) => a.map((v, i) => v + b[i]);
  const rents = val(g.income, "4000");
  const otherIncome = g.income.filter((r) => r.account !== "4000").reduce((t, r) => add(t, r.values.slice(0, n)), zero());
  const mapped = new Set(SCHEDULE_E_LINES.flatMap((l) => l.accounts));
  const lines = SCHEDULE_E_LINES.map((l) => ({ line: l.line, label: l.label, accounts: l.accounts, values: l.accounts.reduce((t, a) => add(t, val(g.expenses, a)), zero()) }));
  const other = g.expenses.filter((r) => !mapped.has(r.account)).map((r) => ({ account: r.account, name: r.name, values: r.values.slice(0, n) }));
  const totalExpenses = [...lines.map((l) => l.values), ...other.map((o) => o.values)].reduce(add, zero());
  return { columns: cols, rents, otherIncome, lines, other, totalExpenses, net: rents.map((v, i) => v - totalExpenses[i]) };
}

/* ---------- everything for one range ---------- */

export type Extras = { ledger: GlAccount[]; filter: LedgerFilter; rentRoll: RentRollRow[]; loans: LoanReport; owners: OwnerActivity; vendors: VendorReport; schedule: ScheduleE };
export type Reports = Statements & { extras: Extras; compare: Statements | null; compareMode: CompareMode };

export async function computeReports(run: Runner, from: string, to: string, opts: { compare?: CompareMode; filter?: LedgerFilter; only?: string[] } = {}): Promise<Reports> {
  const s = await computeStatements(run, from, to);
  const want = (k: string) => !opts.only || opts.only.includes(k);
  const range = compareRange(from, to, opts.compare ?? "none");
  return {
    ...s,
    compare: range ? await computeStatements(run, range.from, range.to) : null,
    compareMode: opts.compare ?? "none",
    extras: {
      filter: opts.filter ?? {},
      ledger: want("ledger") ? await generalLedger(run, from, to, opts.filter) : [],
      rentRoll: want("rentroll") ? await rentRoll(from, to) : [],
      loans: want("loans") ? await loanReport(run, from, to) : { rows: [], byYear: [] },
      owners: want("owners") ? await ownerActivity(run, from, to) : { accounts: [], lines: [] },
      vendors: want("vendors") ? await vendorReport(run, from, to) : { year: Number(to.slice(0, 4)), threshold: null, thresholdSource: null, rows: [] },
      schedule: scheduleE(s),
    },
  };
}
