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
import { ApproveSet, CopyPrompt, ExtensionToggle, QuickDone, TaxYearEditor, UpdateImport } from "@/components/nop/NopTasks";
import { conditionLabel, context, timeline, type TimelineItem } from "@/lib/nop/tasks";
import { propertyTax } from "@/lib/nop/property-tax";
import { buildPrompt, ruleSets, updateYear } from "@/lib/nop/rules";
import { todayCentral } from "@/lib/nop/properties";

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
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  const sp = await searchParams;
  const view: View = (VIEWS.find((v) => v.key === sp.v)?.key ?? "year") as View;
  if (!(await nopTablesReady()) || !db) {
    return (<><h1 className="nop-title">Taxes</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first. If you set it up before this update, press Set up NOP once more.</NopEmpty></>);
  }
  const thisYear = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(0, 4));
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(5) >= "12-01" ? thisYear : thisYear - 1;
  const years = view === "year" ? [thisYear + 1, thisYear, thisYear - 1] : [thisYear, thisYear - 1, thisYear - 2];

  return (
    <>
      <h1 className="nop-title">Taxes</h1>
      <p className="nop-sub">Reminders and estimates, not tax advice. The accountant makes the final call.</p>
      <nav className="nop-tabs" aria-label="Taxes" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-tax-tabs">
        {VIEWS.map((v) => <Link key={v.key} href={`?v=${v.key}&year=${year}`} aria-current={v.key === view ? "page" : undefined}>{v.label}</Link>)}
      </nav>
      {(view === "package" || view === "1099" || view === "year") && (
        <form method="get" className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.75rem" }}>
          <input type="hidden" name="v" value={view} />
          {view === "year" && sp.all === "1" && <input type="hidden" name="all" value="1" />}
          <label className="nop-field">Tax year<select name="year" defaultValue={view === "year" && !/^\d{4}$/.test(sp.year ?? "") ? thisYear : year} data-testid="nop-tax-year">{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          <button type="submit" className="nop-btn nop-btn-quiet">Show</button>
        </form>
      )}
      <div style={{ marginTop: "1rem" }}>
        {view === "year" && await YearView({ year: /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : thisYear, all: sp.all === "1" })}
        {view === "property" && await PropertyTaxView()}
        {view === "rules" && await RulesView()}
        {view === "update" && await UpdateView()}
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
                      <td data-label="Link made">{when(l.createdAt)}</td>
                      <td data-label="Expires">{l.revokedAt ? `Ended ${when(l.revokedAt)}` : l.live ? when(l.expiresAt) : `Expired ${when(l.expiresAt)}`}</td>
                      <td data-label="Opened">{l.openedCount ? `${l.openedCount} time${l.openedCount === 1 ? "" : "s"}, last ${when(l.lastOpenedAt!)}` : "Not yet"}</td>
                      <td data-label="">{l.live && <RevokeLink id={l.id} />}</td>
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
                <td data-label="Payee">{x.kind === "interest" ? x.payee : <Link href={`/admin/nop/reports?s=ledger&from=${year}-01-01&to=${year}-12-31&vendor=${encodeURIComponent(x.payee)}`}>{x.payee}</Link>}</td>
                <td data-label="Kind">{KIND[x.kind]}</td><td className="num" data-label="Total">{money(x.total)}</td><td className="num" data-label="By card">{money(x.card)}</td><td className="num" data-label="Other ways">{money(x.other)}</td>
                <td data-label="W-9">{x.w9 === "unknown" ? "Not on file" : x.w9 === "no contact" ? "—" : x.w9}</td><td data-label="May need">{x.mayNeed}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="nop-muted" style={{ marginBottom: 0 }}>W-9 status comes from Contacts (added in a later phase). Download this as Excel from <Link href={`/admin/nop/reports?s=vendors&from=${year}-01-01&to=${year}-12-31`}>Reports</Link>.</p>
        </div>
      </section>
    </>
  );
}

const STATE: Record<TimelineItem["state"], string> = { done: "Done", skipped: "Skipped", open: "Open", overdue: "Overdue", snoozed: "Snoozed", planned: "Coming", paused: "Paused", "not-applicable": "Does not apply" };
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
const dm = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

async function YearView({ year, all }: { year: number; all: boolean }) {
  const items = (await timeline(year)).filter((i) => all || (i.category === "tax" || i.category === "property tax" || i.category === "company") && !i.monthly);
  const ctx = await context();
  const ty = ctx.years.get(year - 1);
  const months = [...new Set(items.map((i) => i.due.slice(0, 7)))].sort();
  const today = todayCentral();
  const counts = { overdue: items.filter((i) => i.state === "overdue").length, open: items.filter((i) => i.state === "open").length, done: items.filter((i) => i.state === "done").length };
  return (
    <>
      <section className="nop-section" data-testid="nop-year">
        <h2>{year} by month</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>{counts.overdue ? <strong className="nop-bad-text">{counts.overdue} overdue. </strong> : null}{counts.open} open, {counts.done} done. Dates that fall on a weekend or federal holiday move to the next business day where the rule allows; property tax stays January 31. Emails go out at 7:00 a.m. Central on each reminder day until the item is done.</p>
          <p className="nop-muted" style={{ marginTop: 0 }}>{all ? <>Showing every reminder, including monthly ones. <Link href={`?v=year&year=${year}`}>Show tax items only</Link></> : <>Showing tax and property tax items. <Link href={`?v=year&year=${year}&all=1`} data-testid="nop-year-all">Show every reminder</Link></>}</p>
          {months.map((m) => (
            <div key={m} className="nop-month">
              <h3>{monthName(m)}</h3>
              <ul className="nop-tl">{items.filter((i) => i.due.startsWith(m)).map((i) => (
                <li key={i.key} data-testid="nop-tl-item" data-code={i.code} data-state={i.state} data-due={i.due}>
                  <span className="when">{dm(i.due)}</span>
                  <span className="what">
                    {i.taskId ? <Link href={`/admin/nop/tasks/${i.taskId}`}>{i.title}</Link> : <strong>{i.title}</strong>} <span className={`nop-state ${i.state}`}>{STATE[i.state]}</span>
                    <div className="meta">
                      {i.state === "done" && i.doneAt && <>Done {new Date(i.doneAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" })} by {i.doneBy}. </>}
                      {i.state === "skipped" && <>Skipped: {i.skippedReason}. </>}
                      {i.state === "snoozed" && i.snoozedUntil && <>Snoozed until {dm(i.snoozedUntil)}. </>}
                      {i.state === "not-applicable" && <>{conditionLabel(i.condition)}. </>}
                      {i.proofDocumentId && <>Proof: {i.proofTitle}. </>}
                      {i.steps.length > 0 && <>{i.steps.length} step{i.steps.length === 1 ? "" : "s"}. </>}
                      {i.source && <a href={i.source} target="_blank" rel="noreferrer">Official source</a>}
                    </div>
                  </span>
                  <span>{i.taskId && (i.state === "open" || i.state === "overdue") && i.due <= today.slice(0, 4) + "-12-31" && <QuickDone id={i.taskId} />}</span>
                </li>
              ))}</ul>
            </div>
          ))}
        </div>
      </section>
      <section className="nop-section">
        <h2>Extensions for tax year {year - 1}</h2>
        <div className="nop-pad">
          <p className="nop-muted" style={{ marginTop: 0 }}>Some reminders apply only if a return was extended. Tick what was filed.</p>
          <ExtensionToggle year={year - 1} which="extension_filed" value={!!ty?.extension_filed} label={`The LLC's ${year - 1} return was extended (to September 15)`} />
          <ExtensionToggle year={year - 1} which="owner_extension_filed" value={!!ty?.owner_extension_filed} label={`The owners' ${year - 1} return was extended (to October 15)`} />
        </div>
      </section>
    </>
  );
}

async function PropertyTaxView() {
  const rows = await propertyTax();
  const m = (c: number | null) => (c == null ? "—" : money(c));
  return (
    <>
      <p className="nop-note" style={{ marginTop: 0 }}>Pay each year&apos;s property tax by <strong>January 31</strong> of the next year. Protests are usually due May 15 or 30 days after the notice, whichever is later; use the date printed on the notice.</p>
      {rows.map((p) => (
        <section key={p.code} className="nop-section" data-testid={`nop-ptax-${p.code}`}>
          <h2>{p.name} <span className="nop-muted" style={{ fontWeight: 400, fontSize: "0.85rem" }}>{p.county} County</span></h2>
          <div className="nop-pad" style={{ overflowX: "auto" }}>
            <table className="nop-table">
              <thead><tr><th>Year</th><th className="num">Notice value</th><th>Protest</th><th className="num">Final value</th><th className="num">Tax bill</th><th>Paid</th><th className="num">Paid in the books</th><th>Receipt</th><th></th></tr></thead>
              <tbody>{p.years.map((y) => (
                <tr key={y.year}>
                  <td data-label="Year">{y.year}</td><td className="num" data-label="Notice value">{m(y.notice)}</td><td data-label="Protest">{y.protest ?? "—"}</td><td className="num" data-label="Final value">{m(y.final)}</td><td className="num" data-label="Tax bill">{m(y.billed)}</td>
                  <td data-label="Paid">{y.paidOn ? new Date(`${y.paidOn}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "—"}</td>
                  <td className="num" data-label="Paid in the books">{y.paidInBooks ? <Link href={`/admin/nop/reports?s=ledger&from=${y.year}-01-01&to=${y.year + 1}-12-31&account=6500&property=${p.code}`}>{money(y.paidInBooks)}</Link> : "—"}</td>
                  <td data-label="Receipt">{y.receipts.length ? y.receipts.map((r) => r.title).join(", ") : <span className="nop-muted">None filed</span>}</td>
                  <td data-label=""><TaxYearEditor code={p.code} row={y} /></td>
                </tr>
              ))}</tbody>
            </table>
            <div style={{ marginTop: "0.5rem" }}><TaxYearEditor code={p.code} row={null} /></div>
            <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.82rem" }}>&ldquo;Paid in the books&rdquo; counts property tax paid in that year and the next January, from Bookkeeping. Receipts are documents filed under Property tax for the property and year.</p>
          </div>
        </section>
      ))}
    </>
  );
}

async function RulesView() {
  const sets = await ruleSets();
  const cur = sets.find((s) => s.status === "approved") ?? sets.find((s) => s.status === "proposed");
  if (!cur) return <NopEmpty title="No rules yet">Import the portal package; its tax and law rules load with it.</NopEmpty>;
  const v = (x: unknown) => (typeof x === "number" ? x.toLocaleString("en-US") : typeof x === "string" ? x : JSON.stringify(x));
  return (
    <>
      <section className="nop-section" data-testid="nop-rules">
        <h2>Rules for tax year {cur.taxYear} <span className={`nop-badge ${cur.status === "approved" ? "ok" : "warn"}`} style={{ marginLeft: "0.4rem" }}>{cur.status === "approved" ? "Approved" : "Not approved yet"}</span></h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Version {cur.version}, checked {new Date(`${cur.checkedOn}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" })}{cur.checkedBy ? ` by ${cur.checkedBy}` : ""}. {cur.approvedBy ? `Approved by ${cur.approvedBy} on ${new Date(cur.approvedAt!).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" })}.` : "Nobody has approved it yet."}</p>
          {cur.status === "proposed" && <div style={{ marginBottom: "0.75rem" }}><ApproveSet id={cur.id} /></div>}
          <div style={{ overflowX: "auto" }}>
            <table className="nop-table">
              <thead><tr><th>Rule</th><th>Value</th><th>Source</th><th>Checked</th></tr></thead>
              <tbody>{cur.rules.map((r) => (
                <tr key={r.key}>
                  <td data-label="Rule">{r.key.replace(/_/g, " ")}{r.note ? <div className="nop-muted" style={{ fontSize: "0.8rem" }}>{r.note}</div> : null}</td>
                  <td data-label="Value">{v(r.value)}{r.unit ? <span className="nop-muted"> {r.unit}</span> : null}{r.status === "unconfirmed" && <span className="nop-badge warn" style={{ marginLeft: "0.3rem" }}>Unconfirmed</span>}</td>
                  <td data-label="Source">{r.source ? <a href={r.source} target="_blank" rel="noreferrer">{new URL(r.source).hostname.replace(/^www\./, "")}</a> : <span className="nop-muted">No source</span>}</td>
                  <td data-label="Checked">{r.checked ?? cur.checkedOn}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </section>
      {sets.length > 1 && (
        <section className="nop-section"><h2>Earlier versions</h2><div className="nop-pad"><ul style={{ margin: 0, paddingLeft: "1.2rem" }}>{sets.filter((s) => s.id !== cur.id).map((s) => <li key={s.id}>{s.taxYear}, version {s.version}: {s.status}{s.approvedBy ? `, approved by ${s.approvedBy}` : ""}</li>)}</ul><p className="nop-muted" style={{ marginBottom: 0 }}>Past versions never change.</p></div></section>
      )}
    </>
  );
}

async function UpdateView() {
  const prompt = await buildPrompt();
  const year = updateYear();
  return (
    <>
      <section className="nop-section" data-testid="nop-update-step1">
        <h2>1. Ask Claude to check the rules for {year}</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Do this on December 1 and again on June 15 (you get an email both times). Press <strong>Copy prompt</strong>, paste it into Claude, and let it check the official sources. The app never contacts an AI service itself.</p>
          <CopyPrompt text={prompt} />
        </div>
      </section>
      <section className="nop-section">
        <h2>2. Paste Claude&apos;s answer and approve</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>The app checks the format and shows the current and proposed values side by side, with links. <strong>Nothing changes until you approve.</strong> Approving saves a new version for that tax year; past years never change, and reminder changes apply to future dates only.</p>
          <UpdateImport />
        </div>
      </section>
    </>
  );
}
