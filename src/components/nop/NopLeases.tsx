"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Save, FileUp, Check, X } from "lucide-react";
import { activate, addSupport, approveLate, dismissLate, endThisLease, previewTemplate, saveTemplate, trueUpCharge, waive } from "@/app/admin/(panel)/nop/leases/actions";
import { uploadNopFile } from "./upload";
import type { TemplateForm as Form } from "@/lib/nop/lease-docs";

type Msg = { ok: boolean; text: string } | null;
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);

/** Fill a template: short form, preview, save a version (Word and PDF). */
export function TemplateForm({ form }: { form: Form }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(form.values);
  const [prop, setProp] = useState(form.propertyCode);
  const [related, setRelated] = useState(form.related);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [pdf, setPdf] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const missing = form.fields.filter((f) => !f.optional && !(values[f.key] ?? "").trim());
  const setProperty = (code: string) => {
    setProp(code);
    const p = form.properties.find((x) => x.code === code);
    if (p && "property.address" in values) setValues((v) => ({ ...v, "property.address": p.address }));
  };

  async function preview() {
    setBusy("Making the preview…"); setMsg(null);
    const r = await previewTemplate(form.key, values, prop);
    setBusy("");
    if (r.ok) setPdf(`data:application/pdf;base64,${r.pdf}`); else setMsg({ ok: false, text: r.error });
  }
  async function save() {
    setBusy("Saving…"); setMsg(null);
    const r = await saveTemplate({ key: form.key, values, propertyCode: prop, leaseCode: form.leaseCode, loanCode: form.loanCode, related });
    setBusy("");
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg({ ok: true, text: r.message });
    setSaved(r.leaseCode ?? null);
    router.refresh();
  }

  return (
    <section className="nop-section" data-testid="nop-template-form">
      <h2>{form.name}</h2>
      <div className="nop-pad">
        <p className="nop-muted" style={{ marginTop: 0 }}>{form.note} {form.templateTitle ? <>Template: <strong>{form.templateTitle}</strong>.</> : null}</p>
        {!form.templateTitle && <p className="nop-alert" data-testid="nop-template-missing">Template {form.key.slice(4)} is not in Documents yet. Upload it there (category Templates), then come back.</p>}
        {form.limits.map((l) => <div key={l} className="nop-flag">{l}</div>)}
        <div className="nop-row" style={{ gap: "0.75rem", marginTop: "0.5rem" }}>
          <label className="nop-field" style={{ flex: "1 1 18rem" }}>Property
            <select value={prop} onChange={(e) => setProperty(e.target.value)} data-testid="nop-tpl-property"><option value="">Choose…</option>{form.properties.map((p) => <option key={p.code} value={p.code}>{p.address}</option>)}</select>
          </label>
          {form.makes === "lease" && <label className="nop-row" style={{ alignItems: "center", gap: "0.4rem" }}><input type="checkbox" checked={related} onChange={(e) => setRelated(e.target.checked)} data-testid="nop-tpl-related" /> Related party (an owner or an owner&apos;s company)</label>}
        </div>
        <div className="nop-tpl-grid" style={{ marginTop: "0.75rem" }}>
          {form.fields.map((f) => (
            <label key={f.key} className="nop-field" style={f.kind === "long" ? { gridColumn: "1 / -1" } : undefined}>
              <span>{f.label}{f.optional ? <span className="nop-muted"> (optional)</span> : null}</span>
              {f.kind === "long"
                ? <textarea rows={3} value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} data-field={f.key} />
                : <input type={f.kind === "date" ? "date" : "text"} inputMode={f.kind === "money" || f.kind === "number" || f.kind === "percent" ? "decimal" : undefined} value={values[f.key] ?? ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} data-field={f.key} />}
              {f.help && <span className="nop-muted nop-mini">{f.help}</span>}
            </label>
          ))}
        </div>
        {missing.length > 0 && <p className="nop-muted nop-mini" data-testid="nop-tpl-missing">Still blank: {missing.map((m) => m.label).join(", ")}.</p>}
        <p className="nop-row" style={{ gap: "0.5rem", marginBottom: 0 }}>
          <button type="button" className="nop-btn nop-btn-quiet" disabled={!!busy || !form.templateTitle} onClick={preview} data-testid="nop-tpl-preview"><Eye size={15} aria-hidden="true" /> Preview</button>
          <button type="button" className="nop-btn" disabled={!!busy || !form.templateTitle || missing.length > 0 || (form.makes === "lease" && !prop)} onClick={save} data-testid="nop-tpl-save"><Save size={15} aria-hidden="true" /> {busy || "Save this version"}</button>
        </p>
        <Note msg={msg} id="nop-tpl-msg" />
        {saved && <p><a href={`/admin/nop/leases/${saved}`} data-testid="nop-tpl-open-lease">Open the lease</a> to download the Word and PDF files, add the signed copy, or make the company consent.</p>}
        {pdf && <iframe title="Preview" src={pdf} style={{ width: "100%", height: "80vh", border: "1px solid var(--nop-line)", marginTop: "0.75rem" }} data-testid="nop-tpl-pdf" />}
      </div>
    </section>
  );
}

/** Upload the signed copy and confirm; only then is the lease active. */
export function ActivateLease({ code, propertyCode }: { code: string; propertyCode: string }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  async function go() {
    if (!file) return;
    setBusy(true); setMsg(null);
    const up = await uploadNopFile(file, { title: `Signed lease ${code}`, category: "Leases", propertyCode, notes: "Signed copy" });
    const id = "id" in up ? up.id : "duplicate" in up ? up.duplicate.id : null;
    if (!id) { setBusy(false); setMsg({ ok: false, text: "error" in up ? up.error : "The upload failed." }); return; }
    const r = await activate(code, id, ok);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  }
  return (
    <div className="nop-panel" data-testid="nop-activate">
      <strong>Make this lease active</strong>
      <p className="nop-muted nop-mini" style={{ margin: "0.25rem 0 0.5rem" }}>Upload the copy everyone signed. The lease turns active only after you confirm it.</p>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "center" }}>
        <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}><FileUp size={15} aria-hidden="true" /> {file ? file.name : "Choose the signed copy"}<input type="file" className="sr-only" accept=".pdf,image/*,.docx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="nop-signed-file" /></label>
        <label className="nop-row" style={{ alignItems: "center", gap: "0.4rem" }}><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} data-testid="nop-signed-confirm" /> I confirm this is the signed lease</label>
        <button type="button" className="nop-btn" disabled={!file || !ok || busy} onClick={go} data-testid="nop-activate-btn">{busy ? "Saving…" : "Make active"}</button>
      </div>
      <Note msg={msg} id="nop-activate-msg" />
    </div>
  );
}

export function MarketSupport({ code }: { code: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
      <label className="nop-field" style={{ flex: "1 1 20rem" }}>Add support<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: three similar homes listed at $3,300 to $3,600 (Zillow, Jan 2027)" data-testid="nop-support-note" /></label>
      <button type="button" className="nop-btn nop-btn-quiet" onClick={async () => { const r = await addSupport(code, note, null); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { setNote(""); router.refresh(); } }} data-testid="nop-support-add">Add</button>
      <Note msg={msg} />
    </div>
  );
}

export function LateFee({ code, chargeId, label }: { code: string; chargeId: number; label: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const act = async (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) => { const r = await fn(); setMsg(r.ok ? null : { ok: false, text: r.error }); if (r.ok) router.refresh(); };
  return (
    <span className="nop-row" style={{ gap: "0.4rem" }}>
      <button type="button" className="nop-btn nop-btn-quiet" onClick={() => act(() => approveLate(code, chargeId))} aria-label={`Approve ${label}`} data-testid={`nop-late-approve-${chargeId}`}><Check size={14} aria-hidden="true" /> Approve</button>
      <button type="button" className="nop-btn nop-btn-quiet" onClick={() => act(() => dismissLate(code, chargeId))} aria-label={`Dismiss ${label}`} data-testid={`nop-late-dismiss-${chargeId}`}><X size={14} aria-hidden="true" /> Dismiss</button>
      <Note msg={msg} />
    </span>
  );
}

export function WaiveCharge({ chargeId }: { chargeId: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid={`nop-waive-${chargeId}`}>Waive</button>;
  return (
    <span className="nop-row" style={{ gap: "0.4rem" }}>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" aria-label="Why it is waived" style={{ width: "10rem" }} data-testid={`nop-waive-reason-${chargeId}`} />
      <button type="button" className="nop-btn nop-btn-quiet" onClick={async () => { const r = await waive(chargeId, reason); setMsg(r.ok ? null : { ok: false, text: r.error }); if (r.ok) router.refresh(); }} data-testid={`nop-waive-ok-${chargeId}`}>Waive</button>
      <Note msg={msg} />
    </span>
  );
}

export function TrueUpButton({ code, year, difference }: { code: string; year: number; difference: number }) {
  const router = useRouter();
  const [due, setDue] = useState(`${year + 1}-04-30`);
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
      <label className="nop-field">Due<input type="date" value={due} onChange={(e) => setDue(e.target.value)} data-testid="nop-trueup-due" /></label>
      <button type="button" className="nop-btn" onClick={async () => { const r = await trueUpCharge(code, year, due); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }} data-testid="nop-trueup-record">
        {difference > 0 ? "Bill the tenant the shortfall" : "Credit the tenant the overpayment"}
      </button>
      <Note msg={msg} id="nop-trueup-msg" />
    </div>
  );
}

export function EndLease({ code }: { code: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)}>End this lease</button>;
  return (
    <span className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
      <label className="nop-field">Last day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <button type="button" className="nop-btn" onClick={async () => { const r = await endThisLease(code, date); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>End it</button>
      <Note msg={msg} />
    </span>
  );
}
