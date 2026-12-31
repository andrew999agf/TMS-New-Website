import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { leaseDetail, trueUp } from "@/lib/nop/leases";
import { todayCentral } from "@/lib/nop/properties";
import { ActivateLease, EndLease, LateFee, MarketSupport, TrueUpButton, WaiveCharge } from "@/components/nop/NopLeases";

export const dynamic = "force-dynamic";
const m = (c: number) => fmtMoney(c / 100);
const STATUS: Record<string, string> = { draft: "Ready to sign, not signed", active: "Active", month_to_month: "Month to month", unconfirmed: "To confirm", ended: "Ended" };
const KIND: Record<string, string> = { base: "Rent", nnn: "Taxes and insurance", true_up: "True-up", late: "Late fee", other: "Other" };

export default async function Page({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) notFound();
  const code = decodeURIComponent((await params).code);
  const d = await leaseDetail(code);
  if (!d) notFound();
  const l = d.lease;
  const collecting = l.direction === "nop_collecting";
  const year = Number((await searchParams).year) || Number(todayCentral().slice(0, 4)) - 1;
  const tu = l.rentType === "triple_net" ? await trueUp(code, year) : null;
  const versions = (l.details.versions as { template: string; at: string; docx: number; pdf: number }[] | undefined) ?? [];
  const consents = (l.details.consents as { at: string; docx: number; pdf: number }[] | undefined) ?? [];
  const personal = d.payments.filter((p) => p.personal);
  const started = ["active", "month_to_month", "ended"].includes(l.status);
  const doc = (id: number) => fileLink(id, actor.id);

  return (
    <>
      <p style={{ margin: "0 0 0.5rem" }}><Link href={`/admin/nop/leases?v=${collecting ? "collecting" : "paying"}`} className="nop-mini nop-back"><ArrowLeft size={13} aria-hidden="true" /> All leases</Link></p>
      <h1 className="nop-title">{l.address.split(",")[0]}: {l.party ?? "lease"}</h1>
      <p className="nop-sub">{collecting ? "NOP is the landlord." : "NOP is the tenant."} {STATUS[l.status] ?? l.status}. {l.relatedParty && <span className="nop-badge warn" data-testid="nop-related-badge">Related party</span>}</p>

      {personal.length > 0 && <div className="nop-flag" data-testid="nop-personal-warning"><AlertTriangle size={15} aria-hidden="true" style={{ verticalAlign: "-2px", color: "var(--nop-darkgold)" }} /> <strong>Paid from a personal account.</strong> {personal.length} payment{personal.length === 1 ? "" : "s"} on this related lease came from an owner&apos;s personal account. Related rent should come from the tenant&apos;s own account.</div>}
      {l.status === "unconfirmed" && <div className="nop-flag"><strong>To confirm.</strong> {String(l.details.status ?? "")}</div>}
      {l.details.rent_note ? <div className="nop-flag">{String(l.details.rent_note)}</div> : null}

      <div className="nop-grid" style={{ marginTop: "1rem" }}>
        <div className="nop-stat"><div className="label">Rent a month</div><div className="value">{m(l.base + l.nnn)}</div><div className="nop-muted nop-mini">{l.nnn ? `${m(l.base)} base + ${m(l.nnn)} taxes and insurance` : l.rentType.replace(/_/g, " ")}</div></div>
        <div className="nop-stat"><div className="label">Balance due</div><div className="value" data-testid="nop-lease-balance">{started ? m(l.balance) : "—"}</div><div className="nop-muted nop-mini">{d.credit > 0 ? `${m(d.credit)} paid ahead` : started ? "Charges through this month, less payments" : "Charges start when the lease is active"}</div></div>
        <div className="nop-stat"><div className="label">Term</div><div className="value" style={{ fontSize: "1.05rem" }}>{l.startsOn ? fmtDate(l.startsOn) : "No start date"}</div><div className="nop-muted nop-mini">to {l.endsOn ? fmtDate(l.endsOn) : "no end date"}</div></div>
        <div className="nop-stat"><div className="label">Deposit</div><div className="value">{m(l.deposit)}</div></div>
      </div>

      {l.status === "draft" && <ActivateLease code={l.code} propertyCode={l.propertyCode} />}

      <section className="nop-section" data-testid="nop-lease-docs">
        <h2>Lease documents</h2>
        <div className="nop-pad nop-text">
          <p style={{ marginTop: 0 }}><strong>Signed lease:</strong> {l.signedDocumentId ? <a href={doc(l.signedDocumentId)} target="_blank" rel="noopener">Open the signed copy</a> : <span className="nop-bad-text">None on file.</span>} {l.details.document && !l.signedDocumentId ? <span className="nop-muted nop-mini">({String(l.details.document)})</span> : null}</p>
          {versions.length > 0 && <ul style={{ paddingLeft: "1.1rem" }} data-testid="nop-lease-versions">{versions.map((v, i) => <li key={i}>Version of {fmtDate(v.at.slice(0, 10))} ({v.template}): <a href={doc(v.docx)}>Word</a> · <a href={doc(v.pdf)} target="_blank" rel="noopener">PDF</a></li>)}</ul>}
          {consents.length > 0 && <ul style={{ paddingLeft: "1.1rem" }} data-testid="nop-lease-consents">{consents.map((v, i) => <li key={i}>Company consent of {fmtDate(v.at.slice(0, 10))}: <a href={doc(v.docx)}>Word</a> · <a href={doc(v.pdf)} target="_blank" rel="noopener">PDF</a></li>)}</ul>}
          <p className="nop-row" style={{ gap: "0.5rem", marginBottom: 0 }}>
            {l.status === "draft" && <Link className="nop-btn nop-btn-quiet" href={`/admin/nop/leases?v=new&t=${String(l.details.template ?? (l.rentType === "triple_net" ? "NOP-03" : collecting ? (l.relatedParty ? "NOP-02" : "NOP-01") : "NOP-04"))}&lease=${l.code}`} data-testid="nop-lease-edit">Fill in or change the lease</Link>}
            {l.relatedParty && <Link className={consents.length ? "nop-btn nop-btn-quiet" : "nop-btn"} href={`/admin/nop/leases?v=new&t=NOP-06&lease=${l.code}`} data-testid="nop-lease-consent">{consents.length ? "Make the company consent again" : "Make the company consent (template 06)"}</Link>}
            {started && l.status !== "ended" && <EndLease code={l.code} />}
          </p>
          {l.relatedParty && consents.length === 0 && <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>A related-party lease needs the members&apos; written consent.</p>}
          {d.documents.length > 0 && <><h3 style={{ fontSize: "0.95rem", marginBottom: "0.3rem" }}>All files for this lease</h3><ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{d.documents.map((x) => <li key={x.id}><a href={doc(x.id)} target="_blank" rel="noopener">{x.title}</a></li>)}</ul></>}
        </div>
      </section>

      {(l.relatedParty || l.marketSupport.length > 0) && (
        <section className="nop-section" data-testid="nop-support">
          <h2>Fair rent support</h2>
          <div className="nop-pad nop-text">
            {l.marketSupport.length === 0 ? <p className="nop-bad-text" style={{ margin: 0 }}>None on file. Related rent should be what an unrelated tenant would pay; keep the support here.</p>
              : <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{l.marketSupport.map((s, i) => <li key={i}>{s.note} <span className="nop-muted nop-mini">({fmtDate(s.on)})</span></li>)}</ul>}
            <MarketSupport code={l.code} />
          </div>
        </section>
      )}

      {d.lateFees.length > 0 && (
        <section className="nop-section" data-testid="nop-late-fees">
          <h2>Suggested late fees</h2>
          <div className="nop-pad nop-text">
            <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>Nothing is charged until you approve it.</p>
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{d.lateFees.map((s) => <li key={s.chargeId} style={{ marginBottom: "0.4rem" }}>Rent due {fmtDate(s.due)}: {m(s.amount)} <span className="nop-muted nop-mini">({s.basis})</span> <LateFee code={l.code} chargeId={s.chargeId} label={`late fee for ${s.due}`} /></li>)}</ul>
          </div>
        </section>
      )}

      {tu && (
        <section className="nop-section" data-testid="nop-trueup">
          <h2>Taxes and insurance true-up, {tu.year}</h2>
          <div className="nop-pad nop-text">
            <p className="nop-mini" style={{ marginTop: 0 }}>{[year - 1, year, year + 1].map((y) => <Link key={y} href={`?year=${y}`} style={{ marginRight: "0.75rem", fontWeight: y === year ? 700 : 400 }}>{y}</Link>)}</p>
            <dl className="nop-kv">
              <dt>Estimate billed</dt><dd>{m(tu.estimateBilled)}</dd>
              <dt>Property taxes paid</dt><dd>{m(tu.taxes)}</dd>
              <dt>Insurance paid</dt><dd>{m(tu.insurance)}</dd>
              <dt>Tenant&apos;s share</dt><dd>{tu.share}% = {m(tu.actualShare)}</dd>
              <dt>{tu.difference >= 0 ? "Tenant owes" : "Tenant is owed"}</dt><dd><strong data-testid="nop-trueup-diff">{m(Math.abs(tu.difference))}</strong></dd>
            </dl>
            <p className="nop-row" style={{ gap: "0.5rem" }}><a className="nop-btn nop-btn-quiet" href={`/api/nop/trueup?lease=${encodeURIComponent(l.code)}&year=${tu.year}`} target="_blank" rel="noopener" data-testid="nop-trueup-print">Print the statement</a></p>
            {tu.existingCharge != null ? <p className="nop-ok-text">Recorded: {m(tu.existingCharge)}.</p> : tu.difference !== 0 && (tu.estimateBilled || tu.actualShare) ? <TrueUpButton code={l.code} year={tu.year} difference={tu.difference} /> : null}
          </div>
        </section>
      )}

      <section className="nop-section" data-testid="nop-charges">
        <h2>Rent history</h2>
        <div className="nop-pad nop-text">
          {!started ? <p className="nop-muted" style={{ margin: 0 }}>Charges start when the lease is active.</p> : (
            <div className="nop-table"><table>
              <thead><tr><th>Due</th><th>Charge</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Open</th><th></th></tr></thead>
              <tbody>{d.charges.map((ch) => (
                <tr key={ch.id}>
                  <td data-label="Due">{fmtDate(ch.due)}</td><td data-label="Charge">{KIND[ch.kind] ?? ch.kind}{ch.waived ? <span className="nop-muted nop-mini"> (waived: {ch.waived})</span> : null}</td>
                  <td data-label="Amount" className="num">{m(ch.amount)}</td><td data-label="Paid" className="num">{m(ch.paid)}</td>
                  <td data-label="Open" className="num">{ch.waived ? "—" : ch.amount - ch.paid > 0 ? <span className="nop-bad-text">{m(ch.amount - ch.paid)}</span> : "—"}</td>
                  <td>{!ch.waived && ch.paid === 0 && ch.amount > 0 && <WaiveCharge chargeId={ch.id} />}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {!l.startsOn && started && <p className="nop-muted nop-mini">This lease has no start date on file, so charges start with the first month of the books.</p>}
        </div>
      </section>

      <section className="nop-section" data-testid="nop-payments">
        <h2>{collecting ? "Rent received" : "Rent paid"}</h2>
        <div className="nop-pad nop-text">
          {d.payments.length === 0 ? <p className="nop-muted" style={{ margin: 0 }}>None in the books yet.</p> : (
            <div className="nop-table"><table>
              <thead><tr><th>Date</th><th>From the bank line</th><th className="num">Amount</th><th className="num">Applied to charges</th></tr></thead>
              <tbody>{d.payments.map((p) => <tr key={p.lineId}><td data-label="Date">{fmtDate(p.date)}</td><td data-label="From">{p.from} {p.personal && <span className="nop-badge bad">Personal account</span>}</td><td data-label="Amount" className="num">{m(p.amount)}</td><td data-label="Applied" className="num">{m(p.applied)}</td></tr>)}</tbody>
            </table></div>
          )}
          <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>Payments come from the bank lines coded to {collecting ? "rental income" : "rent paid"} for this property, and are applied to the oldest open charges first.</p>
        </div>
      </section>
    </>
  );
}
