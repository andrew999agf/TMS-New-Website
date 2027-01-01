"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { confirmLoanTerms, createLoan, newHolder, payLoan, previewSchedule, suggestInterest } from "@/app/admin/(panel)/nop/loans/actions";
import type { NewLoan, ScheduleRow } from "@/lib/nop/loans";

type Msg = { ok: boolean; text: string } | null;
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);
const cents = (s: string) => Math.round(Number(String(s).replace(/[$,\s]/g, "")) * 100);
const m = (c: number) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

/** Record a payment: split interest out of a bank payment, or record one an owner paid personally. */
export function RecordPayment({ code, paying, unsplit }: { code: string; paying: boolean; unsplit: { lineId: number; date: string; amount: number }[] }) {
  const router = useRouter();
  const [source, setSource] = useState<"bank" | "owner">(unsplit.length ? "bank" : "owner");
  const [entry, setEntry] = useState<number | null>(unsplit[0]?.lineId ?? null);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [interest, setInterest] = useState("");
  const [extra, setExtra] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const chosen = unsplit.find((u) => u.lineId === entry);

  async function suggest(d = source === "bank" && chosen ? chosen.date : date, x = extra) {
    const r = await suggestInterest(code, d, x);
    if (r.ok) setInterest((r.interest / 100).toFixed(2));
  }
  async function save() {
    setBusy(true); setMsg(null);
    const r = await payLoan(code, { date: source === "bank" && chosen ? chosen.date : date, amount: source === "bank" && chosen ? chosen.amount : cents(amount), interest: cents(interest || "0"), extra, source, entryId: entry, note });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) { setAmount(""); setInterest(""); setNote(""); router.refresh(); }
  }
  return (
    <div className="nop-panel" data-testid="nop-loan-pay">
      <h3>Record a payment</h3>
      <div className="nop-row" style={{ gap: "1rem", marginBottom: "0.5rem" }}>
        {unsplit.length > 0 && <label className="nop-row" style={{ gap: "0.35rem", alignItems: "center" }}><input type="radio" checked={source === "bank"} onChange={() => setSource("bank")} data-testid="nop-pay-bank" /> Split the interest out of a bank payment</label>}
        <label className="nop-row" style={{ gap: "0.35rem", alignItems: "center" }}><input type="radio" checked={source === "owner"} onChange={() => setSource("owner")} data-testid="nop-pay-owner" /> {paying ? "An owner paid it personally" : "An owner received it personally"}</label>
      </div>
      <div className="nop-row" style={{ gap: "0.6rem", alignItems: "flex-end" }}>
        {source === "bank" ? (
          <label className="nop-field">Bank payment
            <select value={entry ?? ""} onChange={(e) => setEntry(Number(e.target.value))} data-testid="nop-pay-entry">{unsplit.map((u) => <option key={u.lineId} value={u.lineId}>{u.date}: {m(u.amount)}</option>)}</select>
          </label>
        ) : (
          <>
            <label className="nop-field">Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="nop-pay-date" /></label>
            <label className="nop-field">Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: "8rem" }} data-testid="nop-pay-amount" /></label>
            <label className="nop-row" style={{ gap: "0.35rem", alignItems: "center" }}><input type="checkbox" checked={extra} onChange={(e) => { setExtra(e.target.checked); if (e.target.checked) setInterest("0.00"); }} /> Extra principal only</label>
          </>
        )}
        <label className="nop-field">Interest part<input inputMode="decimal" value={interest} onChange={(e) => setInterest(e.target.value)} style={{ width: "8rem" }} data-testid="nop-pay-interest" /></label>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => suggest()} data-testid="nop-pay-suggest">Work out the interest</button>
        {source === "owner" && <label className="nop-field" style={{ flex: "1 1 12rem" }}>Note<input value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        <button type="button" className="nop-btn" disabled={busy || (source === "owner" && !amount)} onClick={save} data-testid="nop-pay-save">{busy ? "Saving…" : "Record"}</button>
      </div>
      <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>Interest is the balance × the yearly rate ÷ 12 for each month since the last payment, to the cent. You can change it to match the lender&apos;s statement.</p>
      <Note msg={msg} id="nop-pay-msg" />
    </div>
  );
}

export function ChangeHolder({ code }: { code: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState(today());
  const [msg, setMsg] = useState<Msg>(null);
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-holder-open">The note changed hands</button>;
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
      <label className="nop-field">New holder<input value={name} onChange={(e) => setName(e.target.value)} data-testid="nop-holder-name" /></label>
      <label className="nop-field">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="nop-holder-from" /></label>
      <button type="button" className="nop-btn" onClick={async () => { const r = await newHolder(code, name, from); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }} data-testid="nop-holder-save">Save</button>
      <Note msg={msg} id="nop-holder-msg" />
    </div>
  );
}

export function ConfirmTerms({ code }: { code: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
      <label className="nop-field" style={{ flex: "1 1 18rem" }}>What confirms the terms<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: signed loan confirmation letter, Jan 2027" data-testid="nop-terms-note" /></label>
      <button type="button" className="nop-btn nop-btn-quiet" onClick={async () => { const r = await confirmLoanTerms(code, note); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }} data-testid="nop-terms-confirm">Mark confirmed</button>
      <Note msg={msg} />
    </div>
  );
}

/** Add a loan, with the schedule shown as you type. */
export function AddLoan({ properties, direction }: { properties: { code: string; address: string }[]; direction: "nop_paying" | "nop_collecting" }) {
  const router = useRouter();
  const [f, setF] = useState({ party: "", propertyCode: "", noteDate: today(), principal: "", rate: "", payment: "", months: "", firstPayment: "", maturity: "", related: false });
  const [rows, setRows] = useState<ScheduleRow[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const loan = (): NewLoan => ({ direction, party: f.party, propertyCode: f.propertyCode || null, noteDate: f.noteDate, principal: cents(f.principal), rate: Number(f.rate) / 100, payment: f.payment ? cents(f.payment) : 0, amortizationMonths: f.months ? Number(f.months) : null, firstPayment: f.firstPayment, maturity: f.maturity, relatedParty: f.related, rateStatus: "confirmed from the note" });
  const set = (k: keyof typeof f, v: string | boolean) => {
    const next = { ...f, [k]: v };
    setF(next);
    if (next.principal && next.rate !== "" && next.firstPayment && next.maturity && (next.payment || next.months)) {
      const l: NewLoan = { direction, party: next.party || "x x x", propertyCode: null, noteDate: next.noteDate || next.firstPayment, principal: cents(next.principal), rate: Number(next.rate) / 100, payment: next.payment ? cents(next.payment) : 0, amortizationMonths: next.months ? Number(next.months) : null, firstPayment: next.firstPayment, maturity: next.maturity, relatedParty: false, rateStatus: "" };
      previewSchedule(l).then((r) => { if (r.ok) { setRows(r.rows); setMsg(null); } else { setRows(null); setMsg({ ok: false, text: r.error }); } });
    }
  };
  return (
    <section className="nop-section" data-testid="nop-add-loan">
      <h2>Add a loan {direction === "nop_paying" ? "NOP pays" : "NOP made"}</h2>
      <div className="nop-pad">
        <div className="nop-tpl-grid">
          <label className="nop-field">{direction === "nop_paying" ? "Lender" : "Borrower"}<input value={f.party} onChange={(e) => set("party", e.target.value)} data-testid="nop-loan-party" /></label>
          <label className="nop-field">Property<select value={f.propertyCode} onChange={(e) => set("propertyCode", e.target.value)} data-testid="nop-loan-property"><option value="">None</option>{properties.map((p) => <option key={p.code} value={p.code}>{p.address}</option>)}</select></label>
          <label className="nop-field">Note date<input type="date" value={f.noteDate} onChange={(e) => set("noteDate", e.target.value)} data-testid="nop-loan-notedate" /></label>
          <label className="nop-field">Amount<input inputMode="decimal" value={f.principal} onChange={(e) => set("principal", e.target.value)} data-testid="nop-loan-principal" /></label>
          <label className="nop-field">Yearly rate (%)<input inputMode="decimal" value={f.rate} onChange={(e) => set("rate", e.target.value)} data-testid="nop-loan-rate" /></label>
          <label className="nop-field">Monthly payment<input inputMode="decimal" value={f.payment} onChange={(e) => set("payment", e.target.value)} placeholder="or months below" data-testid="nop-loan-payment" /></label>
          <label className="nop-field">Spread over (months)<input inputMode="numeric" value={f.months} onChange={(e) => set("months", e.target.value)} data-testid="nop-loan-months" /></label>
          <label className="nop-field">First payment<input type="date" value={f.firstPayment} onChange={(e) => set("firstPayment", e.target.value)} data-testid="nop-loan-first" /></label>
          <label className="nop-field">Maturity (balloon) date<input type="date" value={f.maturity} onChange={(e) => set("maturity", e.target.value)} data-testid="nop-loan-maturity" /></label>
          <label className="nop-row" style={{ gap: "0.4rem", alignItems: "center" }}><input type="checkbox" checked={f.related} onChange={(e) => set("related", e.target.checked)} /> Related party</label>
        </div>
        {rows && (
          <div data-testid="nop-loan-preview" style={{ marginTop: "0.75rem" }}>
            <p style={{ margin: "0 0 0.4rem" }}><strong>{rows.length} payments</strong> of {m(rows[0].payment)}; the last, on {rows[rows.length - 1].due}, is <strong>{m(rows[rows.length - 1].payment)}</strong>. Total interest {m(rows.reduce((t, r) => t + r.interest, 0))}.</p>
            <div className="nop-table" style={{ maxHeight: "18rem", overflow: "auto" }}><table>
              <thead><tr><th>#</th><th>Due</th><th className="num">Payment</th><th className="num">Interest</th><th className="num">Principal</th><th className="num">Balance</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.no}><td data-label="#">{r.no}</td><td data-label="Due">{r.due}</td><td className="num" data-label="Payment">{m(r.payment)}</td><td className="num" data-label="Interest">{m(r.interest)}</td><td className="num" data-label="Principal">{m(r.principal)}</td><td className="num" data-label="Balance">{m(r.balance)}</td></tr>)}</tbody>
            </table></div>
          </div>
        )}
        <p style={{ marginBottom: 0 }}><button type="button" className="nop-btn" disabled={!rows} onClick={async () => { const r = await createLoan(loan()); if (r.ok && r.code) router.push(`/admin/nop/loans/${r.code}`); else if (!r.ok) setMsg({ ok: false, text: r.error }); }} data-testid="nop-loan-create">Add the loan</button></p>
        <Note msg={msg} id="nop-loan-msg" />
      </div>
    </section>
  );
}
