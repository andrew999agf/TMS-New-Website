import Link from "next/link";
import { db } from "@/db";
import { nopStatus } from "@/lib/nop/setup";
import { computeStatements } from "@/lib/nop/statements";
import { STATEMENT_CSS, STATEMENT_KEYS, STATEMENT_TITLES, periodLabel, statementBody, type StatementKey } from "@/lib/nop/statement-render";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { NopNotesEditor } from "@/components/nop/NopNotesEditor";
import { Download, FileDown, Printer } from "lucide-react";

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
  const key = ((STATEMENT_KEYS as readonly string[]).includes(pick("s")) ? pick("s") : "pl") as StatementKey;
  const bad = from > to;
  const s = await computeStatements(db, bad ? to : from, to);
  const q = (extra: Record<string, string>) => `?${new URLSearchParams({ from, to, s: key, ...extra }).toString()}`;
  const api = (extra: Record<string, string>) => `/api/nop/statements?${new URLSearchParams({ from, to, ...extra }).toString()}`;
  const years = ["2026", "2027"];
  return (
    <>
      <h1 className="nop-title">Reports</h1>
      <p className="nop-sub">The financial statements, built from the ledger for any dates. Download any statement as CSV, the full set or one statement as PDF, or print them. Comparisons with the prior period, clicking a number to see its transactions, and the other reports arrive in phase 4.</p>

      <form className="nop-section nop-pad nop-row" method="get" style={{ marginTop: "1.25rem" }} data-testid="nop-range">
        <input type="hidden" name="s" value={key} />
        <label className="nop-field">From<input type="date" name="from" defaultValue={from} required /></label>
        <label className="nop-field">To<input type="date" name="to" defaultValue={to} required /></label>
        <button type="submit" className="nop-btn">Show</button>
        <span className="nop-muted" style={{ fontSize: "0.85rem" }}>Whole year:</span>
        {years.map((y) => <Link key={y} className="nop-btn nop-btn-quiet" href={`?${new URLSearchParams({ from: `${y}-01-01`, to: `${y}-12-31`, s: key })}`}>{y}</Link>)}
      </form>
      {bad && <p className="nop-alert" role="alert" style={{ marginTop: "0.75rem" }}>The start date is after the end date.</p>}

      <nav className="nop-tabs" aria-label="Statements" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-statement-tabs">
        {STATEMENT_KEYS.map((k) => <Link key={k} href={q({ s: k })} aria-current={k === key ? "page" : undefined}>{STATEMENT_TITLES[k]}</Link>)}
      </nav>

      <div className="nop-row" style={{ margin: "1rem 0", justifyContent: "space-between" }}>
        <p style={{ margin: 0 }} data-testid="nop-draft">
          {s.draft
            ? <span className="nop-badge warn">Draft: {s.lockedMonths} of {s.months} months closed</span>
            : <span className="nop-badge ok">✓ Closed period</span>}
          <span className="nop-muted" style={{ marginLeft: "0.5rem", fontSize: "0.85rem" }}>{periodLabel(s)}. Cash basis, before depreciation.</span>
        </p>
        <span className="nop-row" style={{ gap: "0.5rem" }}>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "csv" })} data-testid="nop-fs-csv"><Download size={15} aria-hidden="true" /> CSV</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "pdf" })} data-testid="nop-fs-pdf"><FileDown size={15} aria-hidden="true" /> PDF</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: key, format: "print" })} target="_blank" rel="noopener" data-testid="nop-fs-print"><Printer size={15} aria-hidden="true" /> Print</a>
          <a className="nop-btn" href={api({ s: "all", format: "pdf" })} data-testid="nop-fs-pdf-all"><FileDown size={15} aria-hidden="true" /> All statements, PDF</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: "all", format: "print" })} target="_blank" rel="noopener" data-testid="nop-fs-print-all"><Printer size={15} aria-hidden="true" /> Print all</a>
          <a className="nop-btn nop-btn-quiet" href={api({ s: "all", format: "csv" })} data-testid="nop-fs-csv-all"><Download size={15} aria-hidden="true" /> All, CSV</a>
        </span>
      </div>

      <section className="nop-section nop-pad" style={{ overflowX: "auto" }}>
        <style dangerouslySetInnerHTML={{ __html: STATEMENT_CSS }} />
        <div className="nopfs" data-testid="nop-statement">
          <h2>{STATEMENT_TITLES[key]}</h2>
          <div dangerouslySetInnerHTML={{ __html: statementBody(s, key) }} />
        </div>
      </section>
      {key === "notes" && <NopNotesEditor year={Number(to.slice(0, 4))} initial={s.notes} />}
    </>
  );
}
