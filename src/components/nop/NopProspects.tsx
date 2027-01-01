"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { linkFileAction, saveCalculatorAction, saveProspectAction, turnIntoPropertyAction } from "@/app/admin/(panel)/nop/prospects/actions";
import { uploadNopFile } from "./upload";

type Msg = { ok: boolean; text: string } | null;
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);
const toCents = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[$,\s]/g, "")) * 100));
const fromCents = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2).replace(/\.00$/, ""));
const usd = (c: number) => (c < 0 ? "−" : "") + "$" + Math.abs(Math.round(c / 100)).toLocaleString("en-US");

type Fig = { asking: number | null; appraisal: number | null; repairs: number | null; offer: number | null; rent: number | null; downPct: number; ratePct: number; years: number; taxRatePct: number; insuranceYear: number | null; repairsPct: number; vacancyPct: number };
type Status = { value: string; label: string };
export type ProspectRow = { id: number; group: string | null; address: string; status: string; cad: string | null; notes: string | null; figures: Fig };

/** Add or edit a prospect's basics. */
export function ProspectForm({ p, statuses, groups, onDone }: { p: ProspectRow | null; statuses: readonly Status[]; groups: string[]; onDone?: () => void }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ address: p?.address ?? "", group: p?.group ?? "", status: p?.status ?? "watching", cad: p?.cad ?? "", notes: p?.notes ?? "",
    asking: fromCents(p?.figures.asking), appraisal: fromCents(p?.figures.appraisal), repairs: fromCents(p?.figures.repairs), offer: fromCents(p?.figures.offer), rent: fromCents(p?.figures.rent) });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value }) });
  return (
    <div className="nop-pkg" data-testid="nop-prospect-form">
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field" style={{ flex: "2 1 16rem" }}>Address<input {...f("address")} data-testid="nop-pr-address" /></label>
        <label className="nop-field">Status<select {...f("status")} data-testid="nop-pr-status">{statuses.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
        <label className="nop-field" style={{ flex: "1 1 12rem" }}>Group<input {...f("group")} list="nop-pr-groups" placeholder="e.g. Markman, Meridian (2025)" data-testid="nop-pr-group" /></label>
        <datalist id="nop-pr-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        <label className="nop-field">Appraisal ID<input {...f("cad")} style={{ width: "7rem" }} /></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
        <label className="nop-field">Asking price<input {...f("asking")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-pr-asking" /></label>
        <label className="nop-field">Appraisal value<input {...f("appraisal")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-pr-appraisal" /></label>
        <label className="nop-field">Repair estimate<input {...f("repairs")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-pr-repairs" /></label>
        <label className="nop-field">Offer<input {...f("offer")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-pr-offer" /></label>
        <label className="nop-field">Expected rent (monthly)<input {...f("rent")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-pr-rent" /></label>
      </div>
      <label className="nop-field" style={{ display: "block", marginTop: "0.5rem" }}>Notes<textarea {...f("notes")} rows={3} style={{ width: "100%" }} data-testid="nop-pr-notes" /></label>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.6rem" }}>
        <button type="button" className="nop-btn" disabled={busy} data-testid="nop-pr-save" onClick={async () => {
          setBusy(true); setMsg(null);
          const r = await saveProspectAction({ id: p?.id ?? null, address: v.address, group: v.group || null, status: v.status, cad: v.cad || null, notes: v.notes || null,
            asking: toCents(v.asking), appraisal: toCents(v.appraisal), repairs: toCents(v.repairs), offer: toCents(v.offer), rent: toCents(v.rent) });
          setBusy(false);
          if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
          setMsg({ ok: true, text: r.message });
          if (!p && r.id) router.push(`/admin/nop/prospects/${r.id}`); else { router.refresh(); if (onDone) setTimeout(onDone, 900); }
        }}>{p ? "Save" : "Add prospect"}</button>
        {onDone && <button type="button" className="nop-btn nop-btn-quiet" onClick={onDone}>Cancel</button>}
      </div>
      <Note msg={msg} id="nop-pr-msg" />
    </div>
  );
}

export function AddProspect({ statuses, groups }: { statuses: readonly Status[]; groups: string[] }) {
  const [open, setOpen] = useState(false);
  return open ? <ProspectForm p={null} statuses={statuses} groups={groups} onDone={() => setOpen(false)} /> : <button type="button" className="nop-btn" onClick={() => setOpen(true)} data-testid="nop-pr-add">Add a prospect</button>;
}

export function EditProspect({ p, statuses, groups }: { p: ProspectRow; statuses: readonly Status[]; groups: string[] }) {
  const [open, setOpen] = useState(false);
  return open ? <ProspectForm p={p} statuses={statuses} groups={groups} onDone={() => setOpen(false)} /> : <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-pr-edit">Edit</button>;
}

/** Monthly cash flow after the loan, property tax, insurance and repairs. Recalculates as you type; Save keeps the inputs. Same math as the server. */
export function CashFlow({ id, figures }: { id: number; figures: Fig }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [v, setV] = useState({ price: fromCents(figures.offer ?? figures.asking), rent: fromCents(figures.rent), appraisal: fromCents(figures.appraisal), repairsUp: fromCents(figures.repairs),
    downPct: String(figures.downPct), ratePct: String(figures.ratePct), years: String(figures.years), taxRatePct: String(figures.taxRatePct), insuranceYear: fromCents(figures.insuranceYear), repairsPct: String(figures.repairsPct), vacancyPct: String(figures.vacancyPct) });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });
  const n = (s: string) => Number(s.replace(/[$,%\s]/g, "")) || 0;
  const c = useMemo(() => {
    const price = toCents(v.price) ?? 0, rent = toCents(v.rent) ?? 0;
    const loan = Math.round(price * (1 - n(v.downPct) / 100));
    const r = n(v.ratePct) / 100 / 12, months = Math.round(n(v.years) * 12);
    const payment = loan <= 0 || months <= 0 ? 0 : r === 0 ? Math.round(loan / months) : Math.round((loan * r) / (1 - Math.pow(1 + r, -months)));
    const basis = toCents(v.appraisal) ?? price;
    const tax = Math.round((basis * n(v.taxRatePct)) / 100 / 12);
    const insY = toCents(v.insuranceYear);
    const insurance = insY != null ? Math.round(insY / 12) : Math.round((price * 0.006) / 12);
    const repairs = Math.round((rent * n(v.repairsPct)) / 100), vacancy = Math.round((rent * n(v.vacancyPct)) / 100);
    const cash = rent - vacancy - payment - tax - insurance - repairs;
    const cashIn = Math.round(price * (n(v.downPct) / 100)) + (toCents(v.repairsUp) ?? 0);
    return { rent, vacancy, payment, tax, insurance, insEst: insY == null, repairs, cash, cashIn, loan, ret: cashIn > 0 ? (cash * 1200) / cashIn : null };
  }, [v]);
  return (
    <div data-testid="nop-calc">
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field">Price (offer or asking)<input {...f("price")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-calc-price" /></label>
        <label className="nop-field">Rent a month<input {...f("rent")} inputMode="decimal" style={{ width: "7rem" }} data-testid="nop-calc-rent" /></label>
        <label className="nop-field">Down payment %<input {...f("downPct")} inputMode="decimal" style={{ width: "5rem" }} data-testid="nop-calc-down" /></label>
        <label className="nop-field">Interest rate %<input {...f("ratePct")} inputMode="decimal" style={{ width: "5rem" }} data-testid="nop-calc-rate" /></label>
        <label className="nop-field">Years<input {...f("years")} inputMode="numeric" style={{ width: "4rem" }} data-testid="nop-calc-years" /></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
        <label className="nop-field">Tax value<input {...f("appraisal")} inputMode="decimal" style={{ width: "8rem" }} /></label>
        <label className="nop-field">Tax rate %<input {...f("taxRatePct")} inputMode="decimal" style={{ width: "5rem" }} data-testid="nop-calc-taxrate" /></label>
        <label className="nop-field">Insurance a year<input {...f("insuranceYear")} inputMode="decimal" placeholder="estimate" style={{ width: "7rem" }} data-testid="nop-calc-ins" /></label>
        <label className="nop-field">Repairs % of rent<input {...f("repairsPct")} inputMode="decimal" style={{ width: "5rem" }} /></label>
        <label className="nop-field">Vacancy %<input {...f("vacancyPct")} inputMode="decimal" style={{ width: "5rem" }} /></label>
        <label className="nop-field">Repairs up front<input {...f("repairsUp")} inputMode="decimal" style={{ width: "7rem" }} /></label>
      </div>
      <table className="nop-table nop-keep" style={{ marginTop: "0.75rem", maxWidth: "30rem", width: "100%" }} data-testid="nop-calc-table">
        <tbody>
          <tr><td>Rent</td><td className="num">{usd(c.rent)}</td></tr>
          <tr><td>Less vacancy</td><td className="num">{usd(-c.vacancy)}</td></tr>
          <tr><td>Loan payment <span className="nop-muted">({usd(c.loan)} borrowed)</span></td><td className="num">{usd(-c.payment)}</td></tr>
          <tr><td>Property tax</td><td className="num">{usd(-c.tax)}</td></tr>
          <tr><td>Insurance{c.insEst && <span className="nop-muted"> (estimate: 0.6% of price a year)</span>}</td><td className="num">{usd(-c.insurance)}</td></tr>
          <tr><td>Repairs</td><td className="num">{usd(-c.repairs)}</td></tr>
          <tr><td><strong>Cash flow a month</strong></td><td className="num" data-testid="nop-calc-cash"><strong className={c.cash < 0 ? "nop-bad-text" : ""}>{usd(c.cash)}</strong></td></tr>
          <tr><td>Cash in (down payment and repairs)</td><td className="num">{usd(c.cashIn)}</td></tr>
          <tr><td>Yearly cash return</td><td className="num" data-testid="nop-calc-return">{c.ret == null ? "—" : `${c.ret.toFixed(1)}%`}</td></tr>
        </tbody>
      </table>
      <p className="nop-muted" style={{ fontSize: "0.82rem" }}>An estimate before income tax and depreciation. Check the county&apos;s actual tax rate and a real insurance quote.</p>
      <button type="button" className="nop-btn nop-btn-quiet" data-testid="nop-calc-save" onClick={async () => {
        setMsg(null);
        const r = await saveCalculatorAction(id, { downPct: n(v.downPct), ratePct: n(v.ratePct), years: n(v.years), taxRatePct: n(v.taxRatePct), insuranceYear: toCents(v.insuranceYear), repairsPct: n(v.repairsPct), vacancyPct: n(v.vacancyPct) });
        setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh();
      }}>Save these calculator numbers</button>
      <Note msg={msg} id="nop-calc-msg" />
    </div>
  );
}

export function ProspectUpload({ id }: { id: number }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <input ref={ref} type="file" multiple data-testid="nop-pr-file" onChange={async (e) => {
        const files = [...(e.target.files ?? [])]; if (!files.length) return;
        setBusy(true); setMsg(null);
        let n = 0; const errs: string[] = [];
        for (const file of files) {
          const r = await uploadNopFile(file, { title: file.name.replace(/\.[^.]+$/, ""), category: "Prospects", allowDuplicate: true });
          if ("id" in r && r.id) { const l = await linkFileAction(r.id, id); if (l.ok) n++; else errs.push(`${file.name}: ${l.error}`); } else errs.push(`${file.name}: ${"error" in r ? r.error : "already saved"}`);
        }
        setBusy(false); if (ref.current) ref.current.value = "";
        setMsg(errs.length ? { ok: false, text: `${n} saved. ${errs.join(" ")}` } : { ok: true, text: `${n} file${n === 1 ? "" : "s"} saved privately with this prospect.` });
        router.refresh();
      }} disabled={busy} />
      <Note msg={msg} id="nop-pr-upload-msg" />
    </div>
  );
}

export function KeepFile({ docId, prospectId }: { docId: number; prospectId: number }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  if (done) return <span className="nop-muted">Kept</span>;
  return <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={async () => { const r = await linkFileAction(docId, prospectId); if (r.ok) { setDone(true); router.refresh(); } }} data-testid={`nop-pr-keep-${docId}`}>Keep here</button>;
}

export function TurnIntoProperty({ id, suggested, county, types, fileCount }: { id: number; suggested: string; county: string; types: { value: string; label: string }[]; fileCount: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ code: suggested, county, type: "single_family", acquiredOn: "", price: "" });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value }) });
  if (!open) return <button type="button" className="nop-btn" onClick={() => setOpen(true)} data-testid="nop-pr-turn-open">Turn into property</button>;
  return (
    <div className="nop-pkg" data-testid="nop-pr-turn">
      <p style={{ marginTop: 0 }}>Use this after closing. It adds the property to Properties as owned, gives it its own cost account, and moves {fileCount} file{fileCount === 1 ? "" : "s"} to the property. The purchase itself goes in through Bookkeeping when the bank line arrives.</p>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field">Short code<input {...f("code")} style={{ width: "12rem" }} data-testid="nop-turn-code" /></label>
        <label className="nop-field">County<input {...f("county")} style={{ width: "9rem" }} data-testid="nop-turn-county" /></label>
        <label className="nop-field">Kind<select {...f("type")} data-testid="nop-turn-type">{types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
        <label className="nop-field">Closing date<input type="date" {...f("acquiredOn")} data-testid="nop-turn-date" /></label>
        <label className="nop-field">Purchase price<input {...f("price")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-turn-price" /></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.6rem" }}>
        <button type="button" className="nop-btn" disabled={busy} data-testid="nop-turn-save" onClick={async () => {
          setBusy(true); setMsg(null);
          const r = await turnIntoPropertyAction({ id, code: v.code, county: v.county, type: v.type, acquiredOn: v.acquiredOn, price: toCents(v.price) });
          setBusy(false);
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        }}>Add to Properties</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {msg?.ok && <p><Link href={`/admin/nop/properties/${v.code.trim().toUpperCase()}`}>Open the property</Link></p>}
      <Note msg={msg} id="nop-turn-msg" />
    </div>
  );
}
