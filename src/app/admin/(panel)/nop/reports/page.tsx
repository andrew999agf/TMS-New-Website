import Link from "next/link";
import { db } from "@/db";
import { nopStatus } from "@/lib/nop/setup";
import { computeReports, type CompareMode } from "@/lib/nop/reports";
import { REPORT_KEYS } from "@/lib/nop/report-render";
import { pickLists } from "@/lib/nop/books";
import { ALL_KEYS, STATEMENT_CSS, STATEMENT_KEYS, periodLabel, statementBody, titleOf, type AnyKey } from "@/lib/nop/statement-render";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { NopNotesEditor } from "@/components/nop/NopNotesEditor";
import { Download, FileDown, FileSpreadsheet, Printer } from "lucide-react";

const SHORT: Record<string, string> = { ledger: "General ledger", rentroll: "Rent roll", loans: "Loans", owners: "Owner activity", vendors: "1099 review", schedule: "Schedule E layout" };

export const dynamic = "force-dynamic";
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export default async function NopReports({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const status = await nopStatus();
  if (!status.seeded || !db) {
    return (
      <>
        <h1 className="nop-title">Reports</h1>
        <div style={{ marginTop: "1.5rem" }}><NopEmpty title="No books yet" action={{ label: "Open Settings", href: "/admin/nop/settings" }}>The financial statements are built from the company&apos;s ledger. Set up NOP and import the data first.</NopEmpty></div>
      </>
    );
  }
  const sp = await searchParams;
  const pick = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const defaultYear = "2026";
  const from = YMD.test(pick("from")) ? pick("from") : `${defaultYear}-01-01`;
  const to = YMD.test(pick("to")) ? pick("to") : `${defaultYear}-12-31`;
  const key = ((ALL_KEYS as string[]).includes(pick("s")) ? pick("s") : "pl") as AnyKey;
  const bad = from > to;
  const compare = (["prior", "year"].includes(pick("compare")) ? pick("compare") : "none") as CompareMode;
  const canCompare = key === "pl" || key === "balance" || key === "cash";
  const filter = { account: pick("account") || undefined, property: pick("property") || undefined, vendor: pick("vendor") || undefined };
  const s = await computeReports(db, bad ? to : from, to, { compare: canCompare ? compare : "none", filter, only: [key] });
  const keep = (extra: Record<string, string>) => {
    const base: Record<string, string> = { from, to, s: key };
    if (compare !== "none") base.compare = compare;
    for (const [k, v] of Object.entries(filter)) if (v && key === "ledger") base[k] = v;
    const out = { ...base, ...extra };
    for (const k of Object.keys(out)) if (out[k] === "") delete out[k];
    return out;
  };
  const q = (extra: Record<string, string>) => `?${new URLSearchParams(keep(extra)).toString()}`;
  const api = (extra: Record<string, string>) => `/api/nop/statements?${new URLSearchParams(keep(extra)).toString()}`;
  const link = (x: Record<string, string>) => (x.lease ? `/admin/nop/leases/${encodeURIComponent(x.lease)}` : x.loan ? `/admin/nop/loans/${encodeURIComponent(x.loan)}` : `?${new URLSearchParams({ from, to, ...x }).toString()}`);
  const lists = key === "ledger" ? await pickLists() : null;
  const years = ["2026", "2027"];
  return (
    <>
      <h1 className="nop-title">Reports</h1>
      <p className="nop-sub">The financial statements and reports, built from the ledger for any dates. Click a number or a line to see the transactions behind it. Download any of them as Excel, CSV or PDF, or print them.</p>

      <form className="nop-section nop-pad nop-row" method="get" style={{ marginTop: "1.25rem" }} data-testid="nop-range">
        <input type="hidden" name="s" value={key} />
        {canCompare && (
          <label className="nop-field">Compare with
            <select name="compare" defaultValue={compare} data-testid="nop-compare">
              <option value="none">Nothing</option><option value="prior">The prior period</option><option value="year">The same dates a year earlier</option>
            </select>
          </label>
        )}
        <label className="nop-field">From<input type="date" name="from" defaultValue={from} required /></label>
        <label className="nop-field">To<input type="date" name="to" defaultValue={to} required /></label>
        <button type="submit" className="nop-btn">Show</button>
        <span className="nop-muted" style={{ fontSize: "0.85rem" }}>Whole year:</span>
        {years.map((y) => <Link key={y} className="nop-btn nop-btn-quiet" href={`?${new URLSearchParams({ from: `${y}-01-01`, to: `${y}-12-31`, s: key })}`}>{y}</Link>)}
      </form>
      {bad && <p className="nop-alert" role="alert" style={{ marginTop: "0.75rem" }}>The start date is after the end date.</p>}

      <nav className="nop-tabs" aria-label="Statements" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-statement-tabs">
        {STATEMENT_KEYS.map((k) => <Link key={k} href={q({ s: k, account: "", property: "", vendor: "" })} aria-current={k === key ? "page" : undefined}>{titleOf(k)}</Link>)}
      </nav>
      <nav className="nop-tabs" aria-label="Other reports" style={{ marginTop: "0.5rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-report-tabs">
        {REPORT_KEYS.map((k) => <Link key={k} href={q({ s: k, account: "", property: "", vendor: "" })} aria-current={k === key ? "page" : undefined} data-testid={`nop-report-${k}`}>{SHORT[k]}</Link>)}
      </nav>
      {key === "ledger" && lists && (
        <form className="nop-section nop-pad nop-row" method="get" style={{ marginTop: "0.75rem" }} data-testid="nop-gl-filter">
          <input type="hidden" name="s" value="ledger" /><input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} />
          <label className="nop-field">Account<select name="account" defaultValue={filter.account ?? ""}><option value="">All accounts</option>{lists.accounts.map((x) => <option key={x.number} value={x.number}>{x.number} {x.name}</option>)}</select></label>
          <label className="nop-field">Property<select name="property" defaultValue={filter.property ?? ""}><option value="">All</option>{lists.properties.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}<option value="none">No property</option></select></label>
          <label className="nop-field">Vendor or words<input name="vendor" defaultValue={filter.vendor ?? ""} /></label>
          <button type="submit" className="nop-btn">Show</button>
          {(filter.account || filter.property || filter.vendor) && <Link className="nop-btn nop-btn-quiet" href={`?${new URLSearchParams({ from, to, s: "ledger" })}`}>Show everything</Link>}
        </form>
      )}

      <div className="nop-row" style={{ margin: "1rem 0", justifyContent: "space-between" }}>
        <p style={{ margin: 0 }} data-testid="nop-draft">
          {s.draft
            ? <span className="nop-badge warn">Draft: {s.lockedMonths} of {s.months} months closed</span>
            : <span className="nop-badge ok">✓ Closed period</span>}
          <span className="nop-muted" style={{ marginLeft: "0.5rem", fontSize: "0.85rem" }}>{periodLabel(s)}. Cash basis, before depreciation.</span>
        </p>
        <span className="nop-row" style={{ gap: "0.5rem" }}>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "xlsx" })} data-testid="nop-fs-xlsx"><FileSpreadsheet size={15} aria-hidden="true" /> Excel</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "csv" })} data-testid="nop-fs-csv"><Download size={15} aria-hidden="true" /> CSV</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "pdf" })} data-testid="nop-fs-pdf"><FileDown size={15} aria-hidden="true" /> PDF</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "print" })} target="_blank" rel="noopener" data-testid="nop-fs-print"><Printer size={15} aria-hidden="true" /> Print</a>
          <a className="nop-btn" href={api({ s: "all", format: "pdf" })} data-testid="nop-fs-pdf-all"><FileDown size={15} aria-hidden="true" /> All statements, PDF</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: "all", format: "print" })} target="_blank" rel="noopener" data-testid="nop-fs-print-all"><Printer size={15} aria-hidden="true" /> Print all</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: "all", format: "csv" })} data-testid="nop-fs-csv-all"><Download size={15} aria-hidden="true" /> All, CSV</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: "everything", format: "xlsx", compare: "" })} data-testid="nop-fs-xlsx-all"><FileSpreadsheet size={15} aria-hidden="true" /> Every report, Excel</a>
        </span>
      </div>

      <section className="nop-section nop-pad" style={{ overflowX: "auto" }}>
        <style dangerouslySetInnerHTML={{ __html: STATEMENT_CSS }} />
        <div className="nopfs" data-testid="nop-statement">
          <h2>{titleOf(key)}</h2>
          <div dangerouslySetInnerHTML={{ __html: statementBody(s, key, { link }) }} />
        </div>
      </section>
      {key === "notes" && <NopNotesEditor year={Number(to.slice(0, 4))} initial={s.notes} />}
    </>
  );
}
