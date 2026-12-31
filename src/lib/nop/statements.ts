import "server-only";
import { sql } from "drizzle-orm";
import { rowsOf, type Runner } from "./audit";

/**
 * The company's financial statements, computed from the ledger for any date
 * range: profit and loss (total, by property, by month), balance sheet, cash
 * summary and trial balance. Cash basis; before depreciation (the accountant
 * supplies depreciation). Amounts are kept in cents to avoid rounding drift.
 *
 * A statement is a Draft while any month in its range is not locked
 * (Bookkeeping → Monthly close).
 */
export type Line = { account: string; name: string; amount: number };
export type Section = { title: string; lines: Line[]; total: number };

export type ProfitAndLoss = { income: Section; expenses: Section; net: number; uncoded: Line[] };
export type ByColumns = { columns: string[]; keys: string[]; income: { account: string; name: string; values: number[] }[]; expenses: { account: string; name: string; values: number[] }[]; totalIncome: number[]; totalExpenses: number[]; net: number[] };
export type BalanceSheet = { assets: Section; liabilities: Section; equity: Section; liabilitiesAndEquity: number; balanced: boolean; difference: number };
export type CashSummary = { lines: { label: string; amount: number }[]; change: number; opening: number; closing: number; firstActivity: string | null; reconciles: boolean };
export type TrialBalance = { rows: { account: string; name: string; debit: number; credit: number }[]; debit: number; credit: number };
export type Statements = {
  from: string; to: string; draft: boolean; lockedMonths: number; months: number;
  pl: ProfitAndLoss; byProperty: ByColumns; byMonth: ByColumns; balance: BalanceSheet; cash: CashSummary; trial: TrialBalance;
  notes: string;
};

type Row = { entry_id: number; entry_date: string; cash_entry: boolean; account: string; name: string; type: string; debit: number; credit: number; property_code: string | null; property_label: string | null };

const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "115 W. River Street, Meridian, TX 76665" → "115 W. River" (the short name used on the statements). */
export function propertyShortName(address: string): string {
  return address.split(",")[0].replace(/\s+(Street|Road|Avenue|Drive|Lane|Boulevard)$/i, "").trim();
}

export async function computeStatements(run: Runner, from: string, to: string): Promise<Statements> {
  const raw = rowsOf<Record<string, unknown>>(await run.execute(sql`
    select l.entry_id, e.entry_date, exists (select 1 from nop.journal_line x where x.entry_id = e.id and x.account_number = '1000') as cash_entry,
      l.account_number as account, a.name, a.type, l.debit, l.credit, p.code as property_code, p.address as property_address
    from nop.journal_line l
    join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted'
    join nop.account a on a.number = l.account_number
    left join nop.property p on p.id = l.property_id
    where e.entry_date <= ${to}::date
    order by e.entry_date, l.entry_id, l.id`));
  const rows: Row[] = raw.map((r) => ({
    entry_id: Number(r.entry_id), entry_date: ymd(r.entry_date), cash_entry: !!r.cash_entry, account: String(r.account), name: String(r.name), type: String(r.type),
    debit: c(r.debit), credit: c(r.credit), property_code: (r.property_code as string) ?? null,
    property_label: r.property_address ? propertyShortName(String(r.property_address)) : null,
  }));
  const accounts = rowsOf<{ number: string; name: string; type: string }>(await run.execute(sql`select number, name, type from nop.account order by number`));
  const inRange = rows.filter((r) => r.entry_date >= from && r.entry_date <= to);
  const isPL = (t: string) => t === "Income" || t === "Expense";
  const plAmount = (r: Row) => (r.type === "Income" ? r.credit - r.debit : r.debit - r.credit);

  // ---- profit and loss
  const sumBy = (list: Row[], type: string) => {
    const m = new Map<string, number>();
    for (const r of list) if (r.type === type) m.set(r.account, (m.get(r.account) ?? 0) + plAmount(r));
    return accounts.filter((a) => a.type === type && (m.get(a.number) ?? 0) !== 0).map((a) => ({ account: a.number, name: a.name, amount: m.get(a.number)! }));
  };
  const incomeLines = sumBy(inRange, "Income"), expenseLines = sumBy(inRange, "Expense");
  const tot = (ls: Line[]) => ls.reduce((s, l) => s + l.amount, 0);
  const uncodedMap = new Map<string, number>();
  for (const r of inRange) if (r.type === "Uncoded") uncodedMap.set(r.account, (uncodedMap.get(r.account) ?? 0) + (r.credit - r.debit));
  const uncoded = accounts.filter((a) => a.type === "Uncoded" && (uncodedMap.get(a.number) ?? 0) !== 0).map((a) => ({ account: a.number, name: a.name, amount: uncodedMap.get(a.number)! }));
  const pl: ProfitAndLoss = {
    income: { title: "Income", lines: incomeLines, total: tot(incomeLines) },
    expenses: { title: "Expenses", lines: expenseLines, total: tot(expenseLines) },
    net: tot(incomeLines) - tot(expenseLines),
    uncoded,
  };

  // ---- columns: by property, and by month
  const columnsBy = (columns: string[], keys: string[], colOf: (r: Row) => number): ByColumns => {
    const grid = (type: string) => {
      const acct = new Map<string, number[]>();
      for (const r of inRange) {
        if (r.type !== type) continue;
        const v = acct.get(r.account) ?? Array(columns.length + 1).fill(0);
        const i = colOf(r);
        v[i] += plAmount(r); v[columns.length] += plAmount(r);
        acct.set(r.account, v);
      }
      return accounts.filter((a) => a.type === type && (acct.get(a.number)?.[columns.length] ?? 0) !== 0).map((a) => ({ account: a.number, name: a.name, values: acct.get(a.number)! }));
    };
    const inc = grid("Income"), exp = grid("Expense");
    const colTot = (g: { values: number[] }[]) => Array.from({ length: columns.length + 1 }, (_, i) => g.reduce((s, x) => s + x.values[i], 0));
    const ti = colTot(inc), te = colTot(exp);
    return { columns: [...columns, "Total"], keys: [...keys, "total"], income: inc, expenses: exp, totalIncome: ti, totalExpenses: te, net: ti.map((v, i) => v - te[i]) };
  };
  const props = [...new Map(inRange.filter((r) => isPL(r.type) && r.property_code).map((r) => [r.property_code!, r.property_label!])).entries()];
  const propOrder = rowsOf<{ code: string }>(await run.execute(sql`select code from nop.property order by id`)).map((p) => p.code);
  props.sort((a, b) => propOrder.indexOf(a[0]) - propOrder.indexOf(b[0]));
  const byProperty = columnsBy([...props.map((p) => p[1]), "Shared or not assigned"], [...props.map((p) => p[0]), "none"], (r) => {
    const i = props.findIndex((p) => p[0] === r.property_code);
    return i >= 0 ? i : props.length;
  });
  const monthKeys: string[] = [];
  for (let d = new Date(`${from.slice(0, 7)}-01T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) monthKeys.push(d.toISOString().slice(0, 7));
  const multiYear = new Set(monthKeys.map((m) => m.slice(0, 4))).size > 1;
  const byMonth = columnsBy(monthKeys.map((m) => `${MONTHS[Number(m.slice(5, 7)) - 1]}${multiYear ? ` ${m.slice(2, 4)}` : ""}`), monthKeys, (r) => monthKeys.indexOf(r.entry_date.slice(0, 7)));

  // ---- balance sheet, as of `to`
  const yearStart = `${to.slice(0, 4)}-01-01`;
  const balAcct = (type: string, sign: 1 | -1) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.type === type) m.set(r.account, (m.get(r.account) ?? 0) + sign * (r.debit - r.credit));
    return accounts.filter((a) => a.type === type && (m.get(a.number) ?? 0) !== 0).map((a) => ({ account: a.number, name: a.name, amount: m.get(a.number)! }));
  };
  const assets = balAcct("Asset", 1), liabilities = balAcct("Liability", -1), equityAccts = balAcct("Equity", -1);
  const plNet = (list: Row[]) => list.filter((r) => isPL(r.type)).reduce((s, r) => s + (r.credit - r.debit), 0);
  const priorYears = plNet(rows.filter((r) => r.entry_date < yearStart));
  const thisYear = plNet(rows.filter((r) => r.entry_date >= yearStart));
  const uncodedAll = rows.filter((r) => r.type === "Uncoded").reduce((s, r) => s + (r.credit - r.debit), 0);
  const equityLines: Line[] = [...equityAccts];
  if (priorYears !== 0) equityLines.push({ account: "", name: "Net income (loss) of earlier years", amount: priorYears });
  equityLines.push({ account: "", name: `Net income (loss) for ${to.slice(0, 4)}${to.slice(5) === "12-31" ? "" : ` to ${to}`}`, amount: thisYear });
  if (uncodedAll !== 0) equityLines.push({ account: "", name: "Uncoded amounts, not yet in profit", amount: uncodedAll });
  const ta = tot(assets), tl = tot(liabilities), te = tot(equityLines);
  const balance: BalanceSheet = {
    assets: { title: "Assets", lines: assets, total: ta },
    liabilities: { title: "Liabilities", lines: liabilities, total: tl },
    equity: { title: "Members' equity (deficit)", lines: equityLines, total: te },
    liabilitiesAndEquity: tl + te, balanced: ta === tl + te, difference: ta - (tl + te),
  };

  // ---- cash summary: what moved the cash in account 1000 during the range
  const cashBefore = rows.filter((r) => r.account === "1000" && r.entry_date < from).reduce((s, r) => s + r.debit - r.credit, 0);
  const cashAfter = rows.filter((r) => r.account === "1000").reduce((s, r) => s + r.debit - r.credit, 0);
  const buckets = new Map<string, number>();
  const bump = (label: string, v: number) => buckets.set(label, (buckets.get(label) ?? 0) + v);
  const byEntry = new Map<number, Row[]>();
  for (const r of inRange) if (r.cash_entry) byEntry.set(r.entry_id, [...(byEntry.get(r.entry_id) ?? []), r]);
  let netFromPL = 0;
  for (const lines of byEntry.values()) {
    const other = lines.filter((r) => r.account !== "1000");
    const fixed = other.filter((r) => r.type === "Asset");
    // A purchase: the asset lines and any loan in the same entry show as one "cash paid to buy" line.
    if (fixed.length) {
      const label = `Cash paid to buy ${fixed.find((r) => r.property_label)?.property_label ?? fixed[0].name}`;
      for (const r of other) if (!isPL(r.type) && r.type !== "Uncoded") bump(label, r.credit - r.debit);
    }
    for (const r of other) {
      const v = r.credit - r.debit; // what this line did to cash
      if (isPL(r.type)) { netFromPL += v; continue; }
      if (r.type === "Uncoded") { bump("Uncoded amounts", v); continue; }
      if (fixed.length) continue;
      if (r.type === "Liability") bump(v < 0 ? `Principal paid, ${r.name.replace(/^Loan on /, "") } loan` : `Loan money received, ${r.name}`, v);
      else if (r.type === "Equity") bump(r.name, v);
      else bump(r.name, v);
    }
  }
  const order = (label: string) => (/^Principal paid/.test(label) ? 1 : /^Loan money/.test(label) ? 2 : /^Cash paid to buy/.test(label) ? 3 : /contribution/i.test(label) ? 4 : /draw/i.test(label) ? 5 : 6);
  const cashLines = [{ label: "Net income (loss) for the period", amount: netFromPL }, ...[...buckets.entries()].filter(([, v]) => v !== 0).sort((a, b) => order(a[0]) - order(b[0])).map(([label, amount]) => ({ label, amount }))];
  const change = cashLines.reduce((s, l) => s + l.amount, 0);
  const firstCash = rows.find((r) => r.account === "1000" && r.entry_date >= from)?.entry_date ?? null;
  const cash: CashSummary = { lines: cashLines, change, opening: cashBefore, closing: cashAfter, firstActivity: firstCash, reconciles: cashBefore + change === cashAfter };

  // ---- trial balance, as of `to`
  const net = new Map<string, number>();
  for (const r of rows) net.set(r.account, (net.get(r.account) ?? 0) + r.debit - r.credit);
  const trialRows = accounts.filter((a) => (net.get(a.number) ?? 0) !== 0).map((a) => {
    const v = net.get(a.number)!;
    return { account: a.number, name: a.name, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0 };
  });
  const trial: TrialBalance = { rows: trialRows, debit: trialRows.reduce((s, r) => s + r.debit, 0), credit: trialRows.reduce((s, r) => s + r.credit, 0) };

  // ---- draft unless every month in range is locked
  const locked = Number(rowsOf<{ n: number }>(await run.execute(sql`
    select count(*)::int as n from nop.period where status = 'locked' and month between date_trunc('month', ${from}::date) and date_trunc('month', ${to}::date)`))[0]?.n ?? 0);
  let notes = "";
  try { notes = rowsOf<{ body: string }>(await run.execute(sql`select body from nop.statement_note where year = ${Number(to.slice(0, 4))}`))[0]?.body ?? ""; } catch { /* the notes table arrives with the next "Set up NOP" */ }

  return { from, to, draft: locked < monthKeys.length, lockedMonths: locked, months: monthKeys.length, pl, byProperty, byMonth, balance, cash, trial, notes };
}

/** Cents → "1,234.56", negatives in parentheses, zero as an en dash (the statements' style). */
export function money(cents: number, dashZero = true): string {
  if (cents === 0 && dashZero) return "–";
  const s = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cents < 0 ? `(${s})` : s;
}
