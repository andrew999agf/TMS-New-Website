"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveStatementNotes } from "@/app/admin/(panel)/nop/actions";

/** Edit the notes page that goes with the year's statements. */
export function NopNotesEditor({ year, initial }: { year: number; initial: string }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className="nop-section">
      <h2>Edit the {year} notes</h2>
      <div className="nop-pad">
        <p className="nop-muted" style={{ marginTop: 0 }}>Plain text. Leave a blank line between notes. These print as the last page of the statements.</p>
        <textarea className="nop-input" rows={12} value={v} onChange={(e) => setV(e.target.value)} data-testid="nop-notes-text" />
        <p style={{ marginBottom: 0 }}>
          <button type="button" className="nop-btn" disabled={pending || v === initial} data-testid="nop-notes-save"
            onClick={() => start(async () => { const r = await saveStatementNotes(year, v); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); router.refresh(); })}>
            {pending ? "Saving…" : "Save notes"}
          </button>
        </p>
        {msg && <p role="status" className={msg.ok ? "" : "nop-alert"} data-testid="nop-notes-msg">{msg.text}</p>}
      </div>
    </section>
  );
}
