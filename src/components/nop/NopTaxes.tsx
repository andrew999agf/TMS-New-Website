"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buildPackageAction, createLinkAction, markSentAction, revokeLinkAction } from "@/app/admin/(panel)/nop/taxes/actions";

type Msg = { ok: boolean; text: string } | null;
const Note = ({ msg, id }: { msg: Msg; id?: string }) => (msg ? <p role="status" className={msg.ok ? "nop-ok-text" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid={id}>{msg.text}</p> : null);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export type DocOption = { id: number; title: string; category: string; property: string | null; taxYear: number | null; bytes: number; suggested: boolean };

/** Pick the documents and build the package. */
export function BuildPackage({ year, docs }: { year: number; docs: DocOption[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<number>>(new Set(docs.filter((d) => d.suggested).map((d) => d.id)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const cats = [...new Set(docs.map((d) => d.category))];
  const total = docs.filter((d) => picked.has(d.id)).reduce((t, d) => t + d.bytes, 0);
  const flip = (id: number) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div data-testid="nop-pkg-build">
      <details className="nop-details" style={{ marginBottom: "0.75rem" }}>
        <summary>Documents to include: {picked.size} chosen ({size(total)})</summary>
        <p className="nop-muted" style={{ margin: "0.5rem 0" }}>Company records, closings, loans, leases, insurance, property tax, tax returns and bank statements for {year - 1} and {year} are ticked to start. Templates, photos, prospects and highly confidential files are never included.</p>
        {cats.map((c) => (
          <fieldset key={c} className="nop-fieldset"><legend>{c}</legend>
            {docs.filter((d) => d.category === c).map((d) => (
              <label key={d.id} className="nop-check"><input type="checkbox" checked={picked.has(d.id)} onChange={() => flip(d.id)} data-testid={`nop-pkg-doc-${d.id}`} /> {d.title}{d.property ? ` (${d.property})` : ""}{d.taxYear ? `, ${d.taxYear}` : ""} <span className="nop-muted">{size(d.bytes)}</span></label>
            ))}
          </fieldset>
        ))}
      </details>
      <button type="button" className="nop-btn" disabled={busy} data-testid="nop-pkg-build-btn" onClick={async () => {
        setBusy(true); setMsg(null);
        const r = await buildPackageAction(year, [...picked]);
        setBusy(false);
        setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
        if (r.ok) router.refresh();
      }}>{busy ? "Building… (up to a minute)" : `Build the ${year} package`}</button>
      <Note msg={msg} id="nop-pkg-build-msg" />
    </div>
  );
}

export function MarkSent({ id }: { id: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(today());
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  if (!open) return <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setOpen(true)} data-testid={`nop-pkg-sent-open-${id}`}>Record that it was sent</button>;
  return (
    <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
      <label className="nop-field">Sent on<input type="date" value={on} onChange={(e) => setOn(e.target.value)} /></label>
      <label className="nop-field">Sent to<input value={to} onChange={(e) => setTo(e.target.value)} placeholder="The accountant's name" data-testid={`nop-pkg-sent-to-${id}`} /></label>
      <button type="button" className="nop-btn" data-testid={`nop-pkg-sent-save-${id}`} onClick={async () => { const r = await markSentAction(id, on, to); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>Save</button>
      <Note msg={msg} />
    </div>
  );
}

/** Make the accountant's link. The full link is shown once; only a fingerprint of it is kept. */
export function MakeLink({ id }: { id: number }) {
  const router = useRouter();
  const [days, setDays] = useState(14);
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <div>
      <div className="nop-row" style={{ gap: "0.5rem", alignItems: "flex-end" }}>
        <label className="nop-field">Link lasts<select value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid={`nop-pkg-days-${id}`}><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select></label>
        <button type="button" className="nop-btn nop-btn-quiet" data-testid={`nop-pkg-link-${id}`} onClick={async () => {
          setMsg(null); setCopied(false);
          const r = await createLinkAction(id, days);
          if (r.ok) { setUrl(r.url); router.refresh(); } else setMsg({ ok: false, text: r.error });
        }}>Make a link for the accountant</button>
      </div>
      {url && (
        <div className="nop-note" style={{ marginTop: "0.6rem" }}>
          <p style={{ margin: "0 0 0.4rem" }}><strong>Copy this link now.</strong> For safety it is shown only once. Anyone with it can download this package until it expires, so send it only to the accountant. Any earlier link has ended.</p>
          <div className="nop-row" style={{ gap: "0.5rem" }}>
            <input readOnly value={url} style={{ flex: "1 1 20rem" }} onFocus={(e) => e.currentTarget.select()} data-testid="nop-pkg-url" />
            <button type="button" className="nop-btn" onClick={async () => { await navigator.clipboard?.writeText(url).catch(() => undefined); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      )}
      <Note msg={msg} />
    </div>
  );
}

export function RevokeLink({ id }: { id: number }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <>
      <button type="button" className="nop-btn nop-btn-quiet" data-testid={`nop-pkg-revoke-${id}`} onClick={async () => { if (!confirm("End this link now? The accountant will no longer be able to open it.")) return; const r = await revokeLinkAction(id); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }}>End link</button>
      <Note msg={msg} />
    </>
  );
}
