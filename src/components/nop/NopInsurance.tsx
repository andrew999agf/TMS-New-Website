"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { savePolicyAction } from "@/app/admin/(panel)/nop/insurance/actions";
import type { PolicyInput } from "@/lib/nop/insurance";

export function PolicyForm({ properties, initial, label }: { properties: { code: string; address: string }[]; initial: Partial<PolicyInput>; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<PolicyInput>({ id: null, propertyCode: "", insurer: "", agent: "", policy: "", startsOn: "", endsOn: "", premium: "", limits: "", deductible: "", liability: "", lenderNamed: "unknown", lender: "", notes: "", ...initial });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const tid = initial.id ? `nop-policy-edit-${initial.id}` : `nop-policy-add-${initial.propertyCode ?? "any"}`;
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid={tid}>{label}</button>;
  const field = (k: keyof PolicyInput, text: string, type = "text") => (
    <label className="nop-field">{text}<input type={type} value={String(f[k] ?? "")} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`nop-policy-${k}`} /></label>
  );
  return (
    <div className="nop-panel" data-testid="nop-policy-form">
      <div className="nop-tpl-grid">
        <label className="nop-field">Property<select value={f.propertyCode} onChange={(e) => setF({ ...f, propertyCode: e.target.value })} data-testid="nop-policy-property"><option value="">Choose…</option>{properties.map((p) => <option key={p.code} value={p.code}>{p.address}</option>)}</select></label>
        {field("insurer", "Insurer")}{field("agent", "Agent")}{field("policy", "Policy number")}
        {field("startsOn", "Starts", "date")}{field("endsOn", "Ends", "date")}{field("premium", "Yearly premium")}
        {field("limits", "Building limit")}{field("deductible", "Deductible")}{field("liability", "Liability limit")}
        <label className="nop-field">Lender named on the policy<select value={f.lenderNamed} onChange={(e) => setF({ ...f, lenderNamed: e.target.value as PolicyInput["lenderNamed"] })}><option value="unknown">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
        {field("lender", "Lender named")}
        <label className="nop-field" style={{ gridColumn: "1 / -1" }}>Notes<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      </div>
      <p className="nop-row" style={{ gap: "0.5rem", marginBottom: 0 }}>
        <button type="button" className="nop-btn" onClick={async () => { const r = await savePolicyAction(f); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { setOpen(false); router.refresh(); } }} data-testid="nop-policy-save">Save the policy</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      </p>
      {msg && <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} data-testid="nop-policy-msg">{msg.text}</p>}
    </div>
  );
}
