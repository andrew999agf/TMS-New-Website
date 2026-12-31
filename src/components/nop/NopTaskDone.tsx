"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { markTaskDone } from "@/app/admin/(panel)/nop/actions";

export function NopTaskDone({ id, title }: { id: number; title: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <span>
      <button type="button" className="nop-btn nop-btn-quiet" disabled={busy} aria-label={`Mark done: ${title}`} data-testid={`nop-task-done-${id}`}
        onClick={async () => { setBusy(true); const r = await markTaskDone(id); setBusy(false); if (r.ok) router.refresh(); else setErr(r.error); }}>
        <Check size={14} aria-hidden="true" /> Done
      </button>
      {err && <span className="nop-bad-text nop-mini"> {err}</span>}
    </span>
  );
}
