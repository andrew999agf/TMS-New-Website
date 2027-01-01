"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, FileUp, Plus, Scissors, Trash2 } from "lucide-react";
import { NopTable, type NopColumn } from "./NopTable";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import type { CodingStatus, ImportSummary, MonthRow, PreviewRow, ReviewLine, Trip } from "@/lib/nop/books";
import {
  accept, addMileage, correctClosed, importBank, lock, previewBank, recode, removeMileage, removeRule, split, unlock,
} from "@/app/admin/(panel)/nop/bookkeeping/actions";

type Lists = { accounts: { number: string; name: string; type: string }[]; properties: { code: string; name: string }[] };
type Msg = { ok: boolean; text: string } | null;

const STATUS_LABEL: Record<CodingStatus, string> = { clear: "Clear", likely: "Likely", guess: "Guess", ask: "Ask" };
const money = (cents: number) => fmtMoney(cents / 100);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

function Flash({ msg, testId }: { msg: Msg; testId?: string }) {
  if (!msg) return null;
  return <p className={msg.ok ? "nop-note" : "nop-alert"} role={msg.ok ? "status" : "alert"} data-testid={testId} style={{ margin: "0.5rem 0" }}>{msg.text}</p>;
}

function AccountSelect({ value, onChange, lists, label = "Account" }: { value: string; onChange: (v: string) => void; lists: Lists; label?: string }) {
  const groups = useMemo(() => {
    const m = new Map<string, Lists["accounts"]>();
    for (const a of lists.accounts) m.set(a.type, [...(m.get(a.type) ?? []), a]);
    return [...m.entries()];
  }, [lists.accounts]);
  return (
    <label className="nop-field">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">Choose…</option>
        {groups.map(([type, accts]) => (
          <optgroup key={type} label={type === "Uncoded" ? "Not sure yet (Ask)" : type}>
            {accts.map((a) => <option key={a.number} value={a.number}>{a.number} · {a.name}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
function PropertySelect({ value, onChange, lists }: { value: string; onChange: (v: string) => void; lists: Lists }) {
  return (
    <label className="nop-field">Property
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Shared or none</option>
        {lists.properties.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
      </select>
    </label>
  );
}

/* ------------------------------ review and ledger ------------------------------ */

type Panel = { kind: "code" | "split" | "correct"; line: ReviewLine } | null;

export function LinesView({ rows, lists, mode }: { rows: ReviewLine[]; lists: Lists; mode: "review" | "ledger" }) {
  const router = useRouter();
  const [ticked, setTicked] = useState<Set<string | number>>(new Set());
  const [panel, setPanel] = useState<Panel>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const after = (r: { ok: true; message: string } | { ok: false; error: string }) => {
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) { setPanel(null); setTicked(new Set()); router.refresh(); }
  };
  const counts = useMemo(() => {
    const c: Record<CodingStatus, number> = { ask: 0, guess: 0, likely: 0, clear: 0 };
    for (const r of rows) c[r.status]++;
    return c;
  }, [rows]);

  const columns: NopColumn<ReviewLine>[] = [
    { key: "date", label: "Date", value: (r) => r.date, render: (r) => fmtDate(r.date) },
    { key: "desc", label: "Bank description", value: (r) => r.description, render: (r) => <span title={r.description}>{r.description.length > 60 ? `${r.description.slice(0, 58)}…` : r.description}</span> },
    { key: "amount", label: "Amount", value: (r) => r.cents / 100, money: true },
    { key: "account", label: "Account", value: (r) => `${r.account} ${r.accountName}`, render: (r) => <>{r.accountName}{r.lines > 1 && <span className="nop-muted nop-mini"> · split</span>}</> },
    { key: "property", label: "Property", value: (r) => r.propertyCode ?? "", render: (r) => r.propertyCode ?? <span className="nop-muted">—</span> },
    { key: "status", label: "Coding", value: (r) => STATUS_LABEL[r.status], render: (r) => <span className={`nop-code ${r.status}`} title={r.reason}>{STATUS_LABEL[r.status]}</span> },
    {
      key: "do", label: "", value: () => "",
      render: (r) => (
        <span className="nop-row" style={{ gap: "0.35rem", flexWrap: "nowrap" }}>
          {r.locked
            ? <button type="button" className="nop-btn nop-btn-quiet nop-mini" onClick={() => { setMsg(null); setPanel({ kind: "correct", line: r }); }} data-testid={`nop-correct-${r.lineId}`}>Correct</button>
            : <>
                <button type="button" className="nop-btn nop-btn-quiet nop-mini" onClick={() => { setMsg(null); setPanel({ kind: "code", line: r }); }} data-testid={`nop-code-${r.lineId}`}>Code</button>
                {r.fromBank && <button type="button" className="nop-btn nop-btn-quiet nop-mini" onClick={() => { setMsg(null); setPanel({ kind: "split", line: r }); }} aria-label="Split" title="Split into several lines" data-testid={`nop-split-${r.lineId}`}><Scissors size={14} aria-hidden="true" /></button>}
              </>}
        </span>
      ),
    },
  ];

  const tickedRows = rows.filter((r) => ticked.has(r.lineId));
  const tools = mode === "review" && (
    <button type="button" className="nop-btn nop-mini" disabled={pending || !tickedRows.some((r) => r.status !== "ask")} data-testid="nop-accept"
      onClick={() => start(async () => after(await accept(tickedRows.map((r) => r.lineId))))}>
      <Check size={14} aria-hidden="true" /> Accept ticked
    </button>
  );

  return (
    <div>
      {mode === "review" && (
        <div className="nop-grid" style={{ marginBottom: "1rem" }}>
          <div className="nop-stat"><div className="label">Ask</div><div className="value" data-testid="nop-count-ask">{counts.ask}</div><div className="nop-muted nop-mini">Needs an account before the month can close.</div></div>
          <div className="nop-stat"><div className="label">Guess</div><div className="value">{counts.guess}</div><div className="nop-muted nop-mini">Coded from one earlier line. Check it.</div></div>
          <div className="nop-stat"><div className="label">Likely</div><div className="value">{counts.likely}</div><div className="nop-muted nop-mini">Matches a rule or a pattern. Tick and accept.</div></div>
        </div>
      )}
      <Flash msg={msg} testId="nop-books-msg" />
      {panel?.kind === "code" && <CodePanel line={panel.line} lists={lists} pending={pending} onCancel={() => setPanel(null)}
        onSave={(account, prop, rule) => start(async () => after(await recode([panel.line.lineId], account, prop, rule, panel.line.description)))} />}
      {panel?.kind === "split" && <SplitPanel line={panel.line} lists={lists} pending={pending} onCancel={() => setPanel(null)}
        onSave={(parts) => start(async () => after(await split(panel.line.entryId, parts)))} />}
      {panel?.kind === "correct" && <CorrectPanel line={panel.line} lists={lists} pending={pending} onCancel={() => setPanel(null)}
        onSave={(account, prop, date) => start(async () => after(await correctClosed(panel.line.lineId, account, prop, date)))} />}
      <NopTable
        rows={rows} columns={columns} rowKey={(r) => r.lineId} csvName={mode === "review" ? "nop-to-review" : "nop-ledger"}
        testId={mode === "review" ? "nop-review" : "nop-ledger"}
        empty={mode === "review" ? <><h3>Nothing to review</h3><p>Every bank line is coded. Import the next bank file when it comes.</p></> : <><h3>No ledger lines</h3><p>No lines in those dates.</p></>}
        filter={{ label: "Coding", options: ["Ask", "Guess", "Likely", ...(mode === "ledger" ? ["Clear"] : [])], value: (r) => STATUS_LABEL[r.status] }}
        initialSort={{ key: "date", dir: "desc" }}
        select={mode === "review" ? { ids: ticked, onChange: setTicked, disabled: (r) => r.locked } : undefined}
        tools={tools}
      />
    </div>
  );
}

function CodePanel({ line, lists, pending, onCancel, onSave }: { line: ReviewLine; lists: Lists; pending: boolean; onCancel: () => void; onSave: (account: string, prop: string | null, rule: boolean) => void }) {
  const [account, setAccount] = useState(line.accountType === "Uncoded" ? "" : line.account);
  const [prop, setProp] = useState(line.propertyCode ?? "");
  const [rule, setRule] = useState(false);
  return (
    <form className="nop-panel" data-testid="nop-code-panel" onSubmit={(e) => { e.preventDefault(); onSave(account, prop || null, rule); }}>
      <h3>Code: {line.description} · {money(line.cents)} on {fmtDate(line.date)}</h3>
      {line.reason && <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>Suggestion: {line.reason}</p>}
      <div className="nop-row">
        <div style={{ minWidth: "16rem", flex: 2 }}><AccountSelect value={account} onChange={setAccount} lists={lists} /></div>
        <div style={{ minWidth: "12rem", flex: 1 }}><PropertySelect value={prop} onChange={setProp} lists={lists} /></div>
      </div>
      <label className="nop-row" style={{ alignItems: "center", gap: "0.4rem", marginTop: "0.6rem" }}>
        <input type="checkbox" checked={rule} onChange={(e) => setRule(e.target.checked)} data-testid="nop-make-rule" />
        <span>Code future lines from this vendor the same way</span>
      </label>
      <p className="nop-row" style={{ marginTop: "0.75rem", gap: "0.5rem" }}>
        <button type="submit" className="nop-btn" disabled={pending || !account} data-testid="nop-code-save">Save</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={onCancel}>Cancel</button>
      </p>
    </form>
  );
}

type Part = { account: string; propertyCode: string; amount: string; note: string };
function SplitPanel({ line, lists, pending, onCancel, onSave }: { line: ReviewLine; lists: Lists; pending: boolean; onCancel: () => void; onSave: (parts: { account: string; propertyCode: string | null; cents: number; note?: string }[]) => void }) {
  const bank = line.entryCents;
  const sign = bank < 0 ? -1 : 1;
  const [parts, setParts] = useState<Part[]>([{ account: line.accountType === "Uncoded" ? "" : line.account, propertyCode: line.propertyCode ?? "", amount: (Math.abs(bank) / 100).toFixed(2), note: "" }]);
  const cents = (s: string) => Math.round(Number(s.replace(/[$,\s]/g, "")) * 100);
  const total = parts.reduce((t, p) => t + (Number.isFinite(cents(p.amount)) ? cents(p.amount) : 0), 0);
  const left = Math.abs(bank) - total;
  const set = (i: number, k: keyof Part, v: string) => setParts(parts.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  return (
    <form className="nop-panel" data-testid="nop-split-panel" onSubmit={(e) => {
      e.preventDefault();
      onSave(parts.map((p) => ({ account: p.account, propertyCode: p.propertyCode || null, cents: sign * cents(p.amount), note: p.note || undefined })));
    }}>
      <h3>Split: {line.description} · {bank < 0 ? "money out" : "money in"} {money(Math.abs(bank))} on {fmtDate(line.date)}</h3>
      <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>Enter each part as a positive amount. Use a minus sign for a part that goes the other way, such as loan money at a closing. The parts must add up to the bank amount.</p>
      {parts.map((p, i) => (
        <div className="nop-split-row" key={i} data-testid="nop-split-row">
          <AccountSelect value={p.account} onChange={(v) => set(i, "account", v)} lists={lists} />
          <PropertySelect value={p.propertyCode} onChange={(v) => set(i, "propertyCode", v)} lists={lists} />
          <label className="nop-field">Amount<input inputMode="decimal" value={p.amount} onChange={(e) => set(i, "amount", e.target.value)} required /></label>
          <label className="nop-field">Note<input value={p.note} onChange={(e) => set(i, "note", e.target.value)} /></label>
          <button type="button" className="nop-btn nop-btn-quiet nop-mini" aria-label="Remove this part" disabled={parts.length === 1} onClick={() => setParts(parts.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden="true" /></button>
        </div>
      ))}
      <p className="nop-row" style={{ gap: "0.5rem", alignItems: "center" }}>
        <button type="button" className="nop-btn nop-btn-quiet nop-mini" onClick={() => setParts([...parts, { account: "", propertyCode: "", amount: left > 0 ? (left / 100).toFixed(2) : "", note: "" }])} data-testid="nop-split-add"><Plus size={14} aria-hidden="true" /> Add a part</button>
        <span className={left === 0 ? "nop-ok-text" : "nop-bad-text"} data-testid="nop-split-left">{left === 0 ? "Adds up ✓" : `${money(Math.abs(left))} ${left > 0 ? "still to assign" : "too much"}`}</span>
      </p>
      <p className="nop-row" style={{ gap: "0.5rem" }}>
        <button type="submit" className="nop-btn" disabled={pending || left !== 0 || parts.some((p) => !p.account)} data-testid="nop-split-save">Save split</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={onCancel}>Cancel</button>
      </p>
    </form>
  );
}

function CorrectPanel({ line, lists, pending, onCancel, onSave }: { line: ReviewLine; lists: Lists; pending: boolean; onCancel: () => void; onSave: (account: string, prop: string | null, date: string) => void }) {
  const [account, setAccount] = useState("");
  const [prop, setProp] = useState(line.propertyCode ?? "");
  const [date, setDate] = useState(today());
  return (
    <form className="nop-panel" data-testid="nop-correct-panel" onSubmit={(e) => { e.preventDefault(); onSave(account, prop || null, date); }}>
      <h3>Correct a line in a closed month: {line.description} · {money(line.cents)}</h3>
      <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>{fmtDate(line.date)} is in a closed month, so it stays as it is. This adds a correcting entry on the date you choose that moves the amount from {line.accountName} to the right account. The bank balance is not affected.</p>
      <div className="nop-row">
        <div style={{ minWidth: "16rem", flex: 2 }}><AccountSelect value={account} onChange={setAccount} lists={lists} label="Correct account" /></div>
        <div style={{ minWidth: "12rem", flex: 1 }}><PropertySelect value={prop} onChange={setProp} lists={lists} /></div>
        <label className="nop-field">Date of the correction<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
      </div>
      <p className="nop-row" style={{ marginTop: "0.75rem", gap: "0.5rem" }}>
        <button type="submit" className="nop-btn" disabled={pending || !account} data-testid="nop-correct-save">Add correcting entry</button>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={onCancel}>Cancel</button>
      </p>
    </form>
  );
}

/* ------------------------------ bank import ------------------------------ */

type History = { id: number; at: string; actor: string; file: string; rows: number; added: number; duplicates: number; updated: number; skipped: number };
const PREVIEW_LABEL: Record<PreviewRow["status"], string> = { new: "New", duplicate: "Already in", possible: "Possible duplicate", "pending-posted": "Pending now posted", locked: "Closed month" };

export function BankImport({ history }: { history: History[] }) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [done, setDone] = useState<ImportSummary | null>(null);
  const [pending, start] = useTransition();
  const count = (s: PreviewRow["status"]) => rows?.filter((r) => r.status === s).length ?? 0;

  async function choose(f: File | undefined) {
    setRows(null); setErrors([]); setMsg(null); setDone(null); setKeep(new Set());
    if (!f) return;
    if (f.size > 5_000_000) { setMsg({ ok: false, text: "That file is too large for a bank statement CSV." }); return; }
    const text = await f.text();
    setFile({ name: f.name, text });
    start(async () => {
      const r = await previewBank(text);
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setRows(r.rows); setErrors(r.errors);
    });
  }

  const columns: NopColumn<PreviewRow>[] = [
    { key: "status", label: "What happens", value: (r) => PREVIEW_LABEL[r.status], render: (r) => (
      <span>
        <span className={`nop-code ${r.status === "new" || r.status === "pending-posted" ? "clear" : r.status === "possible" ? "guess" : r.status === "locked" ? "ask" : "likely"}`} title={r.why}>{PREVIEW_LABEL[r.status]}</span>
        {r.status === "possible" && (
          <label className="nop-mini" style={{ display: "block", marginTop: "0.25rem" }}>
            <input type="checkbox" checked={keep.has(r.line)} onChange={(e) => { const n = new Set(keep); if (e.target.checked) n.add(r.line); else n.delete(r.line); setKeep(n); }} data-testid={`nop-keep-${r.line}`} /> Add it anyway
          </label>
        )}
      </span>
    ) },
    { key: "date", label: "Date", value: (r) => r.date, render: (r) => fmtDate(r.date) },
    { key: "desc", label: "Description", value: (r) => r.description, render: (r) => <>{r.description}{r.pending && <span className="nop-muted nop-mini"> · pending</span>}</> },
    { key: "amount", label: "Amount", value: (r) => r.cents / 100, money: true },
    { key: "suggest", label: "Will be coded as", value: (r) => (r.status === "new" || r.status === "possible" ? r.suggestion.accountName : ""), render: (r) => r.status !== "new" && r.status !== "possible" ? <span className="nop-muted">—</span> : (
      <span title={r.suggestion.reason}>{r.suggestion.accountName}{r.suggestion.propertyCode ? ` · ${r.suggestion.propertyCode}` : ""} <span className={`nop-code ${r.suggestion.status}`}>{STATUS_LABEL[r.suggestion.status]}</span></span>
    ) },
  ];

  return (
    <div>
      <div className="nop-section nop-pad" style={{ marginTop: 0 }}>
        <p style={{ marginTop: 0 }}>Download the statement from the bank as a CSV file (columns Date, Type, Description, Category, Amount, Balance, Note) and choose it here. You will see what happens to every line before anything is saved. Lines already imported are skipped; pending items are matched when they post.</p>
        <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}>
          <FileUp size={15} aria-hidden="true" /> Choose the bank CSV
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void choose(e.target.files?.[0])} data-testid="nop-bank-file" />
        </label>
        {file && <span className="nop-muted" style={{ marginLeft: "0.6rem" }}>{file.name}</span>}
        {pending && !rows && <span className="nop-muted" style={{ marginLeft: "0.6rem" }}>Reading…</span>}
      </div>
      <Flash msg={msg} testId="nop-bank-msg" />
      {errors.length > 0 && <div className="nop-alert" role="alert">{errors.slice(0, 10).map((e) => <div key={e}>{e}</div>)}{errors.length > 10 && <div>…and {errors.length - 10} more.</div>}</div>}
      {done && (
        <p className="nop-note" role="status" data-testid="nop-bank-done">
          Imported. {done.added} added{done.possibleAdded ? ` (${done.possibleAdded} you chose to keep)` : ""}, {done.updated} pending item{done.updated === 1 ? "" : "s"} updated, {done.duplicates} already in, {done.skipped} skipped. New lines are on the To review list.
        </p>
      )}
      {rows && !done && (
        <>
          <div className="nop-row" style={{ margin: "1rem 0 0.5rem", alignItems: "center" }} data-testid="nop-bank-summary">
            <span><strong>{count("new")}</strong> new</span>
            <span><strong>{count("duplicate")}</strong> already in</span>
            <span><strong>{count("pending-posted")}</strong> pending now posted</span>
            <span><strong>{count("possible")}</strong> possible duplicate{count("possible") === 1 ? "" : "s"}</span>
            {count("locked") > 0 && <span className="nop-bad-text">{count("locked")} in a closed month (skipped)</span>}
            <button type="button" className="nop-btn" style={{ marginLeft: "auto" }} disabled={pending || count("new") + count("pending-posted") + keep.size === 0} data-testid="nop-bank-import"
              onClick={() => start(async () => {
                const r = await importBank(file!.text, file!.name, [...keep]);
                if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
                setDone(r.summary); setRows(null); router.refresh();
              })}>
              Import {count("new") + count("pending-posted") + keep.size} line{count("new") + count("pending-posted") + keep.size === 1 ? "" : "s"}
            </button>
          </div>
          <NopTable rows={rows} columns={columns} rowKey={(r) => r.line} csvName="nop-bank-preview" testId="nop-bank-preview" empty={<p>The file has no lines.</p>}
            filter={{ label: "Show", options: Object.values(PREVIEW_LABEL), value: (r) => PREVIEW_LABEL[r.status] }} />
        </>
      )}
      <section className="nop-section">
        <h2>Earlier bank imports</h2>
        <NopTable rows={history} rowKey={(h) => h.id} csvName="nop-bank-imports" testId="nop-bank-history"
          empty={<p>No bank files imported yet. The 2026 lines came in with the portal package.</p>}
          columns={[
            { key: "at", label: "When", value: (h) => h.at, render: (h) => new Date(h.at).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) },
            { key: "file", label: "File", value: (h) => h.file },
            { key: "who", label: "By", value: (h) => h.actor },
            { key: "added", label: "Added", value: (h) => h.added, align: "right" },
            { key: "updated", label: "Pending updated", value: (h) => h.updated, align: "right" },
            { key: "dup", label: "Already in", value: (h) => h.duplicates, align: "right" },
            { key: "skip", label: "Skipped", value: (h) => h.skipped, align: "right" },
          ]} />
      </section>
    </div>
  );
}

/* ------------------------------ monthly close ------------------------------ */

export function CloseMonths({ months }: { months: MonthRow[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [reopen, setReopen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const monthName = (m: string) => new Date(`${m}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const after = (r: { ok: true; message: string } | { ok: false; error: string }) => { setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { setReopen(null); setReason(""); router.refresh(); } };
  const columns: NopColumn<MonthRow>[] = [
    { key: "month", label: "Month", value: (m) => m.month, render: (m) => monthName(m.month) },
    { key: "lines", label: "Bank lines", value: (m) => m.bankLines, align: "right" },
    { key: "ask", label: "Ask", value: (m) => m.ask, align: "right", render: (m) => m.ask ? <span className="nop-bad-text">{m.ask}</span> : "0" },
    { key: "check", label: "Guess or likely", value: (m) => m.guess + m.likely, align: "right" },
    { key: "bank", label: "Bank balance", value: (m) => (m.bankBalance == null ? null : m.bankBalance / 100), money: true },
    { key: "books", label: "Books", value: (m) => m.ledgerCash / 100, money: true },
    { key: "match", label: "Matches", value: (m) => (m.matches == null ? "" : m.matches ? "Yes" : "No"), render: (m) => m.matches == null ? <span className="nop-muted">No balance</span> : m.matches ? <span className="nop-ok-text">✓ Yes</span> : <span className="nop-bad-text">No</span> },
    { key: "status", label: "Status", value: (m) => (m.locked ? "Closed" : "Open"), render: (m) => m.locked
      ? <span className="nop-badge ok" title={m.lockedBy ? `Closed by ${m.lockedBy}` : undefined}>Closed</span>
      : <span className="nop-badge warn">Open</span> },
    { key: "do", label: "", value: () => "", render: (m) => m.locked
      ? <button type="button" className="nop-btn nop-btn-quiet nop-mini" onClick={() => { setMsg(null); setReopen(m.month); }} data-testid={`nop-reopen-${m.month}`}>Reopen</button>
      : <button type="button" className="nop-btn nop-mini" disabled={pending || m.ask > 0 || m.matches === false} title={m.ask ? "Code the Ask lines first" : m.matches === false ? "The bank and the books differ" : undefined}
          onClick={() => start(async () => after(await lock(m.month)))} data-testid={`nop-close-${m.month}`}>Close month</button> },
  ];
  return (
    <div>
      <p className="nop-sub" style={{ marginTop: 0 }}>A month can be closed when no line is marked Ask and the bank&apos;s balance at month end matches the books. A closed month cannot be changed; mistakes found later are fixed with a correcting entry in an open month. The statements show Draft until every month in their dates is closed.</p>
      <Flash msg={msg} testId="nop-close-msg" />
      {reopen && (
        <form className="nop-panel" onSubmit={(e) => { e.preventDefault(); start(async () => after(await unlock(reopen, reason))); }} data-testid="nop-reopen-panel">
          <h3>Reopen {monthName(reopen)}</h3>
          <label className="nop-field">Why is it being reopened? (kept in the audit log)<input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} data-testid="nop-reopen-reason" /></label>
          <p className="nop-row" style={{ marginTop: "0.75rem", gap: "0.5rem" }}>
            <button type="submit" className="nop-btn" disabled={pending || reason.trim().length < 5} data-testid="nop-reopen-save">Reopen month</button>
            <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setReopen(null)}>Cancel</button>
          </p>
        </form>
      )}
      <NopTable rows={months} columns={columns} rowKey={(m) => m.month} csvName="nop-months" testId="nop-months" initialSort={{ key: "month", dir: "desc" }}
        empty={<p>No bank lines yet.</p>} />
    </div>
  );
}

/* ------------------------------ mileage ------------------------------ */

export function MileageLog({ trips }: { trips: Trip[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [f, setF] = useState({ date: today(), miles: "", place: "", purpose: "", company: "NOP", vehicle: "", notes: "" });
  const year = Number(today().slice(0, 4));
  const totals = useMemo(() => {
    const t = new Map<string, number>();
    for (const x of trips) if (x.date.startsWith(String(year))) t.set(x.company, (t.get(x.company) ?? 0) + x.miles);
    return t;
  }, [trips, year]);
  return (
    <div>
      <div className="nop-grid" style={{ marginBottom: "1rem" }}>
        {(["NOP", "TMS Law", "Personal"] as const).map((c) => (
          <div className="nop-stat" key={c}><div className="label">{c} miles, {year}</div><div className="value" data-testid={`nop-miles-${c.replace(/\s/g, "")}`}>{(totals.get(c) ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })}</div></div>
        ))}
      </div>
      <form className="nop-section nop-pad" style={{ marginTop: 0 }} data-testid="nop-trip-form" onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await addMileage({ date: f.date, miles: Number(f.miles), place: f.place, purpose: f.purpose, company: f.company, vehicle: f.vehicle || null, notes: f.notes || null });
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
          if (r.ok) { setF({ ...f, miles: "", place: "", purpose: "", notes: "" }); router.refresh(); }
        });
      }}>
        <h3 style={{ margin: "0 0 0.6rem", fontSize: "0.95rem", color: "var(--nop-green)" }}>Add a trip</h3>
        <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>Keep one log for every trip, so a trip for the law firm or a personal one is not counted for the company.</p>
        <div className="nop-row">
          <label className="nop-field">Date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
          <label className="nop-field">Miles<input inputMode="decimal" value={f.miles} onChange={(e) => setF({ ...f, miles: e.target.value })} required data-testid="nop-trip-miles" /></label>
          <label className="nop-field" style={{ flex: 1, minWidth: "12rem" }}>Where<input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} required data-testid="nop-trip-place" /></label>
          <label className="nop-field" style={{ flex: 2, minWidth: "14rem" }}>Why<input value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} required data-testid="nop-trip-purpose" /></label>
          <label className="nop-field">For<select value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} data-testid="nop-trip-company"><option>NOP</option><option>TMS Law</option><option>Personal</option></select></label>
          <label className="nop-field">Vehicle<input value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} /></label>
          <button type="submit" className="nop-btn" disabled={pending} data-testid="nop-trip-add">Add trip</button>
        </div>
      </form>
      <Flash msg={msg} testId="nop-trip-msg" />
      <div style={{ marginTop: "1rem" }}>
        <NopTable rows={trips} rowKey={(t) => t.id} csvName="nop-mileage" testId="nop-trips" initialSort={{ key: "date", dir: "desc" }}
          empty={<><h3>No trips yet</h3><p>Add each trip above as it happens.</p></>}
          filter={{ label: "For", options: ["NOP", "TMS Law", "Personal"], value: (t) => t.company }}
          columns={[
            { key: "date", label: "Date", value: (t) => t.date, render: (t) => fmtDate(t.date) },
            { key: "miles", label: "Miles", value: (t) => t.miles, align: "right" },
            { key: "place", label: "Where", value: (t) => t.place },
            { key: "purpose", label: "Why", value: (t) => t.purpose },
            { key: "company", label: "For", value: (t) => t.company },
            { key: "vehicle", label: "Vehicle", value: (t) => t.vehicle ?? "" },
            { key: "do", label: "", value: () => "", render: (t) => (
              <button type="button" className="nop-btn nop-btn-quiet nop-mini" aria-label={`Remove the trip on ${t.date}`} disabled={pending}
                onClick={() => { if (confirm("Remove this trip?")) start(async () => { const r = await removeMileage(t.id); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); router.refresh(); }); }}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            ) },
          ]} />
      </div>
    </div>
  );
}

/* ------------------------------ coding rules ------------------------------ */

type Rule = { id: number; pattern: string; account_number: string; name: string; property_code: string | null; auto_post: boolean };
export function RulesList({ rules }: { rules: Rule[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div>
      <p className="nop-sub" style={{ marginTop: 0 }}>When a bank line&apos;s description contains the text of a rule, it is suggested with that account and property. Rules are added from the Code button with &quot;Code future lines from this vendor the same way&quot;. Money moved to or from an owner&apos;s personal account is always suggested as a contribution or a draw.</p>
      <NopTable rows={rules} rowKey={(r) => r.id} csvName="nop-coding-rules" testId="nop-rules"
        empty={<><h3>No rules yet</h3><p>Suggestions come from how similar lines were coded before.</p></>}
        columns={[
          { key: "pattern", label: "Description contains", value: (r) => r.pattern },
          { key: "account", label: "Account", value: (r) => `${r.account_number} ${r.name}` },
          { key: "property", label: "Property", value: (r) => r.property_code ?? "" },
          { key: "do", label: "", value: () => "", render: (r) => (
            <button type="button" className="nop-btn nop-btn-quiet nop-mini" aria-label={`Remove the rule ${r.pattern}`} disabled={pending}
              onClick={() => start(async () => { await removeRule(r.id); router.refresh(); })}><Trash2 size={14} aria-hidden="true" /></button>
          ) },
        ]} />
    </div>
  );
}
