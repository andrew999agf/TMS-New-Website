"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveAccountAction, saveBankAccountAction, saveCompanyAction, saveContactAction, saveMembersAction } from "@/app/admin/(panel)/nop/settings/actions";
import type { Account, BankAccount, Company, Contact, Member } from "@/lib/nop/company";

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
const toCents = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[$,\s]/g, "")) * 100));

export function CompanyForm({ c }: { c: Company }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState<Record<keyof Company, string>>(Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x ?? ""])) as Record<keyof Company, string>);
  const f = (k: keyof Company, label: string, w = "14rem", extra: Record<string, string> = {}) => (
    <label className="nop-field" style={{ flex: `1 1 ${w}` }}>{label}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} data-testid={`nop-co-${k}`} {...extra} /></label>
  );
  return (
    <div data-testid="nop-company-form">
      <div className="nop-row" style={{ gap: "0.5rem" }}>{f("legalName", "Legal name", "18rem")}{f("shortName", "Short name", "6rem")}{f("state", "State formed in", "6rem")}{f("formationFiled", "Certificate of formation filed", "10rem")}</div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem" }}>{f("mailingAddress", "Mailing address", "18rem")}{f("registeredOffice", "Registered office", "18rem")}{f("registeredAgent", "Registered agent", "14rem")}</div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem" }}>{f("phoneFortWorth", "Phone (Fort Worth)", "10rem")}{f("phoneBosque", "Phone (Bosque)", "10rem")}{f("fax", "Fax", "10rem")}</div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem" }}>{f("accountant", "Accountant", "16rem")}{f("accountantEmail", "Accountant's email", "14rem")}{f("accountantPhone", "Accountant's phone", "10rem")}</div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem", alignItems: "flex-end" }}>
        {f("annualMeeting", "Annual meeting", "8rem")}{f("fiscalYearEnd", "Fiscal year end (MM-DD)", "8rem")}
        <label className="nop-field">Accounting method<select value={v.accountingMethod} onChange={(e) => setV({ ...v, accountingMethod: e.target.value })}><option value="cash">Cash</option><option value="accrual">Accrual</option></select></label>
        {f("txTaxpayerLast4", "Texas taxpayer no., last 4", "8rem", { inputMode: "numeric", maxLength: "4" })}
      </div>
      <p className="nop-muted" style={{ fontSize: "0.82rem" }}>The Texas taxpayer number includes the EIN, so only its last four digits are kept.</p>
      <button type="button" className="nop-btn" disabled={busy} data-testid="nop-co-save" onClick={() => run(() => saveCompanyAction({ ...(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() || null])) as unknown as Company), legalName: v.legalName, accountingMethod: v.accountingMethod }))}>Save company details</button>
      <Note msg={msg} id="nop-co-msg" />
    </div>
  );
}

export function MembersForm({ list }: { list: Member[] }) {
  const { msg, busy, run } = useAct();
  const [rows, setRows] = useState(list.map((m) => ({ id: m.id, name: m.name, percent: String(m.percent), roles: m.roles.join(", "), capital: m.capital == null ? "" : (m.capital / 100).toFixed(2) })));
  const total = rows.reduce((t, r) => t + (Number(r.percent) || 0), 0);
  const set = (i: number, k: string, val: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)));
  return (
    <div data-testid="nop-members-form">
      <div style={{ overflowX: "auto" }}>
        <table className="nop-table">
          <thead><tr><th>Name</th><th>Share %</th><th>Roles</th><th>Capital put in</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td data-label="Name"><input value={r.name} onChange={(e) => set(i, "name", e.target.value)} style={{ width: "100%", minWidth: "12rem" }} data-testid={`nop-mem-name-${i}`} /></td>
              <td data-label="Share %"><input value={r.percent} onChange={(e) => set(i, "percent", e.target.value)} inputMode="decimal" style={{ width: "5rem" }} data-testid={`nop-mem-pct-${i}`} /></td>
              <td data-label="Roles"><input value={r.roles} onChange={(e) => set(i, "roles", e.target.value)} style={{ minWidth: "12rem" }} /></td>
              <td data-label="Capital put in"><input value={r.capital} onChange={(e) => set(i, "capital", e.target.value)} inputMode="decimal" style={{ width: "7rem" }} /></td>
              <td data-label=""><button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className={total === 100 ? "nop-muted" : "nop-alert"} style={{ fontSize: "0.85rem" }}>Shares add up to {total}%.</p>
      <div className="nop-row" style={{ gap: "0.5rem" }}>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setRows([...rows, { id: null, name: "", percent: "", roles: "", capital: "" }])}>Add a member</button>
        <button type="button" className="nop-btn" disabled={busy} data-testid="nop-mem-save" onClick={() => run(() => saveMembersAction(rows.map((r) => ({ id: r.id, name: r.name, percent: Number(r.percent), roles: r.roles.split(",").map((x) => x.trim()).filter(Boolean), capital: toCents(r.capital) }))))}>Save members</button>
      </div>
      <Note msg={msg} id="nop-mem-msg" />
    </div>
  );
}

const W9 = ["unknown", "requested", "on file", "not needed"];
export function ContactForm({ c, onDone }: { c: Contact | null; onDone?: () => void }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState({ name: c?.name ?? "", role: c?.role ?? "", email: c?.email ?? "", phone: c?.phone ?? "", address: c?.address ?? "", w9: c?.w9 ?? "unknown", last4: c?.taxIdLast4 ?? "", eligible: c?.eligible == null ? "" : c.eligible ? "yes" : "no", notes: c?.notes ?? "" });
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value }) });
  return (
    <div className="nop-pkg" data-testid="nop-contact-form">
      <div className="nop-row" style={{ gap: "0.5rem" }}>
        <label className="nop-field" style={{ flex: "2 1 14rem" }}>Name<input {...f("name")} data-testid="nop-ct-name" /></label>
        <label className="nop-field" style={{ flex: "1 1 12rem" }}>Role<input {...f("role")} data-testid="nop-ct-role" /></label>
        <label className="nop-field" style={{ flex: "1 1 12rem" }}>Email<input {...f("email")} type="email" data-testid="nop-ct-email" /></label>
        <label className="nop-field" style={{ flex: "1 1 9rem" }}>Phone<input {...f("phone")} /></label>
      </div>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field" style={{ flex: "2 1 16rem" }}>Address<input {...f("address")} /></label>
        <label className="nop-field">W-9<select {...f("w9")} data-testid="nop-ct-w9">{W9.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="nop-field">Tax ID, last 4<input {...f("last4")} inputMode="numeric" maxLength={4} style={{ width: "5rem" }} data-testid="nop-ct-last4" /></label>
        <label className="nop-field">Gets a 1099?<select {...f("eligible")}><option value="">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
      </div>
      <label className="nop-field" style={{ display: "block", marginTop: "0.5rem" }}>Notes<input {...f("notes")} style={{ width: "100%" }} data-testid="nop-ct-notes" /></label>
      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "0.6rem" }}>
        <button type="button" className="nop-btn" disabled={busy} data-testid="nop-ct-save" onClick={async () => {
          const ok = await run(() => saveContactAction({ id: c?.id ?? null, name: v.name, role: v.role || null, email: v.email || null, phone: v.phone || null, address: v.address || null, w9: v.w9, taxIdLast4: v.last4 || null, eligible: v.eligible === "" ? null : v.eligible === "yes", notes: v.notes || null }));
          if (ok && onDone) setTimeout(onDone, 500);
        }}>{c ? "Save" : "Add contact"}</button>
        {onDone && <button type="button" className="nop-btn nop-btn-quiet" onClick={onDone}>Cancel</button>}
      </div>
      <Note msg={msg} id="nop-ct-msg" />
    </div>
  );
}
export function ContactRow({ c }: { c: Contact }) {
  const [edit, setEdit] = useState(false);
  return (
    <>
      <tr data-testid={`nop-ct-row-${c.id}`}>
        <td data-label="Name"><strong>{c.name}</strong>{c.role && <div className="nop-muted" style={{ fontSize: "0.8rem" }}>{c.role}</div>}</td>
        <td data-label="Email and phone" style={{ fontSize: "0.85rem" }}>{[c.email, c.phone].filter(Boolean).join(" · ") || "—"}</td>
        <td data-label="W-9"><span className={`nop-badge ${c.w9 === "on file" ? "ok" : ""}`}>{c.w9}</span>{c.taxIdLast4 && <span className="nop-muted"> ···{c.taxIdLast4}</span>}</td>
        <td data-label=""><button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setEdit(!edit)} data-testid={`nop-ct-edit-${c.id}`}>Edit</button></td>
      </tr>
      {edit && <tr><td colSpan={4}><ContactForm c={c} onDone={() => setEdit(false)} /></td></tr>}
    </>
  );
}
export function AddContact() {
  const [open, setOpen] = useState(false);
  return open ? <ContactForm c={null} onDone={() => setOpen(false)} /> : <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-ct-add">Add a contact</button>;
}

export function BankAccountForm({ b, assets, onDone }: { b: BankAccount | null; assets: { number: string; name: string }[]; onDone?: () => void }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState({ name: b?.name ?? "", last4: b?.last4 ?? "", account: b?.account ?? "1000", active: b?.active ?? true });
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.5rem" }} data-testid="nop-bank-form">
      <label className="nop-field" style={{ flex: "1 1 14rem" }}>Name<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="nop-bank-name" /></label>
      <label className="nop-field">Last 4 digits<input value={v.last4} onChange={(e) => setV({ ...v, last4: e.target.value })} inputMode="numeric" maxLength={4} style={{ width: "5rem" }} data-testid="nop-bank-last4" /></label>
      <label className="nop-field">Books account<select value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })}>{assets.map((a) => <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}</select></label>
      <label className="nop-check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> In use</label>
      <button type="button" className="nop-btn" disabled={busy} data-testid="nop-bank-save" onClick={async () => { const ok = await run(() => saveBankAccountAction({ id: b?.id ?? null, ...v })); if (ok && onDone) setTimeout(onDone, 500); }}>{b ? "Save" : "Add"}</button>
      {onDone && <button type="button" className="nop-btn nop-btn-quiet" onClick={onDone}>Cancel</button>}
      <Note msg={msg} id="nop-bank-msg" />
    </div>
  );
}
export function BankRow({ b, assets }: { b: BankAccount; assets: { number: string; name: string }[] }) {
  const [edit, setEdit] = useState(false);
  return (
    <li style={{ padding: "0.35rem 0" }}>
      <strong>{b.name}</strong> <span className="nop-muted">ending {b.last4} · account {b.account}{b.active ? "" : " · not in use"}</span>{" "}
      <button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setEdit(!edit)} data-testid={`nop-bank-edit-${b.last4}`}>Edit</button>
      {edit && <BankAccountForm b={b} assets={assets} onDone={() => setEdit(false)} />}
    </li>
  );
}
export function AddBank({ assets }: { assets: { number: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  return open ? <BankAccountForm b={null} assets={assets} onDone={() => setOpen(false)} /> : <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-bank-add">Add a bank account</button>;
}

const TYPES = ["Asset", "Liability", "Equity", "Income", "Expense"];
export function AccountForm({ a, onDone }: { a: Account | null; onDone?: () => void }) {
  const { msg, busy, run } = useAct();
  const [v, setV] = useState({ number: a?.number ?? "", name: a?.name ?? "", type: a?.type ?? "Expense", use: a?.use ?? "", active: a?.active ?? true });
  const locked = !!a && (a.lines > 0 || a.type === "Uncoded");
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end", marginTop: "0.4rem" }} data-testid="nop-acct-form">
      {!a && <label className="nop-field">Number<input value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} inputMode="numeric" maxLength={4} style={{ width: "5rem" }} data-testid="nop-acct-number" /></label>}
      <label className="nop-field" style={{ flex: "1 1 14rem" }}>Name<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="nop-acct-name" /></label>
      <label className="nop-field">Type<select value={v.type} disabled={locked} onChange={(e) => setV({ ...v, type: e.target.value })} data-testid="nop-acct-type">{(a?.type === "Uncoded" ? ["Uncoded"] : TYPES).map((t) => <option key={t}>{t}</option>)}</select></label>
      <label className="nop-field" style={{ flex: "1 1 14rem" }}>What it is for<input value={v.use} onChange={(e) => setV({ ...v, use: e.target.value })} /></label>
      {a && <label className="nop-check"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} data-testid="nop-acct-active" /> In use</label>}
      <button type="button" className="nop-btn" disabled={busy} data-testid="nop-acct-save" onClick={async () => { const ok = await run(() => saveAccountAction({ number: a?.number ?? v.number.trim(), name: v.name, type: v.type, use: v.use || null, active: v.active, isNew: !a })); if (ok && onDone) setTimeout(onDone, 500); }}>{a ? "Save" : "Add account"}</button>
      {onDone && <button type="button" className="nop-btn nop-btn-quiet" onClick={onDone}>Cancel</button>}
      <Note msg={msg} id="nop-acct-msg" />
    </div>
  );
}
export function AccountRow({ a }: { a: Account }) {
  const [edit, setEdit] = useState(false);
  return (
    <>
      <tr data-testid={`nop-acct-${a.number}`} style={a.active ? undefined : { opacity: 0.55 }}>
        <td data-label="No.">{a.number}</td><td data-label="Name">{a.name}{a.use && <div className="nop-muted" style={{ fontSize: "0.8rem" }}>{a.use}</div>}</td><td data-label="Type">{a.type}</td><td className="num" data-label="Entries">{a.lines || "—"}</td>
        <td data-label=""><button type="button" className="nop-btn nop-btn-quiet nop-btn-sm" onClick={() => setEdit(!edit)} data-testid={`nop-acct-edit-${a.number}`}>Edit</button></td>
      </tr>
      {edit && <tr><td colSpan={5}><AccountForm a={a} onDone={() => setEdit(false)} /></td></tr>}
    </>
  );
}
export function AddAccount() {
  const [open, setOpen] = useState(false);
  return open ? <AccountForm a={null} onDone={() => setOpen(false)} /> : <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid="nop-acct-add">Add an account</button>;
}
