"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { approveRuleSetAction, approveUpdateAction, extensionAction, previewUpdateAction, saveTaxYearAction, taskDoneAction, taskReopenAction, taskSkipAction, taskSnoozeAction } from "@/app/admin/(panel)/nop/taxes/actions";
import type { Parsed } from "@/lib/nop/rules";

type Msg = { ok: boolean; text: string } | null;
type Done = { ok: true; message: string } | { ok: false; error: string };
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const plusDays = (n: number) => { const d = new Date(`${today()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const toCents = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[$,\s]/g, "")) * 100));
const fromCents = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2));

function useAct() {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<Done>) => { setBusy(true); setMsg(null); const r = await f(); setBusy(false); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); return r.ok; };
  return { msg, busy, run };
}

/** Mark a task done (with optional proof), snooze it, or skip it this time. Nothing happens without a button press. */
export function TaskActions({ id, status, docs, highlightDone }: { id: number; status: "open" | "done" | "skipped"; docs: { id: number; title: string; category: string }[]; highlightDone?: boolean }) {
  const { msg, busy, run } = useAct();
  const [proof, setProof] = useState("");
  const [notes, setNotes] = useState("");
  const [until, setUntil] = useState(plusDays(7));
  const [reason, setReason] = useState("");
  const [more, setMore] = useState<"" | "snooze" | "skip">("");
  if (status !== "open") return (<div><button type="button" className="nop-btn nop-btn-quiet" disabled={busy} onClick={() => run(() => taskReopenAction(id))} data-testid="nop-task-reopen">Open it again</button><Note msg={msg} id="nop-task-msg" /></div>);
  return (
    <div data-testid="nop-task-actions">
      <div className={highlightDone ? "nop-note" : ""} style={{ padding: highlightDone ? undefined : 0 }}>
        {highlightDone && <p style={{ margin: "0 0 0.5rem" }}><strong>Mark this done?</strong> Nothing changes until you press the button.</p>}
        <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
          <label className="nop-field" style={{ flex: "1 1 16rem" }}>Proof (optional)
            <select value={proof} onChange={(e) => setProof(e.target.value)} data-testid="nop-task-proof"><option value="">None</option>{docs.map((d) => <option key={d.id} value={d.id}>{d.title} ({d.category})</option>)}</select>
          </label>
          <label className="nop-field" style={{ flex: "1 1 16rem" }}>Note (optional)<input value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="nop-task-notes" /></label>
          <button type="button" className="nop-btn" disabled={busy} onClick={() => run(() => taskDoneAction(id, proof ? Number(proof) : null, notes))} data-testid="nop-task-done">Mark done</button>
        </div>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.6rem" }}>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setMore(more === "snooze" ? "" : "snooze")} data-testid="nop-task-snooze-open">Snooze</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setMore(more === "skip" ? "" : "skip")} data-testid="nop-task-skip-open">Not needed this time</button>
      </div>
      {more === "snooze" && (
        <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
          <label className="nop-field">Remind me again on<input type="date" value={until} min={plusDays(1)} onChange={(e) => setUntil(e.target.value)} data-testid="nop-task-until" /></label>
          <button type="button" className="nop-btn" disabled={busy} onClick={() => run(() => taskSnoozeAction(id, until))} data-testid="nop-task-snooze">Snooze</button>
        </div>
      )}
      {more === "skip" && (
        <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
          <label className="nop-field" style={{ flex: "1 1 20rem" }}>Why it is not needed<input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="nop-task-reason" /></label>
          <button type="button" className="nop-btn" disabled={busy} onClick={() => run(() => taskSkipAction(id, reason))} data-testid="nop-task-skip">Skip this time</button>
        </div>
      )}
      <Note msg={msg} id="nop-task-msg" />
    </div>
  );
}

export function QuickDone({ id }: { id: number }) {
  const { msg, busy, run } = useAct();
  return <>{!msg?.ok && <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" disabled={busy} onClick={() => run(() => taskDoneAction(id, null, ""))} data-testid={`nop-tl-done-${id}`}>Done</button>}{msg && !msg.ok && <span className="nop-alert">{msg.text}</span>}</>;
}

export function ExtensionToggle({ year, which, value, label }: { year: number; which: "extension_filed" | "owner_extension_filed"; value: boolean; label: string }) {
  const { msg, busy, run } = useAct();
  return (
    <label className="nop-check" data-testid={`nop-ext-${which}`}>
      <input type="checkbox" defaultChecked={value} disabled={busy} onChange={(e) => run(() => extensionAction(year, which, e.target.checked))} /> {label}
      {msg && !msg.ok && <span className="nop-alert">{msg.text}</span>}
    </label>
  );
}

export const PROTESTS = ["Not protested", "Filed", "Hearing set", "Settled", "Decided", "Withdrawn"];
export function TaxYearEditor({ code, row }: { code: string; row: { year: number; notice: number | null; protest: string | null; final: number | null; billed: number | null; paidOn: string | null } | null }) {
  const { msg, busy, run } = useAct();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ year: String(row?.year ?? Number(today().slice(0, 4))), notice: fromCents(row?.notice ?? null), protest: row?.protest ?? "", final: fromCents(row?.final ?? null), billed: fromCents(row?.billed ?? null), paidOn: row?.paidOn ?? "" });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value }) });
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setOpen(true)} data-testid={`nop-ptax-edit-${code}-${row?.year ?? "new"}`}>{row ? "Edit" : "Add a year"}</button>;
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.4rem" }} data-testid="nop-ptax-form">
      {!row && <label className="nop-field">Tax year<input {...f("year")} inputMode="numeric" style={{ width: "6rem" }} /></label>}
      <label className="nop-field">Notice value<input {...f("notice")} inputMode="decimal" style={{ width: "9rem" }} data-testid="nop-ptax-notice" /></label>
      <label className="nop-field">Protest<select {...f("protest")} data-testid="nop-ptax-protest"><option value="">—</option>{PROTESTS.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label className="nop-field">Final value<input {...f("final")} inputMode="decimal" style={{ width: "9rem" }} data-testid="nop-ptax-final" /></label>
      <label className="nop-field">Tax bill<input {...f("billed")} inputMode="decimal" style={{ width: "8rem" }} data-testid="nop-ptax-billed" /></label>
      <label className="nop-field">Date paid<input type="date" {...f("paidOn")} data-testid="nop-ptax-paid" /></label>
      <button type="button" className="nop-btn" disabled={busy} data-testid="nop-ptax-save" onClick={async () => { if (await run(() => saveTaxYearAction({ code, year: Number(v.year), notice: toCents(v.notice), protest: v.protest || null, final: toCents(v.final), billed: toCents(v.billed), paidOn: v.paidOn || null }))) setOpen(false); }}>Save</button>
      <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      <Note msg={msg} />
    </div>
  );
}

export function ApproveSet({ id }: { id: number }) {
  const { msg, busy, run } = useAct();
  return <><button type="button" className="nop-btn" disabled={busy} onClick={() => { if (confirm("Approve these rules? They will be used for reminders and reports.")) run(() => approveRuleSetAction(id)); }} data-testid="nop-rules-approve">Approve these rules</button><Note msg={msg} id="nop-rules-msg" /></>;
}

export function CopyPrompt({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <button type="button" className="nop-btn" data-testid="nop-copy-prompt" onClick={async () => { await navigator.clipboard?.writeText(text).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 2500); }}>{copied ? "Copied" : "Copy prompt"}</button>
      <details className="nop-details" style={{ marginTop: "0.5rem" }}><summary>See the prompt</summary><textarea readOnly value={text} rows={10} style={{ width: "100%", fontSize: "0.8rem", fontFamily: "ui-monospace, monospace" }} data-testid="nop-prompt-text" /></details>
    </div>
  );
}

const show = (v: unknown) => (v === undefined || v === null ? "—" : typeof v === "string" ? v : JSON.stringify(v));
/** Paste Claude's answer, see old and new side by side, then approve. Nothing changes before Approve. */
export function UpdateImport() {
  const { msg, busy, run } = useAct();
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const KIND = { same: "Same", changed: "Changed", new: "New", kept: "Not in the answer (kept)" } as const;
  return (
    <div data-testid="nop-update">
      <label className="nop-field" style={{ display: "block" }}>Claude&apos;s answer
        <textarea value={text} onChange={(e) => { setText(e.target.value); setParsed(null); }} rows={8} style={{ width: "100%", fontFamily: "ui-monospace, monospace", fontSize: "0.82rem" }} data-testid="nop-update-text" />
      </label>
      <button type="button" className="nop-btn nop-btn-quiet" style={{ marginTop: "0.5rem" }} data-testid="nop-update-check" onClick={async () => { setErr(null); const r = await previewUpdateAction(text); if (r.ok) setParsed(r.parsed); else { setParsed(null); setErr(r.error); } }}>Check the answer</button>
      {err && <p className="nop-alert" role="status" data-testid="nop-update-error">{err}</p>}
      {parsed && (
        <div style={{ marginTop: "0.75rem" }} data-testid="nop-update-preview">
          <p style={{ margin: "0 0 0.4rem" }}><strong>Tax year {parsed.taxYear}.</strong> {parsed.diffs.filter((d) => d.kind === "changed").length} changed, {parsed.diffs.filter((d) => d.kind === "new").length} new, {parsed.diffs.filter((d) => d.unconfirmed).length} marked unconfirmed (kept at the old value by Claude), {parsed.reminderDiffs.filter((r) => r.fields.length).length} reminder changes.</p>
          {parsed.summary && <details className="nop-details"><summary>Claude&apos;s summary</summary><p style={{ whiteSpace: "pre-wrap", fontSize: "0.88rem" }}>{parsed.summary}</p></details>}
          {parsed.problems.length > 0 && <p className="nop-alert">Fix these before approving: {parsed.problems.join(" ")}</p>}
          <label className="nop-check"><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Show only what changed</label>
          <div style={{ overflowX: "auto" }}>
            <table className="nop-table" data-testid="nop-update-diff">
              <thead><tr><th>Rule</th><th>Now</th><th>Proposed</th><th>Source</th><th></th></tr></thead>
              <tbody>{parsed.diffs.filter((d) => !onlyChanges || d.kind !== "same").map((d) => (
                <tr key={d.key} className={d.kind === "changed" || d.kind === "new" ? "nop-diff-row" : ""}>
                  <td data-label="Rule">{d.key}</td><td data-label="Now">{show(d.old?.value)}</td><td data-label="Proposed"><strong>{d.next ? show(d.next.value) : "—"}</strong>{d.unconfirmed && <span className="nop-badge warn" style={{ marginLeft: "0.3rem" }}>Unconfirmed</span>}</td>
                  <td data-label="Source">{(d.next?.source ?? d.old?.source) ? <a href={String(d.next?.source ?? d.old?.source)} target="_blank" rel="noreferrer">Source</a> : "—"}{d.next?.checked && <span className="nop-muted"> checked {d.next.checked}</span>}</td>
                  <td data-label=""><span className={`nop-badge ${d.kind === "changed" || d.kind === "new" ? "warn" : ""}`}>{KIND[d.kind]}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {parsed.reminderDiffs.length > 0 && (
            <>
              <h3 style={{ fontSize: "0.95rem", margin: "1rem 0 0.3rem" }}>Reminder changes (future dates only)</h3>
              <ul style={{ margin: 0, paddingLeft: "1.2rem", fontSize: "0.88rem" }}>{parsed.reminderDiffs.map((r) => (
                <li key={r.code}><strong>{r.title || r.code}</strong>: {r.problem ? <span className="nop-alert">{r.problem}</span> : r.fields.length ? r.fields.map((f) => `${f.field}: ${show(f.old)} → ${show(f.next)}`).join("; ") : "no change"}</li>
              ))}</ul>
            </>
          )}
          <button type="button" className="nop-btn" style={{ marginTop: "0.75rem" }} disabled={busy || parsed.problems.length > 0} data-testid="nop-update-approve" onClick={async () => { if (await run(() => approveUpdateAction(text))) { setParsed(null); setText(""); } }}>Approve and save as a new version</button>
        </div>
      )}
      <Note msg={msg} id="nop-update-msg" />
    </div>
  );
}
