import Link from "next/link";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { documentChoices, packageChecklist, packages } from "@/lib/nop/package";
import { computeReports } from "@/lib/nop/reports";
import { money } from "@/lib/nop/statements";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { BuildPackage, MakeLink, MarkSent, RevokeLink } from "@/components/nop/NopTaxes";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const VIEWS = [
  { key: "year", label: "This year" },
  { key: "property", label: "Property tax" },
  { key: "package", label: "Accountant package" },
  { key: "1099", label: "1099s" },
  { key: "rules", label: "Rules" },
  { key: "update", label: "Yearly update" },
] as const;
type View = (typeof VIEWS)[number]["key"];
const LATER: Partial<Record<View, string>> = {
  year: "This year's tax timeline: what is due, when, and what is done.",
  property: "Property tax by year for each property: notices, protests, bills and payments.",
  rules: "The current tax and law rules, each with its source.",
  update: "The twice-yearly update of the tax and law rules, checked before you approve it.",
};
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  const sp = await searchParams;
  const view: View = (VIEWS.find((v) => v.key === sp.v)?.key ?? "package") as View;
  if (!(await nopTablesReady()) || !db) {
    return (<><h1 className="nop-title">Taxes</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first. If you set it up before this update, press Set up NOP once more.</NopEmpty></>);
  }
  const thisYear = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(0, 4));
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(5) >= "12-01" ? thisYear : thisYear - 1;
  const years = [thisYear, thisYear - 1, thisYear - 2];

  return (
    <>
      <h1 className="nop-title">Taxes</h1>
      <p className="nop-sub">Reminders and estimates, not tax advice. The accountant makes the final call.</p>
      <nav className="nop-tabs" aria-label="Taxes" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-tax-tabs">
        {VIEWS.map((v) => <Link key={v.key} href={`?v=${v.key}&year=${year}`} aria-current={v.key === view ? "page" : undefined}>{v.label}</Link>)}
      </nav>
      {(view === "package" || view === "1099") && (
        <form method="get" className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.75rem" }}>
          <input type="hidden" name="v" value={view} />
          <label className="nop-field">Tax year<select name="year" defaultValue={year} data-testid="nop-tax-year">{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          <button type="submit" className="nop-btn nop-btn-quiet">Show</button>
        </form>
      )}
      <div style={{ marginTop: "1rem" }}>
        {LATER[view] && <div className="nop-section"><div className="nop-pad"><span className="nop-badge warn">Coming in phase 5</span><p className="nop-muted" style={{ marginTop: "0.6rem" }}>{LATER[view]}</p></div></div>}
        {view === "package" && await PackageView({ year, actorId: actor.id })}
        {view === "1099" && await Form1099View({ year })}
      </div>
    </>
  );
}

async function PackageView({ year, actorId }: { year: number; actorId: number }) {
  const r = await computeReports(db!, `${year}-01-01`, `${year}-12-31`, { only: ["vendors"] });
  const [checks, docs, built] = await Promise.all([packageChecklist(year, r), documentChoices(year), packages(year)]);
  return (
    <>
      <section className="nop-section" data-testid="nop-pkg-checklist">
        <h2>Before you build the {year} package</h2>
        <div className="nop-pad">
          <ul className="nop-checklist">
            {checks.map((c) => (
              <li key={c.key} data-testid={`nop-pkg-check-${c.key}`} data-ok={c.ok ? "1" : "0"}>
                <span className={`mark ${c.ok ? "ok" : "no"}`} aria-label={c.ok ? "Done" : "Not done"}>{c.ok ? "✓" : "✗"}</span>
                <span><strong>{c.label}</strong><br /><span className="nop-muted">{c.detail}</span>{c.href && !c.ok && <> <Link href={c.href}>Open</Link></>}</span>
              </li>
            ))}
          </ul>
          <p className="nop-muted" style={{ marginBottom: 0 }}>You can build it before everything is ticked; the cover page then says <strong>Draft</strong> and lists what is open.</p>
        </div>
      </section>

      <section className="nop-section">
        <h2>Build the package</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>One zip with: a cover page of totals, the checklist and every open question; all the reports as a PDF and an Excel workbook; the general ledger; the loan schedules; the asset list and inventory; the night-log note for 4121 Middlebrook; the mileage log; the 1099 review; and the documents you choose. Each build is saved under Documents → Tax returns and never changes.</p>
          <BuildPackage year={year} docs={docs} />
        </div>
      </section>

      <section className="nop-section" data-testid="nop-pkg-list">
        <h2>Packages built for {year}</h2>
        <div className="nop-pad">
          {!built.length && <p className="nop-muted" style={{ margin: 0 }}>None yet.</p>}
          {built.map((p) => (
            <div key={p.id} className="nop-pkg" data-testid={`nop-pkg-${p.id}`}>
              <h3>Built {when(p.builtAt)} {p.draft && <span className="nop-badge warn" style={{ marginLeft: "0.4rem" }}>Draft</span>} {p.sentOn && <span className="nop-badge ok" style={{ marginLeft: "0.4rem" }}>Sent</span>}</h3>
              <p className="nop-muted" style={{ margin: "0 0 0.5rem" }}>
                By {p.builtBy}. {p.contents.length} files, {(p.bytes / 1048576).toFixed(1)} MB. Net income {money(Number(p.totals.net ?? 0))}; {Number(p.totals.openQuestions ?? 0)} open questions.
                {p.sentOn && <> Sent {day(p.sentOn)} to {p.sentTo}.</>}
              </p>
              <div className="nop-row" style={{ gap: "0.5rem", marginBottom: "0.5rem" }}>
                {p.documentId && <a className="nop-btn nop-btn-quiet" href={`${fileLink(p.documentId, actorId)}&download=1`} data-testid={`nop-pkg-download-${p.id}`}>Download the zip</a>}
                {!p.sentOn && <MarkSent id={p.id} />}
              </div>
              <details className="nop-details"><summary>What is in it</summary><ul style={{ margin: "0.3rem 0 0.5rem", paddingLeft: "1.2rem", fontSize: "0.88rem" }}>{p.contents.map((c) => <li key={c.name}>{c.name}</li>)}</ul></details>
              <MakeLink id={p.id} />
              {p.links.length > 0 && (
                <table className="nop-table" style={{ marginTop: "0.6rem" }}>
                  <thead><tr><th>Link made</th><th>Expires</th><th>Opened</th><th></th></tr></thead>
                  <tbody>{p.links.map((l) => (
                    <tr key={l.id} data-testid={`nop-pkg-linkrow-${l.id}`}>
                      <td>{when(l.createdAt)}</td>
                      <td>{l.revokedAt ? `Ended ${when(l.revokedAt)}` : l.live ? when(l.expiresAt) : `Expired ${when(l.expiresAt)}`}</td>
                      <td>{l.openedCount ? `${l.openedCount} time${l.openedCount === 1 ? "" : "s"}, last ${when(l.lastOpenedAt!)}` : "Not yet"}</td>
                      <td>{l.live && <RevokeLink id={l.id} />}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

async function Form1099View({ year }: { year: number }) {
  const r = await computeReports(db!, `${year}-01-01`, `${year}-12-31`, { only: ["vendors"] });
  const v = r.extras.vendors;
  const may = v.rows.filter((x) => x.mayNeed.startsWith("Form"));
  const KIND = { interest: "Interest", rent: "Rent", services: "Services and repairs", other: "Other" } as const;
  return (
    <>
      <section className="nop-section" data-testid="nop-1099-summary">
        <h2>Who may need a 1099 for {year}</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>{v.threshold != null ? <>The reporting threshold for {year} is <strong>{money(v.threshold)}</strong> per payee for rent and services{v.thresholdSource && <> (<a href={v.thresholdSource} target="_blank" rel="noreferrer">IRS source</a>)</>}. Interest of $600 or more is usually reported on Form 1099-INT.</> : <>No 1099 threshold for {year} is in the tax and law rules yet.</>} Card payments are left out; the card company reports those. The accountant decides who gets a form.</p>
          {may.length ? (
            <ul className="nop-checklist">{may.map((x) => (
              <li key={`${x.payee}-${x.kind}`} data-testid="nop-1099-may">
                <span className="mark no">!</span>
                <span><strong>{x.payee}</strong>: {x.mayNeed}, {money(x.other)} paid other than by card. W-9: {x.w9 === "unknown" ? "not on file" : x.w9 === "no contact" ? "no contact record" : x.w9}.{x.note && <span className="nop-muted"> {x.note}</span>}</span>
              </li>
            ))}</ul>
          ) : <p className="nop-muted" style={{ margin: 0 }}>Nobody is over the threshold.</p>}
        </div>
      </section>
      <section className="nop-section">
        <h2>Totals by payee</h2>
        <div className="nop-pad" style={{ overflowX: "auto" }}>
          <table className="nop-table" data-testid="nop-1099-table">
            <thead><tr><th>Payee</th><th>Kind</th><th className="num">Total</th><th className="num">By card</th><th className="num">Other ways</th><th>W-9</th><th>May need</th></tr></thead>
            <tbody>{v.rows.map((x) => (
              <tr key={`${x.payee}-${x.kind}`}>
                <td>{x.kind === "interest" ? x.payee : <Link href={`/admin/nop/reports?s=ledger&from=${year}-01-01&to=${year}-12-31&vendor=${encodeURIComponent(x.payee)}`}>{x.payee}</Link>}</td>
                <td>{KIND[x.kind]}</td><td className="num">{money(x.total)}</td><td className="num">{money(x.card)}</td><td className="num">{money(x.other)}</td>
                <td>{x.w9 === "unknown" ? "Not on file" : x.w9 === "no contact" ? "—" : x.w9}</td><td>{x.mayNeed}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="nop-muted" style={{ marginBottom: 0 }}>W-9 status comes from Contacts (added in a later phase). Download this as Excel from <Link href={`/admin/nop/reports?s=vendors&from=${year}-01-01&to=${year}-12-31`}>Reports</Link>.</p>
        </div>
      </section>
    </>
  );
}
