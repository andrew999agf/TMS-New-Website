"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { pauseReminderAction, runRemindersNowAction, saveReminderAction, setFilingTypeAction, setRecipientsAction, testReminderAction } from "@/app/admin/(panel)/nop/settings/actions";
import type { Template } from "@/lib/nop/tasks";

type Msg = { ok: boolean; text: string } | null;
type Done = { ok: true; message: string } | { ok: false; error: string };
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);
function useAct() {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<Done>) => { setBusy(true); setMsg(null); const r = await f(); setBusy(false); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); return r.ok; };
  return { msg, busy, run };
}

export function Recipients({ value }: { value: string }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState(value);
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
      <label className="nop-field" style={{ flex: "1 1 20rem" }}>Reminder emails go to<input value={v} onChange={(e) => setV(e.target.value)} data-testid="nop-rem-to" /></label>
      <button type="button" className="nop-btn nop-btn-quiet" disabled={busy} onClick={() => run(() => setRecipientsAction(v))} data-testid="nop-rem-to-save">Save</button>
      <Note msg={msg} />
    </div>
  );
}

export function EmailButtons() {
  const { msg, busy, run } = useAct();
  return (
    <div>
      <div className="nop-row" style={{ gap: "0.5rem" }}>
        <button type="button" className="nop-btn" disabled={busy} onClick={() => run(() => testReminderAction(null))} data-testid="nop-test-email">Send test email</button>
        <button type="button" className="nop-btn nop-btn-quiet" disabled={busy} onClick={() => run(() => runRemindersNowAction())} data-testid="nop-run-now">Send today&apos;s reminders now</button>
      </div>
      <Note msg={msg} id="nop-email-msg" />
    </div>
  );
}

const FILING = [
  { value: "unconfirmed", label: "Not confirmed yet" },
  { value: "form_1065", label: "Partnership return (Form 1065)" },
  { value: "schedule_e_joint", label: "On the owners' joint return (Schedule E)" },
  { value: "other", label: "Another way" },
];
export function FilingType({ value }: { value: string }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState(value);
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
      <label className="nop-field">How the LLC files its federal return<select value={v} onChange={(e) => setV(e.target.value)} data-testid="nop-filing">{FILING.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select></label>
      <button type="button" className="nop-btn nop-btn-quiet" disabled={busy || v === value} onClick={() => run(() => setFilingTypeAction(v))} data-testid="nop-filing-save">Save</button>
      <Note msg={msg} />
    </div>
  );
}

type Cond = { value: string; label: string };
const CATS = ["tax", "property tax", "bookkeeping", "leases", "loans", "insurance", "company"];
/** Add or edit a reminder. */
export function ReminderForm({ tpl, conditions, onClose }: { tpl: Template | null; conditions: Cond[]; onClose?: () => void }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState({ title: tpl?.title ?? "", category: tpl?.category ?? "tax", dueRule: tpl?.dueRule ?? "yearly 04-15", firstDue: tpl?.firstDue ?? "", appliesIf: tpl?.appliesIf ?? "always", lead: (tpl?.lead ?? [14, 7, 0]).join(", "), overdueEvery: String(tpl?.overdueEvery ?? 3), steps: (tpl?.steps ?? []).join("\n"), source: tpl?.source ?? "", note: tpl?.note ?? "" });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value }) });
  const conds = conditions.some((c) => c.value === v.appliesIf) ? conditions : [...conditions, { value: v.appliesIf, label: v.appliesIf }];
  return (
    <div className="nop-pkg" data-testid="nop-rem-form">
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field" style={{ flex: "2 1 18rem" }}>Title<input {...f("title")} data-testid="nop-rem-title" /></label>
        <label className="nop-field">Category<select {...f("category")}>{CATS.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }}>
        <label className="nop-field" style={{ flex: "1 1 14rem" }}>Due rule<input {...f("dueRule")} placeholder="yearly 04-15, next business day" data-testid="nop-rem-rule" /></label>
        <label className="nop-field">First due date<input type="date" {...f("firstDue")} data-testid="nop-rem-first" /></label>
        <label className="nop-field">Remind this many days before<input {...f("lead")} placeholder="14, 7, 0" style={{ width: "9rem" }} data-testid="nop-rem-lead" /></label>
        <label className="nop-field">If overdue, every<input {...f("overdueEvery")} inputMode="numeric" style={{ width: "4rem" }} /> days</label>
      </div>
      <label className="nop-field" style={{ display: "block", marginTop: "0.5rem" }}>When it applies<select {...f("appliesIf")}>{conds.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>
      <label className="nop-field" style={{ display: "block", marginTop: "0.5rem" }}>Steps, one per line<textarea {...f("steps")} rows={4} style={{ width: "100%" }} data-testid="nop-rem-steps" /></label>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem" }}>
        <label className="nop-field" style={{ flex: "1 1 18rem" }}>Official source (link)<input {...f("source")} placeholder="https://" /></label>
        <label className="nop-field" style={{ flex: "1 1 18rem" }}>Note<input {...f("note")} /></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.6rem" }}>
        <button type="button" className="nop-btn" disabled={busy} data-testid="nop-rem-save" onClick={async () => {
          const ok = await run(() => saveReminderAction({ code: tpl?.code ?? null, title: v.title, category: v.category, dueRule: v.dueRule, firstDue: v.firstDue, appliesIf: v.appliesIf,
            lead: v.lead.split(/[,\s]+/).filter(Boolean).map(Number), overdueEvery: Number(v.overdueEvery), steps: v.steps.split("\n"), source: v.source || null, note: v.note || null }));
          if (ok && onClose) setTimeout(onClose, 600);
        }}>{tpl ? "Save changes" : "Add reminder"}</button>
        {onClose && <button type="button" className="nop-btn nop-btn-quiet" onClick={onClose}>Cancel</button>}
      </div>
      <Note msg={msg} id="nop-rem-msg" />
    </div>
  );
}

export function ReminderRowActions({ tpl, conditions }: { tpl: Template; conditions: Cond[] }) {
  const { msg, busy, run } = useAct();
  const [edit, setEdit] = useState(false);
  return (
    <>
      <span className="nop-row" style={{ gap: "0.35rem", flexWrap: "nowrap" }}>
        <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setEdit(!edit)} data-testid={`nop-rem-edit-${tpl.code}`}>Edit</button>
        <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" disabled={busy} onClick={() => run(() => pauseReminderAction(tpl.code, !tpl.active))} data-testid={`nop-rem-pause-${tpl.code}`}>{tpl.active ? "Pause" : "Turn on"}</button>
        <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" disabled={busy} onClick={() => run(() => testReminderAction(tpl.code))} data-testid={`nop-rem-test-${tpl.code}`}>Test</button>
      </span>
      {msg && <Note msg={msg} id={`nop-rem-msg-${tpl.code}`} />}
      {edit && <ReminderForm tpl={tpl} conditions={conditions} onClose={() => setEdit(false)} />}
    </>
  );
}

export function AddReminder({ conditions }: { conditions: Cond[] }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-rem-add">Add a reminder</button>;
  return <ReminderForm tpl={null} conditions={conditions} onClose={() => setOpen(false)} />;
}
