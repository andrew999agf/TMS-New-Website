import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { loanDetail } from "@/lib/nop/loans";
import { todayCentral } from "@/lib/nop/properties";
import { ChangeHolder, ConfirmTerms, RecordPayment } from "@/components/nop/NopLoans";

export const dynamic = "force-dynamic";
const m = (c: number) => fmtMoney(c / 100);

export default async function Page({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) notFound();
  const code = decodeURIComponent((await params).code);
  const d = await loanDetail(code);
  if (!d) notFound();
  const l = d.loan;
  const paying = l.direction === "nop_paying";
  const showAll = (await searchParams).all === "1";
  const today = todayCentral();
  const lastPaid = Math.max(0, ...d.payments.flatMap((p) => p.rows));
  const notInBooks = d.schedule.filter((s) => s.status === "Not in the books");
  const inOpening = d.schedule.filter((s) => s.status === "In the opening balance");
  const near = d.schedule.filter((s) => showAll || (s.no >= lastPaid - 6 && s.no <= lastPaid + 12) || s.no === d.schedule.length || s.status === "Not in the books" || s.status === "In the opening balance");
  const consents = (l.details.consents as { at: string; docx: number; pdf: number }[] | undefined) ?? [];
  const lastYear = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 3 ? 1 : 0);

  return (
    <>
      <p style={{ margin: "0 0 0.5rem" }}><Link href={`/admin/nop/loans?v=${paying ? "paying" : "collecting"}`} className="nop-mini nop-back"><ArrowLeft size={13} aria-hidden="true" /> All loans</Link></p>
      <h1 className="nop-title">{paying ? "Loan from" : "Loan to"} {l.holder ?? l.party}</h1>
      <p className="nop-sub">{l.address ? `${l.address}. ` : ""}Note of {fmtDate(l.noteDate)}. {l.relatedParty && <span className="nop-badge warn">Related party</span>}</p>

      {!l.confirmed && (
        <div className="nop-flag" data-testid="nop-terms-warning">
          <AlertTriangle size={15} aria-hidden="true" style={{ verticalAlign: "-2px", color: "var(--nop-darkgold)" }} /> <strong>Terms not confirmed.</strong> {l.rateStatus ? `The rate is ${l.rateStatus}.` : ""} Until the lender confirms them in writing, the schedule and the interest split are estimates.
          <ConfirmTerms code={l.code} />
        </div>
      )}
      {inOpening.length > 0 && <div className="nop-flag" data-testid="nop-loan-opening">The books open this loan at its balance after the {fmtDate(inOpening[inOpening.length - 1].due)} payment, so the payments due {inOpening.map((s) => fmtDate(s.due)).join(", ")} are part of the opening balance, not recorded as payments. Their interest, <strong>{m(inOpening.reduce((t, s) => t + s.interest, 0))}</strong>, is not in the expenses. Ask the accountant whether to record it (don&apos;t record those payments again here: the principal is already counted).</div>}
      {notInBooks.length > 0 && <div className="nop-flag" data-testid="nop-loan-missing"><strong>{notInBooks.length} scheduled payment{notInBooks.length === 1 ? " is" : "s are"} not in the books</strong> ({notInBooks.map((s) => fmtDate(s.due)).join(", ")}). If an owner paid {notInBooks.length === 1 ? "it" : "them"} personally, record {notInBooks.length === 1 ? "it" : "each"} below as &ldquo;An owner paid it personally&rdquo;.</div>}
      {!l.account && <div className="nop-alert">This loan has no account in the books, so its payments can&apos;t be matched.</div>}

      <div className="nop-grid" style={{ marginTop: "1rem" }}>
        <div className="nop-stat"><div className="label">Balance</div><div className="value" data-testid="nop-loan-balance">{m(l.balance)}</div><div className="nop-muted nop-mini">of {m(l.principal)} borrowed</div></div>
        <div className="nop-stat"><div className="label">Payment</div><div className="value">{m(l.payment)}</div><div className="nop-muted nop-mini">{(l.rate * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}% a year{l.nextDue ? `, next due ${fmtDate(l.nextDue)}` : ""}</div></div>
        <div className="nop-stat"><div className="label">Maturity</div><div className="value" style={{ fontSize: "1.05rem" }}>{fmtDate(l.maturity)}</div><div className="nop-muted nop-mini">{m(l.payoffAtMaturity)} due then, on schedule</div></div>
      </div>

      {l.account && <RecordPayment code={l.code} paying={paying} unsplit={d.unsplit} />}

      <section className="nop-section" data-testid="nop-loan-holders">
        <h2>Who holds the note</h2>
        <div className="nop-pad nop-text">
          <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{d.holders.map((h, i) => <li key={i}>{h.name}{h.from ? `, from ${fmtDate(h.from)}` : ""}{h.to ? ` to ${fmtDate(h.to)}` : h === d.holders[d.holders.length - 1] ? " (now)" : ""}</li>)}</ul>
          <p className="nop-muted nop-mini">A change of holder doesn&apos;t change the schedule; payments go to whoever holds the note.</p>
          <ChangeHolder code={l.code} />
        </div>
      </section>

      <section className="nop-section" data-testid="nop-loan-years">
        <h2>Interest and principal by year</h2>
        <div className="nop-table"><table>
          <thead><tr><th>Year</th><th className="num">Interest paid</th><th className="num">Principal paid</th><th className="num">Scheduled interest</th><th className="num">Scheduled principal</th><th></th></tr></thead>
          <tbody>{d.byYear.filter((y) => y.year <= Number(today.slice(0, 4)) + 1).map((y) => (
            <tr key={y.year}><td data-label="Year">{y.year}</td><td data-label="Interest paid" className="num">{m(y.interest)}</td><td data-label="Principal paid" className="num">{m(y.principal)}</td><td data-label="Scheduled interest" className="num">{m(y.scheduledInterest)}</td><td data-label="Scheduled principal" className="num">{m(y.scheduledPrincipal)}</td>
              <td>{(y.interest || y.principal) ? <a href={`/api/nop/loan-letter?loan=${encodeURIComponent(l.code)}&year=${y.year}`} target="_blank" rel="noopener" data-testid={`nop-loan-letter-${y.year}`}>{paying ? "Interest summary" : "Year-end letter"}</a> : null}</td></tr>
          ))}</tbody>
        </table></div>
        <p className="nop-pad nop-muted nop-mini" style={{ margin: 0 }}>{paying ? `The interest summary for ${lastYear} is for your accountant.` : `Send the year-end letter for ${lastYear} to the borrower in January.`}</p>
      </section>

      <section className="nop-section" data-testid="nop-loan-schedule">
        <h2>Schedule and payments</h2>
        <div className="nop-pad nop-text">
          <p style={{ marginTop: 0 }} className="nop-mini">{showAll ? <Link href="?">Show the months around now</Link> : <Link href="?all=1" data-testid="nop-loan-all">Show all {d.schedule.length} payments</Link>}</p>
          <div className="nop-table"><table>
            <thead><tr><th>#</th><th>Due</th><th className="num">Scheduled</th><th className="num">Interest</th><th className="num">Principal</th><th className="num">Balance after</th><th style={{ paddingLeft: "1.25rem" }}>Paid</th><th>Status</th></tr></thead>
            <tbody>{near.map((s) => (
              <tr key={s.no} data-status={s.status}>
                <td>{s.no}</td><td data-label="Due">{fmtDate(s.due)}</td><td data-label="Scheduled" className="num">{m(s.payment)}</td><td data-label="Interest" className="num">{m(s.interest)}</td><td data-label="Principal" className="num">{m(s.principal)}</td><td data-label="Balance after" className="num">{m(s.balance)}</td>
                <td data-label="Paid" style={{ paddingLeft: "1.25rem" }}>{s.paid ? (s.paid.rows[0] === s.no ? `${fmtDate(s.paid.date)}, ${m(s.paid.total)}` : `${fmtDate(s.paid.date)} (with #${s.paid.rows[0]})`) : ""}</td>
                <td data-label="Status">{s.status === "Missed" || s.status === "Not in the books" ? <span className="nop-bad-text">{s.status}</span> : s.status}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {d.payments.some((p) => p.extra || p.row == null) && <p className="nop-mini">Extra payments: {d.payments.filter((p) => p.extra || p.row == null).map((p) => `${fmtDate(p.date)} ${m(p.total)}`).join("; ")}.</p>}
          <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>The original schedule never changes. Payments come from the books (the loan&apos;s account), in order.</p>
        </div>
      </section>

      <section className="nop-section">
        <h2>Documents</h2>
        <div className="nop-pad nop-text">
          {d.documents.length === 0 ? <p className="nop-muted" style={{ margin: 0 }}>None filed. Upload the note and deed of trust in Documents (category Loans) with this property.</p>
            : <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{d.documents.map((x) => <li key={x.id}><a href={fileLink(x.id, actor.id)} target="_blank" rel="noopener">{x.title}</a></li>)}</ul>}
          {l.relatedParty && <p style={{ marginBottom: 0 }}>{consents.length ? consents.map((c, i) => <span key={i}>Company consent of {fmtDate(c.at.slice(0, 10))}: <a href={fileLink(c.docx, actor.id)}>Word</a> · <a href={fileLink(c.pdf, actor.id)} target="_blank" rel="noopener">PDF</a>. </span>) : null}
            <Link className="nop-btn nop-btn-quiet" href={`/admin/nop/leases?v=new&t=NOP-06&loan=${l.code}`} data-testid="nop-loan-consent">{consents.length ? "Make the consent again" : "Make the company consent (template 06)"}</Link></p>}
        </div>
      </section>
    </>
  );
}
