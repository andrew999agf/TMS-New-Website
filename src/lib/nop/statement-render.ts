import { MONTHS, money, type ByColumns, type Section, type Statements } from "./statements";
import { REPORT_CSS, REPORT_KEYS, REPORT_TITLES, compareBody, compareRows, reportBody, reportRows, type Cell, type RenderOpts, type ReportKey } from "./report-render";
import type { Reports } from "./reports";

/**
 * One renderer for the statements, used for the screen, the print view and
 * the PDF, so all three always agree. Plain HTML with its own small style
 * sheet; every value is escaped.
 */
export const STATEMENT_KEYS = ["pl", "property", "month", "balance", "cash", "trial", "notes"] as const;
export type StatementKey = (typeof STATEMENT_KEYS)[number];
export type AnyKey = StatementKey | ReportKey;
export const ALL_KEYS: AnyKey[] = [...STATEMENT_KEYS, ...REPORT_KEYS];
export const isReportKey = (k: string): k is ReportKey => (REPORT_KEYS as readonly string[]).includes(k);
export const titleOf = (k: AnyKey) => (isReportKey(k) ? REPORT_TITLES[k] : STATEMENT_TITLES[k as StatementKey]);
const hasCompare = (s: Statements): s is Reports => !!(s as Reports).compare;
export const STATEMENT_TITLES: Record<StatementKey, string> = {
  pl: "Profit and Loss", property: "Profit and Loss by Property", month: "Profit and Loss by Month",
  balance: "Balance Sheet", cash: "Cash Summary", trial: "Trial Balance", notes: "Notes",
};

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtLong = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });

export function periodLabel(s: Statements): string {
  const fullYear = s.from.endsWith("-01-01") && s.to.endsWith("-12-31") && s.from.slice(0, 4) === s.to.slice(0, 4);
  return fullYear ? `Year ended ${fmtLong(s.to)}` : `${fmtLong(s.from)} to ${fmtLong(s.to)}`;
}

function sectionRows(sec: Section, totalLabel: string, o: RenderOpts = {}, q: Record<string, string> = {}): string {
  const name = (l: Section["lines"][number]) => (o.link && /^\d+$/.test(l.account) ? `<a href="${esc(o.link({ s: "ledger", account: l.account, ...q }))}">${esc(l.name)}</a>` : esc(l.name));
  return `<tr class="sec"><th colspan="2">${esc(sec.title)}</th></tr>` +
    sec.lines.map((l) => `<tr><td class="in">${name(l)}</td><td class="num">${money(l.amount, false)}</td></tr>`).join("") +
    `<tr class="tot"><td>${esc(totalLabel)}</td><td class="num">${money(sec.total, false)}</td></tr>`;
}

function columnsTable(g: ByColumns, wide: boolean, o: RenderOpts = {}, by: "property" | "month" = "property"): string {
  const cell = (acct: string, v: number, i: number) => {
    if (!o.link || !v) return money(v);
    const k = g.keys[i];
    const q: Record<string, string> = { s: "ledger", account: acct };
    if (k !== "total") { if (by === "property") q.property = k; else { q.from = `${k}-01`; q.to = new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0)).toISOString().slice(0, 10); } }
    return `<a href="${esc(o.link(q))}">${money(v)}</a>`;
  };
  const head = `<tr><th></th>${g.columns.map((c) => `<th class="num">${esc(c)}</th>`).join("")}</tr>`;
  const body = (title: string, lines: ByColumns["income"], totals: number[], totalLabel: string) =>
    `<tr class="sec"><th colspan="${g.columns.length + 1}">${title}</th></tr>` +
    lines.map((l) => `<tr><td class="in">${esc(l.name)}</td>${l.values.map((v, i) => `<td class="num">${cell(l.account, v, i)}</td>`).join("")}</tr>`).join("") +
    `<tr class="tot"><td>${totalLabel}</td>${totals.map((v) => `<td class="num">${money(v)}</td>`).join("")}</tr>`;
  return `<table class="fs${wide ? " wide" : ""}"><thead>${head}</thead><tbody>${body("Income", g.income, g.totalIncome, "Total income")}${body("Expenses", g.expenses, g.totalExpenses, "Total expenses")}
    <tr class="net"><td>Net income (loss), before depreciation</td>${g.net.map((v) => `<td class="num">${money(v)}</td>`).join("")}</tr></tbody></table>`;
}

export function statementBody(s: Statements, key: AnyKey, o: RenderOpts = {}): string {
  if (isReportKey(key)) return reportBody(s as Reports, key, o);
  if (hasCompare(s) && (key === "pl" || key === "balance" || key === "cash")) return compareBody(s, key, o);
  const basis = `${periodLabel(s)}. Cash basis.`;
  switch (key) {
    case "pl": {
      const unc = s.pl.uncoded.length
        ? `<tr class="sec"><th colspan="2">Uncoded, not in profit</th></tr>${s.pl.uncoded.map((l) => `<tr><td class="in">${esc(l.name)}</td><td class="num">${money(l.amount, false)}</td></tr>`).join("")}`
        : "";
      return `<p class="sub">${basis}</p><table class="fs"><thead><tr><th></th><th class="num">Amount</th></tr></thead><tbody>
        ${sectionRows(s.pl.income, "Total income", o)}${sectionRows(s.pl.expenses, "Total expenses", o)}
        <tr class="net"><td>Net income (loss), before depreciation</td><td class="num">${money(s.pl.net, false)}</td></tr>${unc}</tbody></table>`;
    }
    case "property": return `<p class="sub">${basis}</p>${columnsTable(s.byProperty, s.byProperty.columns.length > 4, o, "property")}`;
    case "month": return `<p class="sub">${basis}</p>${columnsTable(s.byMonth, true, o, "month")}`;
    case "balance": {
      const b = s.balance;
      const check = b.balanced
        ? `<p class="ok">Balances: total assets equal total liabilities and equity.</p>`
        : `<p class="bad">Does not balance. Assets differ from liabilities and equity by ${money(b.difference, false)}.</p>`;
      return `<p class="sub">As of ${fmtLong(s.to)}. Before depreciation.</p><table class="fs"><thead><tr><th></th><th class="num">Amount</th></tr></thead><tbody>
        ${sectionRows(b.assets, "Total assets", o, { from: "2000-01-01" })}${sectionRows(b.liabilities, "Total liabilities", o, { from: "2000-01-01" })}${sectionRows(b.equity, "Total members' equity (deficit)", o, { from: "2000-01-01" })}
        <tr class="net"><td>Total liabilities and equity</td><td class="num">${money(b.liabilitiesAndEquity, false)}</td></tr></tbody></table>${check}`;
    }
    case "cash": {
      const k = s.cash;
      const startLabel = k.firstActivity && k.opening === 0 ? `Cash at the start (first activity ${fmtLong(k.firstActivity)})` : `Cash, ${fmtLong(s.from)}`;
      return `<p class="sub">${fmtLong(s.from)} to ${fmtLong(s.to)}. What moved the cash in the bank account.</p><table class="fs"><thead><tr><th></th><th class="num">Amount</th></tr></thead><tbody>
        ${k.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${money(l.amount, false)}</td></tr>`).join("")}
        <tr class="tot"><td>Change in cash</td><td class="num">${money(k.change, false)}</td></tr>
        <tr><td>${esc(startLabel)}</td><td class="num">${money(k.opening, false)}</td></tr>
        <tr class="net"><td>Cash, ${fmtLong(s.to)}</td><td class="num">${money(k.closing, false)}</td></tr></tbody></table>
        ${k.reconciles ? "" : `<p class="bad">The change in cash does not match the bank account's balance. Check for entries outside the cash account.</p>`}`;
    }
    case "trial": {
      const t = s.trial;
      return `<p class="sub">As of ${fmtLong(s.to)}.</p><table class="fs"><thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
        ${t.rows.map((r) => `<tr><td>${o.link ? `<a href="${esc(o.link({ s: "ledger", account: r.account, from: "2000-01-01" }))}">${esc(r.account)} ${esc(r.name)}</a>` : `${esc(r.account)} ${esc(r.name)}`}</td><td class="num">${r.debit ? money(r.debit) : ""}</td><td class="num">${r.credit ? money(r.credit) : ""}</td></tr>`).join("")}
        <tr class="net"><td>Total</td><td class="num">${money(t.debit)}</td><td class="num">${money(t.credit)}</td></tr></tbody></table>
        ${t.debit === t.credit ? `<p class="ok">Debits equal credits.</p>` : `<p class="bad">Debits and credits differ by ${money(t.debit - t.credit, false)}.</p>`}`;
    }
    case "notes":
      return s.notes.trim()
        ? `<p class="sub">Read these with the statements.</p><div class="notes">${esc(s.notes).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("")}</div>`
        : `<p class="sub">No notes for ${s.to.slice(0, 4)} yet.</p>`;
  }
}

export const STATEMENT_CSS_BASE = `
.nopfs { font-family: Inter, "Helvetica Neue", Arial, sans-serif; color: #1e2422; font-variant-numeric: tabular-nums; }
.nopfs h2 { font-family: var(--nop-title-font, Georgia), Georgia, "Times New Roman", serif; color: #034333; font-weight: 400; font-size: 22px; margin: 0; }
.nopfs .sub { color: #4d5a55; font-size: 12.5px; margin: 4px 0 12px; }
.nopfs .stamp { display: inline-block; font-size: 10.5px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #7a5a17; border: 1px solid #b18731; padding: 2px 8px; border-radius: 2px; }
.nopfs .stamp.draft { color: #a32d2d; border-color: #a32d2d; }
.nopfs table.fs { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.nopfs table.fs th, .nopfs table.fs td { padding: 4px 8px; border-bottom: 1px solid #ece6d6; text-align: left; }
.nopfs table.fs thead th { background: #f5f1e6; color: #034333; font-weight: 600; border-bottom: 1px solid #b18731; }
.nopfs table.fs .num { text-align: right; white-space: nowrap; }
.nopfs table.fs tr.sec th { color: #034333; font-weight: 600; padding-top: 10px; border-bottom: 0; background: none; }
.nopfs table.fs td.in { padding-left: 20px; }
.nopfs table.fs tr.tot td { font-weight: 600; border-top: 1px solid #ddd5c2; }
.nopfs table.fs tr.net td { font-weight: 700; border-top: 1px solid #1e2422; border-bottom: 2px solid #034333; }
.nopfs table.fs.wide { font-size: 10.5px; }
.nopfs table.fs.wide th, .nopfs table.fs.wide td { padding: 3px 5px; }
.nopfs .ok { color: #034333; font-size: 12px; margin-top: 8px; }
.nopfs .bad { color: #a32d2d; font-weight: 600; font-size: 12px; margin-top: 8px; }
.nopfs .notes p { font-size: 12.5px; line-height: 1.5; margin: 0 0 8px; }
`;
export const STATEMENT_CSS = STATEMENT_CSS_BASE + REPORT_CSS;

/** A whole printable document: one statement per page, with the logo and the footer, for printing or the PDF. */
export function statementsDocument(s: Statements, keys: AnyKey[], logoSrc: string, opts: { autoPrint?: boolean; title?: string } = {}): string {
  const stamp = s.draft
    ? `<span class="stamp draft">Draft: ${s.lockedMonths} of ${s.months} months closed</span>`
    : `<span class="stamp">Closed period</span>`;
  const wideKey = (k: AnyKey) => k === "month" || k === "ledger" || k === "rentroll" || k === "loans" || k === "vendors" || ((k === "property" || k === "schedule") && s.byProperty.columns.length > 4) || (hasCompare(s) && false);
  const pages = keys.map((k) => `<section class="page${wideKey(k) ? " landscape" : ""}">
    <header><img src="${esc(logoSrc)}" alt="New Orleans Properties, LLC">${stamp}</header>
    <h2>${esc(titleOf(k))}</h2>${statementBody(s, k)}
    <footer>New Orleans Properties, LLC | Prepared by management, unaudited | ${esc(periodLabel(s))}</footer></section>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>New Orleans Properties, LLC — ${esc(opts.title ?? "Financial statements")}</title>
<meta name="robots" content="noindex"><style>
@page { size: letter portrait; margin: 0.55in 0.6in; }
@page wide { size: letter landscape; margin: 0.5in 0.5in; }
body { margin: 0; background: #fff; }
${STATEMENT_CSS}
.page { break-after: page; position: relative; min-height: 9.3in; display: flex; flex-direction: column; }
.page:last-child { break-after: auto; }
.page.landscape { page: wide; min-height: 6.9in; }
.page header { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #b18731; padding-bottom: 8px; margin-bottom: 14px; }
.page header img { height: 34px; }
.page footer { margin-top: auto; padding-top: 10px; text-align: center; font-size: 9.5px; color: #4d5a55; }
@media screen { body { background: #f3f0e8; } .page { background: #fff; max-width: 8.5in; margin: 16px auto; padding: 0.55in 0.6in; box-shadow: 0 1px 4px rgba(0,0,0,.12); } .page.landscape { max-width: 11in; } }
</style></head><body class="nopfs">${pages}${opts.autoPrint ? `<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},300)})</script>` : ""}</body></html>`;
}

/** Rows for one statement or report: text and plain numbers (dollars, minus sign for negatives). Used for CSV and Excel. */
export function statementRows(s: Statements, k: AnyKey): Cell[][] {
  if (isReportKey(k)) return reportRows(s as Reports, k);
  if (hasCompare(s) && (k === "pl" || k === "balance" || k === "cash")) return compareRows(s, k);
  const n = (cents: number) => cents / 100;
  const out: Cell[][] = [];
  const sec = (title: string, lines: { name: string; amount: number }[], total: number, totalLabel: string) => {
    out.push([title]); for (const l of lines) out.push([l.name, n(l.amount)]); out.push([totalLabel, n(total)]);
  };
  if (k === "pl") {
    out.push(["Line", "Amount"]);
    sec("Income", s.pl.income.lines, s.pl.income.total, "Total income");
    sec("Expenses", s.pl.expenses.lines, s.pl.expenses.total, "Total expenses");
    out.push(["Net income (loss), before depreciation", n(s.pl.net)]);
    for (const l of s.pl.uncoded) out.push([`Uncoded, not in profit: ${l.name}`, n(l.amount)]);
  } else if (k === "property" || k === "month") {
    const g = k === "property" ? s.byProperty : s.byMonth;
    out.push(["Line", ...g.columns]);
    out.push(["Income"]); for (const l of g.income) out.push([l.name, ...l.values.map(n)]); out.push(["Total income", ...g.totalIncome.map(n)]);
    out.push(["Expenses"]); for (const l of g.expenses) out.push([l.name, ...l.values.map(n)]); out.push(["Total expenses", ...g.totalExpenses.map(n)]);
    out.push(["Net income (loss), before depreciation", ...g.net.map(n)]);
  } else if (k === "balance") {
    out.push(["Line", "Amount"]);
    sec("Assets", s.balance.assets.lines, s.balance.assets.total, "Total assets");
    sec("Liabilities", s.balance.liabilities.lines, s.balance.liabilities.total, "Total liabilities");
    sec("Members' equity (deficit)", s.balance.equity.lines, s.balance.equity.total, "Total members' equity (deficit)");
    out.push(["Total liabilities and equity", n(s.balance.liabilitiesAndEquity)]);
    if (!s.balance.balanced) out.push(["DOES NOT BALANCE — difference", n(s.balance.difference)]);
  } else if (k === "cash") {
    out.push(["Line", "Amount"]);
    for (const l of s.cash.lines) out.push([l.label, n(l.amount)]);
    out.push(["Change in cash", n(s.cash.change)], ["Cash at the start", n(s.cash.opening)], [`Cash, ${s.to}`, n(s.cash.closing)]);
  } else if (k === "trial") {
    out.push(["Account", "Name", "Debit", "Credit"]);
    for (const r of s.trial.rows) out.push([r.account, r.name, r.debit ? n(r.debit) : null, r.credit ? n(r.credit) : null]);
    out.push(["", "Total", n(s.trial.debit), n(s.trial.credit)]);
  } else if (k === "notes") {
    for (const p of s.notes.split(/\n{2,}/)) if (p.trim()) out.push([p.trim()]);
  }
  return out;
}

const headerRows = (s: Statements, k: AnyKey): Cell[][] => [[`New Orleans Properties, LLC — ${titleOf(k)}`], [k === "balance" || k === "trial" ? `As of ${s.to}` : `${s.from} to ${s.to}`, s.draft ? "Draft" : "Closed period"]];

/** CSV for one statement (or several, one after another). Amounts are plain numbers with a minus sign. */
export function statementsCsv(s: Statements, keys: AnyKey[]): string {
  const q = (v: Cell) => { const t = v == null ? "" : typeof v === "number" ? v.toFixed(2) : v; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const out: Cell[][] = [];
  for (const k of keys) { out.push(...headerRows(s, k), ...statementRows(s, k), []); }
  return "\uFEFF" + out.map((r) => r.map(q).join(",")).join("\r\n");
}

/** One sheet per statement or report, for the Excel download. */
export function statementSheets(s: Statements, keys: AnyKey[]): { name: string; rows: Cell[][] }[] {
  const SHEET: Partial<Record<AnyKey, string>> = { property: "P&L by Property", month: "P&L by Month", rentroll: "Rent Roll", loans: "Loans", owners: "Owner Activity", vendors: "1099 Review", schedule: "Schedule E Layout" };
  return keys.map((k) => ({ name: SHEET[k] ?? titleOf(k), rows: [...headerRows(s, k), [], ...statementRows(s, k)] }));
}

export { MONTHS };
