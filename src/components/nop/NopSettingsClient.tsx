"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import JSZip from "jszip";
import { CheckCircle2, FileUp, XCircle } from "lucide-react";
import { importNop, importUpdateFile, saveEin, setupNop, type ImportOutcome } from "@/app/admin/(panel)/nop/actions";
import { NopTable } from "./NopTable";
import { fmtMoney } from "@/lib/nop/format";
import type { Check } from "@/lib/nop/totals";

export function NopSetupButton() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <p style={{ marginTop: "0.75rem" }}>
        <button type="button" className="nop-btn" disabled={pending} data-testid="nop-setup"
          onClick={() => start(async () => { const r = await setupNop(); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); router.refresh(); })}>
          {pending ? "Setting up…" : "Set up NOP"}
        </button>
      </p>
      {msg && <p role="status" className={msg.ok ? "" : "nop-alert"} data-testid="nop-setup-msg">{msg.text}</p>}
    </div>
  );
}

const SEED_RE = /(?:^|\/)seed\/(\d\d-[a-z0-9-]+)\.json$/i;

/** Read the portal package (zip) or the seed JSON files in the browser, preview them, then import. */
export function NopImport() {
  const router = useRouter();
  const [files, setFiles] = useState<Record<string, unknown> | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<ImportOutcome | null>(null);
  const [pending, start] = useTransition();

  async function pick(list: FileList | null) {
    setErr(""); setResult(null); setFiles(null); setNames([]);
    if (!list?.length) return;
    const found: Record<string, unknown> = {};
    try {
      for (const f of Array.from(list)) {
        if (/\.zip$/i.test(f.name)) {
          const zip = await JSZip.loadAsync(f);
          for (const path of Object.keys(zip.files)) {
            const m = SEED_RE.exec(path);
            if (m && !zip.files[path].dir) found[m[1]] = JSON.parse(await zip.files[path].async("string"));
          }
        } else if (/\.json$/i.test(f.name)) {
          const m = /^(\d\d-[a-z0-9-]+)\.json$/i.exec(f.name);
          if (m) found[m[1]] = JSON.parse(await f.text());
        }
      }
    } catch {
      setErr("That file could not be read. Choose the NOP portal package zip, or the seed .json files.");
      return;
    }
    const keys = Object.keys(found).sort();
    if (!keys.length) { setErr("No seed files were found in that file. Choose the NOP portal package zip."); return; }
    setFiles(found); setNames(keys);
  }

  const control = files?.["08-control-totals"] as Record<string, number> | undefined;
  const ledger = files?.["07-ledger-2026"] as unknown[] | undefined;
  return (
    <div>
      <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}>
        <FileUp size={15} aria-hidden="true" /> Choose the portal package (.zip)
        <input type="file" accept=".zip,.json,application/zip,application/json" multiple className="sr-only" onChange={(e) => pick(e.target.files)} data-testid="nop-import-file" />
      </label>
      {err && <p className="nop-alert" role="alert" style={{ marginTop: "0.75rem" }}>{err}</p>}
      {files && (
        <div className="nop-note" style={{ marginTop: "0.75rem" }} data-testid="nop-import-preview">
          <p style={{ margin: 0 }}><strong>Found {names.length} of 13 seed files.</strong> {names.length < 13 ? "Some are missing; the import needs all 13." : "Nothing is saved until you press Import."}</p>
          <p className="nop-muted" style={{ margin: "0.4rem 0 0" }}>
            {ledger ? `${ledger.length} ledger rows. ` : ""}
            {control ? `The file says the import must end with ${control.journal_entries} journal entries, ${control.bank_transactions} bank transactions, cash of ${fmtMoney(control.cash_3137_2026_12_31)}, and net income of ${fmtMoney(control.net_before_uncoded)}.` : ""}
          </p>
          <p style={{ margin: "0.75rem 0 0" }}>
            <button type="button" className="nop-btn" disabled={pending || names.length < 13} data-testid="nop-import-go"
              onClick={() => start(async () => { const r = await importNop(files); setResult(r); router.refresh(); })}>
              {pending ? "Importing and checking…" : "Import"}
            </button>
          </p>
        </div>
      )}
      {result && <ImportResultView r={result} />}
    </div>
  );
}

function ImportResultView({ r }: { r: ImportOutcome }) {
  const checks = r.checks ?? [];
  const added = r.ok ? Object.values(r.inserted).reduce((a, b) => a + b, 0) : 0;
  return (
    <div style={{ marginTop: "1rem" }} data-testid="nop-import-result">
      {r.ok
        ? <p className="nop-note" role="status"><CheckCircle2 size={16} aria-hidden="true" style={{ verticalAlign: "-3px", color: "var(--nop-green)" }} /> <strong>Imported. Every control total matches exactly.</strong> {added === 0 ? "Nothing new was added: this data was already here." : `${added.toLocaleString()} records added.`}</p>
        : <p className="nop-alert" role="alert"><XCircle size={16} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> <strong>{r.error}</strong></p>}
      {checks.length > 0 && <ChecksTable checks={checks} />}
    </div>
  );
}

export function ChecksTable({ checks }: { checks: Check[] }) {
  const show = (c: Check, v: number) => (c.money ? fmtMoney(v) : v.toLocaleString());
  return (
    <NopTable
      rows={checks}
      rowKey={(c) => c.label}
      csvName="nop-control-totals"
      testId="nop-checks"
      empty="No checks yet."
      filter={{ label: "Result", options: ["Matches", "Differs"], value: (c) => (c.ok ? "Matches" : "Differs") }}
      columns={[
        { key: "label", label: "Check", value: (c) => c.label },
        { key: "expected", label: "Must equal", value: (c) => c.expected, render: (c) => show(c, c.expected), align: "right" },
        { key: "actual", label: "In the app", value: (c) => c.actual, render: (c) => show(c, c.actual), align: "right" },
        { key: "ok", label: "Result", value: (c) => (c.ok ? "Matches" : "Differs"), render: (c) => <span className={`nop-badge ${c.ok ? "ok" : "bad"}`}>{c.ok ? "✓ Matches" : "✗ Differs"}</span> },
      ]}
    />
  );
}

export function NopEinForm({ masked, canStore }: { masked: string; canStore: boolean }) {
  const router = useRouter();
  const [v, setV] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await saveEin(v); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) setV(""); router.refresh(); }); }}>
      <p style={{ margin: "0 0 0.6rem" }}>On file: <strong data-testid="nop-ein-masked">{masked}</strong></p>
      {canStore ? (
        <div className="nop-row">
          <label className="nop-field" style={{ minWidth: "12rem" }}>Enter or replace the EIN
            <input value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="12-3456789" data-testid="nop-ein-input" />
          </label>
          <button type="submit" className="nop-btn" disabled={pending || !v.trim()} data-testid="nop-ein-save">{pending ? "Saving…" : "Save encrypted"}</button>
        </div>
      ) : <p className="nop-muted">The EIN can be entered once the encryption key (NOP_DATA_KEY) is set in Vercel.</p>}
      {msg && <p role="status" className={msg.ok ? "" : "nop-alert"} style={{ marginTop: "0.6rem" }} data-testid="nop-ein-msg">{msg.text}</p>}
    </form>
  );
}

/** Load an NOP update file (JSON): later facts such as an appraisal record or a new insurance policy. */
export function NopUpdateFile() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}>
        <FileUp size={15} aria-hidden="true" /> Choose an update file
        <input type="file" accept=".json,application/json" className="sr-only" data-testid="nop-update-file" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          if (f.size > 2_000_000) { setMsg({ ok: false, text: "That file is too large to be an update file." }); return; }
          const text = await f.text();
          start(async () => { const r = await importUpdateFile(text, f.name); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); });
        }} />
      </label>
      {pending && <span className="nop-muted" style={{ marginLeft: "0.6rem" }}>Loading…</span>}
      {msg && <p className={msg.ok ? "nop-note" : "nop-alert"} role={msg.ok ? "status" : "alert"} data-testid="nop-update-msg" style={{ marginBottom: 0 }}>{msg.text}</p>}
    </div>
  );
}
