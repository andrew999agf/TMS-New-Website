import { money, type Line, type Statements } from "./statements";
import type { Reports } from "./reports";

/**
 * Layouts for the reports beyond the statements, and the comparison columns
 * for the statements. Each report has an HTML body (screen, print and PDF)
 * and rows (CSV and Excel), built from the same numbers.
 */

export const REPORT_KEYS = ["ledger", "rentroll", "loans", "owners", "vendors", "schedule"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
export const REPORT_TITLES: Record<ReportKey, string> = {
  ledger: "General Ledger", rentroll: "Rent Roll and Unpaid Rent", loans: "Loan Balances and Interest", owners: "Owner Contributions and Draws",
  vendors: "Payments by Vendor (1099 Review)", schedule: "Income and Expense by Property (Schedule E Layout)",
};
export type Cell = string | number | null;
export type LinkFn = (q: Record<string, string>) => string;
export type RenderOpts = { link?: LinkFn };

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (ymd: string | null) => (ymd ? new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "—");
const fmtLong = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const d = (cents: number) => cents / 100;
const usd = (cents: number) => (cents < 0 ? `-$${money(-cents, false)}` : `$${money(cents, false)}`);
const a = (o: RenderOpts, html: string, q: Record<string, string> | null) => (o.link && q ? `<a href="${esc(o.link(q))}">${html}</a>` : html);
const pct = (r: number) => `${(r * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%`;
const range = (s: Statements) => `${fmtLong(s.from)} to ${fmtLong(s.to)}`;
const STATUS: Record<string, string> = { draft: "Ready to sign", active: "Active", month_to_month: "Month to month", unconfirmed: "To confirm", ended: "Ended" };

/* ---------- comparison columns for the statements ---------- */

export function compareLabel(r: Reports): string {
  if (!r.compare) return "";
  return r.compareMode === "year" ? `Same dates a year earlier` : `Prior period`;
}
const colHead = (r: Reports, first: string) => `<tr><th></th><th class="num">${esc(first)}</th><th class="num">${esc(fmt(r.compare!.from))} – ${esc(fmt(r.compare!.to))}</th><th class="num">Change</th></tr>`;
function mergeLines(cur: Line[], prev: Line[]): { account: string; name: string; cur: number; prev: number }[] {
  const keys = [...new Map([...cur, ...prev].map((l) => [l.account || l.name, l.name])).entries()];
  return keys.map(([k, name]) => ({ account: k, name, cur: cur.find((l) => (l.account || l.name) === k)?.amount ?? 0, prev: prev.find((l) => (l.account || l.name) === k)?.amount ?? 0 }));
}
const cmpRow = (name: string, cur: number, prev: number, cls = "", nameHtml?: string) => `<tr${cls ? ` class="${cls}"` : ""}><td${cls ? "" : ' class="in"'}>${nameHtml ?? esc(name)}</td><td class="num">${money(cur, false)}</td><td class="num">${money(prev, false)}</td><td class="num">${money(cur - prev)}</td></tr>`;

export function compareBody(r: Reports, key: "pl" | "balance" | "cash", o: RenderOpts): string {
  const p = r.compare!;
  if (key === "pl") {
    const sec = (title: string, cur: Line[], prev: Line[], tc: number, tp: number, total: string) =>
      `<tr class="sec"><th colspan="4">${title}</th></tr>` + mergeLines(cur, prev).map((l) => cmpRow(l.name, l.cur, l.prev, "", a(o, esc(l.name), { s: "ledger", account: l.account }))).join("") + cmpRow(total, tc, tp, "tot");
    return `<p class="sub">${range(r)}, compared with ${range(p)}. Cash basis.</p><table class="fs"><thead>${colHead(r, `${fmt(r.from)} – ${fmt(r.to)}`)}</thead><tbody>
      ${sec("Income", r.pl.income.lines, p.pl.income.lines, r.pl.income.total, p.pl.income.total, "Total income")}
      ${sec("Expenses", r.pl.expenses.lines, p.pl.expenses.lines, r.pl.expenses.total, p.pl.expenses.total, "Total expenses")}
      ${cmpRow("Net income (loss), before depreciation", r.pl.net, p.pl.net, "net")}</tbody></table>`;
  }
  if (key === "balance") {
    const b = r.balance, q = p.balance;
    const sec = (title: string, cur: Line[], prev: Line[], tc: number, tp: number, total: string) =>
      `<tr class="sec"><th colspan="4">${title}</th></tr>` + mergeLines(cur, prev).map((l) => cmpRow(l.name, l.cur, l.prev, "", /^\d+$/.test(l.account) ? a(o, esc(l.name), { s: "ledger", account: l.account, from: "2000-01-01" }) : undefined)).join("") + cmpRow(total, tc, tp, "tot");
    return `<p class="sub">As of ${fmtLong(r.to)}, compared with ${fmtLong(p.to)}.</p><table class="fs"><thead>${colHead(r, fmt(r.to))}</thead><tbody>
      ${sec("Assets", b.assets.lines, q.assets.lines, b.assets.total, q.assets.total, "Total assets")}
      ${sec("Liabilities", b.liabilities.lines, q.liabilities.lines, b.liabilities.total, q.liabilities.total, "Total liabilities")}
      ${sec("Members' equity (deficit)", b.equity.lines.map((l) => ({ ...l, account: l.account || l.name.replace(/ for \d{4}.*$/, " for the year") })), q.equity.lines.map((l) => ({ ...l, account: l.account || l.name.replace(/ for \d{4}.*$/, " for the year") })), b.equity.total, q.equity.total, "Total members' equity (deficit)")}
      ${cmpRow("Total liabilities and equity", b.liabilitiesAndEquity, q.liabilitiesAndEquity, "net")}</tbody></table>
      ${b.balanced ? `<p class="ok">Balances: total assets equal total liabilities and equity.</p>` : `<p class="bad">Does not balance. Assets differ from liabilities and equity by ${money(b.difference, false)}.</p>`}`;
  }
  const lines = mergeLines(r.cash.lines.map((l) => ({ account: "", name: l.label, amount: l.amount })), p.cash.lines.map((l) => ({ account: "", name: l.label, amount: l.amount })));
  return `<p class="sub">${range(r)}, compared with ${range(p)}.</p><table class="fs"><thead>${colHead(r, `${fmt(r.from)} – ${fmt(r.to)}`)}</thead><tbody>
    ${lines.map((l) => cmpRow(l.name, l.cur, l.prev)).join("")}${cmpRow("Change in cash", r.cash.change, p.cash.change, "tot")}
    ${cmpRow("Cash at the start", r.cash.opening, p.cash.opening)}${cmpRow("Cash at the end", r.cash.closing, p.cash.closing, "net")}</tbody></table>`;
}

export function compareRows(r: Reports, key: "pl" | "balance" | "cash"): Cell[][] {
  const p = r.compare!;
  const out: Cell[][] = [["Line", `${r.from} to ${r.to}`, `${p.from} to ${p.to}`, "Change"]];
  const add = (cur: Line[], prev: Line[]) => { for (const l of mergeLines(cur, prev)) out.push([l.name, d(l.cur), d(l.prev), d(l.cur - l.prev)]); };
  const tot = (label: string, x: number, y: number) => out.push([label, d(x), d(y), d(x - y)]);
  if (key === "pl") {
    out.push(["Income"]); add(r.pl.income.lines, p.pl.income.lines); tot("Total income", r.pl.income.total, p.pl.income.total);
    out.push(["Expenses"]); add(r.pl.expenses.lines, p.pl.expenses.lines); tot("Total expenses", r.pl.expenses.total, p.pl.expenses.total);
    tot("Net income (loss), before depreciation", r.pl.net, p.pl.net);
  } else if (key === "balance") {
    out.push(["Assets"]); add(r.balance.assets.lines, p.balance.assets.lines); tot("Total assets", r.balance.assets.total, p.balance.assets.total);
    out.push(["Liabilities"]); add(r.balance.liabilities.lines, p.balance.liabilities.lines); tot("Total liabilities", r.balance.liabilities.total, p.balance.liabilities.total);
    out.push(["Members' equity (deficit)"]); add(r.balance.equity.lines, p.balance.equity.lines); tot("Total members' equity (deficit)", r.balance.equity.total, p.balance.equity.total);
    tot("Total liabilities and equity", r.balance.liabilitiesAndEquity, p.balance.liabilitiesAndEquity);
  } else {
    add(r.cash.lines.map((l) => ({ account: "", name: l.label, amount: l.amount })), p.cash.lines.map((l) => ({ account: "", name: l.label, amount: l.amount })));
    tot("Change in cash", r.cash.change, p.cash.change); tot("Cash at the start", r.cash.opening, p.cash.opening); tot("Cash at the end", r.cash.closing, p.cash.closing);
  }
  return out;
}

/* ---------- the other reports ---------- */

export function reportBody(r: Reports, key: ReportKey, o: RenderOpts = {}): string {
  const x = r.extras;
  switch (key) {
    case "ledger": {
      const f = x.filter;
      const what = [f.account ? `account ${f.account}` : "", f.property ? (f.property === "none" ? "lines with no property" : `property ${f.property}`) : "", f.vendor ? `“${f.vendor}”` : ""].filter(Boolean).join(", ");
      if (!x.ledger.length) return `<p class="sub">${range(r)}${what ? `, ${esc(what)}` : ""}.</p><p>No entries.</p>`;
      return `<p class="sub">${range(r)}${what ? `, showing ${esc(what)}` : ""}. Balances carry from earlier entries; income and expense accounts start each year at zero.</p>` +
        x.ledger.map((g) => `<table class="fs gl"><thead><tr><th colspan="3">${esc(g.account)} ${esc(g.name)}</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
          <tr><td colspan="5" class="in">Opening balance</td><td class="num">${money(g.opening, false)}</td></tr>
          ${g.lines.map((l) => `<tr><td class="nw">${esc(fmt(l.date))}</td><td>${esc(l.description)}${l.vendor && !l.description.toLowerCase().includes(l.vendor.toLowerCase()) ? ` <span class="mut">(${esc(l.vendor)})</span>` : ""}</td><td class="mut">${esc(l.property)}</td><td class="num">${l.debit ? money(l.debit) : ""}</td><td class="num">${l.credit ? money(l.credit) : ""}</td><td class="num">${money(l.balance, false)}</td></tr>`).join("")}
          <tr class="tot"><td colspan="3">Total and closing balance</td><td class="num">${money(g.debit)}</td><td class="num">${money(g.credit)}</td><td class="num">${money(g.closing, false)}</td></tr></tbody></table>`).join("");
    }
    case "rentroll": {
      const rows = x.rentRoll;
      const t = (k: "charged" | "received" | "balance") => rows.reduce((s, z) => s + z[k], 0);
      return `<p class="sub">Leases NOP collects on. Charged and received: ${range(r)}. Balance due: as of ${fmtLong(r.to)} (a credit is shown in parentheses).</p>
        <table class="fs"><thead><tr><th>Property</th><th>Tenant</th><th>Status</th><th>Term</th><th class="num">Rent a month</th><th class="num">Deposit</th><th class="num">Charged</th><th class="num">Received</th><th class="num">Balance due</th></tr></thead><tbody>
        ${rows.map((z) => `<tr><td>${a(o, esc(z.property), { lease: z.code })}</td><td>${esc(z.tenant)}${z.related ? ` <span class="mut">(related)</span>` : ""}</td><td>${esc(STATUS[z.status] ?? z.status)}</td><td class="nw">${esc(fmt(z.start))} – ${esc(fmt(z.end))}</td><td class="num">${money(z.monthly)}</td><td class="num">${money(z.deposit)}</td><td class="num">${money(z.charged)}</td><td class="num">${money(z.received)}</td><td class="num${z.balance > 0 ? " badn" : ""}">${money(z.balance)}</td></tr>`).join("")}
        <tr class="net"><td colspan="6">Total</td><td class="num">${money(t("charged"))}</td><td class="num">${money(t("received"))}</td><td class="num">${money(t("balance"))}</td></tr></tbody></table>
        ${rows.some((z) => z.balance > 0) ? `<p class="bad">Unpaid rent: ${rows.filter((z) => z.balance > 0).map((z) => `${esc(z.property)} ${usd(z.balance)}`).join("; ")}.</p>` : `<p class="ok">No unpaid rent.</p>`}`;
    }
    case "loans": {
      const L = x.loans;
      const body = (dir: string, title: string) => {
        const rows = L.rows.filter((z) => z.direction === dir);
        if (!rows.length) return "";
        return `<tr class="sec"><th colspan="9">${title}</th></tr>` + rows.map((z) => `<tr><td>${a(o, esc(z.holder ?? z.party), { loan: z.code })}${z.confirmed ? "" : ` <span class="mut">(terms not confirmed)</span>`}</td><td>${esc(z.property)}</td><td class="num">${pct(z.rate)}</td><td class="num">${money(z.start)}</td><td class="num">${money(z.added)}</td><td class="num">${money(z.principal)}</td><td class="num">${money(z.interest)}</td><td class="num">${money(z.end)}</td><td class="num">${z.accountBalance == null ? "—" : z.accountBalance === z.end ? "✓" : `<span class="badn">${money(z.accountBalance)}</span>`}</td></tr>`).join("");
      };
      const years = [...new Set(L.byYear.map((y) => y.year))].sort();
      return `<p class="sub">${range(r)}. Interest and principal are what the books show was paid.</p>
        <table class="fs"><thead><tr><th>Lender or borrower</th><th>Property</th><th class="num">Rate</th><th class="num">Balance at start</th><th class="num">New in the period</th><th class="num">Principal paid</th><th class="num">Interest paid</th><th class="num">Balance at end</th><th class="num">Books agree</th></tr></thead><tbody>
        ${body("nop_paying", "Loans NOP pays")}${body("nop_collecting", "Loans NOP made")}</tbody></table>
        ${years.length ? `<h3>Interest and principal by year</h3><table class="fs"><thead><tr><th>Year</th><th>Loan</th><th class="num">Interest</th><th class="num">Principal</th></tr></thead><tbody>${years.map((y) => L.byYear.filter((b) => b.year === y).map((b) => `<tr><td>${y}</td><td>${esc(b.label)}</td><td class="num">${money(b.interest)}</td><td class="num">${money(b.principal)}</td></tr>`).join("")).join("")}</tbody></table>` : ""}
        ${L.rows.some((z) => z.accountBalance != null && z.accountBalance !== z.end) ? `<p class="bad">A loan's balance differs from its account in the books. Check for payments coded to the wrong account.</p>` : ""}`;
    }
    case "owners": {
      const w = x.owners;
      return `<p class="sub">${range(r)}. Money the owners put in (positive) and took out (negative), from the equity accounts. Opening balances are not shown.</p>
        <table class="fs"><thead><tr><th>Date</th><th>Account</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>
        ${w.lines.map((l) => `<tr><td class="nw">${esc(fmt(l.date))}</td><td>${a(o, esc(l.name), { s: "ledger", account: l.account })}</td><td>${esc(l.description)}</td><td class="num">${money(l.amount, false)}</td></tr>`).join("") || `<tr><td colspan="4">None.</td></tr>`}
        ${w.accounts.map((t) => `<tr class="tot"><td colspan="3">Total ${esc(t.name)}</td><td class="num">${money(t.total, false)}</td></tr>`).join("")}</tbody></table>`;
    }
    case "vendors": {
      const v = x.vendors;
      const KIND = { interest: "Interest", rent: "Rent", services: "Services and repairs", other: "Goods, utilities, insurance, taxes and other" } as const;
      const kinds = (["interest", "rent", "services", "other"] as const).filter((k) => v.rows.some((z) => z.kind === k));
      return `<p class="sub">${range(r)}. For the accountant to review: who was paid, how, and who may need a Form 1099. ${v.threshold != null ? `Reporting threshold for ${v.year}: ${usd(v.threshold)} per payee (tax and law rules).` : "No 1099 threshold in the tax and law rules."} Card payments are left out of the count; the card company reports those.</p>
        <table class="fs"><thead><tr><th>Payee</th><th class="num">Total paid</th><th class="num">By card</th><th class="num">Other ways</th><th>W-9</th><th>May need</th></tr></thead><tbody>
        ${kinds.map((k) => `<tr class="sec"><th colspan="6">${KIND[k]}</th></tr>` + v.rows.filter((z) => z.kind === k).map((z) => `<tr><td class="in">${a(o, esc(z.payee), z.kind === "interest" ? null : { s: "ledger", vendor: z.payee })}${z.note ? `<div class="mut">${esc(z.note)}</div>` : ""}</td><td class="num">${money(z.total)}</td><td class="num">${money(z.card)}</td><td class="num">${money(z.other)}</td><td>${esc(z.w9 === "unknown" ? "Not on file" : z.w9 === "no contact" ? "—" : z.w9)}</td><td>${z.mayNeed ? `<strong>${esc(z.mayNeed)}</strong>` : ""}</td></tr>`).join("")).join("")}</tbody></table>
        <p class="sub">The accountant decides who gets a form. Payments to corporations are usually not reported, except to law firms.</p>`;
    }
    case "schedule": {
      const e = x.schedule;
      const head = `<tr><th>Line</th><th></th>${e.columns.map((c) => `<th class="num">${esc(c.label)}</th>`).join("")}</tr>`;
      const row = (line: string, label: string, vals: number[], cls = "", acct?: string) => `<tr${cls ? ` class="${cls}"` : ""}><td>${esc(line)}</td><td>${esc(label)}</td>${vals.map((v, i) => `<td class="num">${acct && v ? a(o, money(v), { s: "ledger", account: acct, property: e.columns[i].code }) : money(v)}</td>`).join("")}</tr>`;
      return `<p class="stampline"><span class="stamp draft">For the accountant to review</span> Not a tax return.</p>
        <p class="sub">${range(r)}. The company's rental income and expenses by property, in the line order of IRS Schedule E, Part I. Depreciation (line 18) comes from the accountant. If the company files a partnership return, the same amounts go on Form 8825 instead; the accountant places them.</p>
        <table class="fs${e.columns.length > 3 ? " wide" : ""}"><thead>${head}</thead><tbody>
        ${row("3", "Rents received", e.rents, "", "4000")}
        ${e.otherIncome.some((v) => v) ? row("", "Other income (not a Schedule E line; the accountant places it)", e.otherIncome) : ""}
        <tr class="sec"><th colspan="${e.columns.length + 2}">Expenses</th></tr>
        ${e.lines.map((l) => row(l.line, l.label, l.values, "", l.accounts.length === 1 ? l.accounts[0] : undefined)).join("")}
        ${row("18", "Depreciation (from the accountant)", e.columns.map(() => 0))}
        ${e.other.map((l) => row("19", `Other: ${l.name}`, l.values, "", l.account)).join("")}
        ${row("20", "Total expenses (before depreciation)", e.totalExpenses, "tot")}
        ${row("21", "Income or (loss), before depreciation", e.net, "net")}</tbody></table>
        <p class="sub">Line 13 holds the loan interest because the lenders are people, not banks. If a lender sends a Form 1098, the accountant moves it to line 12. Each "Other" line keeps its own account name for the accountant to review.</p>`;
    }
  }
}

export function reportRows(r: Reports, key: ReportKey): Cell[][] {
  const x = r.extras;
  const out: Cell[][] = [];
  switch (key) {
    case "ledger":
      out.push(["Account", "Name", "Date", "Description", "Vendor", "Property", "Debit", "Credit", "Balance"]);
      for (const g of x.ledger) {
        out.push([g.account, g.name, "", "Opening balance", "", "", null, null, d(g.opening)]);
        for (const l of g.lines) out.push([g.account, g.name, l.date, l.description, l.vendor, l.property, l.debit ? d(l.debit) : null, l.credit ? d(l.credit) : null, d(l.balance)]);
        out.push([g.account, g.name, "", "Total and closing balance", "", "", d(g.debit), d(g.credit), d(g.closing)]);
      }
      break;
    case "rentroll":
      out.push(["Property", "Tenant", "Related party", "Status", "Start", "End", "Rent a month", "Deposit", "Charged", "Received", "Balance due"]);
      for (const z of x.rentRoll) out.push([z.property, z.tenant, z.related ? "Yes" : "No", STATUS[z.status] ?? z.status, z.start, z.end, d(z.monthly), d(z.deposit), d(z.charged), d(z.received), d(z.balance)]);
      break;
    case "loans":
      out.push(["Direction", "Lender or borrower", "Property", "Rate", "Terms confirmed", "Balance at start", "New in the period", "Principal paid", "Interest paid", "Balance at end", "Account balance in the books"]);
      for (const z of x.loans.rows) out.push([z.direction === "nop_paying" ? "NOP pays" : "NOP made", z.holder ?? z.party, z.property, pct(z.rate), z.confirmed ? "Yes" : "No", d(z.start), d(z.added), d(z.principal), d(z.interest), d(z.end), z.accountBalance == null ? null : d(z.accountBalance)]);
      out.push([]); out.push(["Year", "Loan", "Interest", "Principal"]);
      for (const b of x.loans.byYear) out.push([b.year, b.label, d(b.interest), d(b.principal)]);
      break;
    case "owners":
      out.push(["Date", "Account", "Description", "Amount"]);
      for (const l of x.owners.lines) out.push([l.date, l.name, l.description, d(l.amount)]);
      for (const t of x.owners.accounts) out.push(["", `Total ${t.name}`, "", d(t.total)]);
      break;
    case "vendors":
      out.push(["Kind", "Payee", "Total paid", "By card", "Other ways", "W-9", "May need", "Note"]);
      for (const z of x.vendors.rows) out.push([z.kind, z.payee, d(z.total), d(z.card), d(z.other), z.w9, z.mayNeed, z.note]);
      if (x.vendors.threshold != null) out.push([], ["Threshold", d(x.vendors.threshold), x.vendors.thresholdSource ?? ""]);
      break;
    case "schedule": {
      const e = x.schedule;
      out.push(["FOR THE ACCOUNTANT TO REVIEW — not a tax return"]);
      out.push(["Line", "Item", ...e.columns.map((c) => c.label)]);
      out.push(["3", "Rents received", ...e.rents.map(d)]);
      if (e.otherIncome.some((v) => v)) out.push(["", "Other income (accountant places it)", ...e.otherIncome.map(d)]);
      for (const l of e.lines) out.push([l.line, l.label, ...l.values.map(d)]);
      out.push(["18", "Depreciation (from the accountant)", ...e.columns.map(() => null)]);
      for (const l of e.other) out.push(["19", `Other: ${l.name}`, ...l.values.map(d)]);
      out.push(["20", "Total expenses (before depreciation)", ...e.totalExpenses.map(d)]);
      out.push(["21", "Income or (loss), before depreciation", ...e.net.map(d)]);
      break;
    }
  }
  return out;
}

export const REPORT_CSS = `
.nopfs table.fs.gl { margin-bottom: 14px; }
.nopfs table.fs.gl thead th { font-size: 12px; }
.nopfs .nw { white-space: nowrap; }
.nopfs .mut { color: #6b7671; font-size: 11px; }
.nopfs .badn { color: #a32d2d; font-weight: 600; }
.nopfs h3 { font-size: 14px; color: #034333; margin: 16px 0 6px; font-weight: 600; }
.nopfs a { color: inherit; text-decoration: underline; text-decoration-color: #b18731; text-underline-offset: 2px; }
.nopfs .stampline { margin: 4px 0; font-size: 12px; }
`;
