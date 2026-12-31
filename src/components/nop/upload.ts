"use client";

/** Upload one file to NOP's private storage (the same three steps as the Documents page). Returns the new document id. */
export async function uploadNopFile(file: File, meta: { title: string; category: string; propertyCode?: string | null; notes?: string | null; allowDuplicate?: boolean; taxYear?: number | null; highlyConfidential?: boolean }): Promise<{ id: number } | { duplicate: { id: number; title: string } } | { error: string }> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buf))).map((b) => b.toString(16).padStart(2, "0")).join("");
  const start = await fetch("/api/nop/upload?step=start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: meta.title, originalName: file.name, category: meta.category, bytes: buf.length, mime: file.type || "application/octet-stream", sha256: hash, propertyCode: meta.propertyCode ?? null, notes: meta.notes ?? null, allowDuplicate: !!meta.allowDuplicate, taxYear: meta.taxYear ?? null, highlyConfidential: !!meta.highlyConfidential }),
  }).then((r) => r.json()).catch(() => ({ error: "The upload failed." }));
  if (start.duplicate) return { duplicate: start.duplicate };
  if (!start.id) return { error: start.error ?? "The upload failed." };
  const size = Number(start.chunkBytes) || 3 * 1024 * 1024;
  for (let i = 0; i * size < buf.length; i++) {
    const r = await fetch(`/api/nop/upload?step=chunk&id=${start.id}&no=${i}`, { method: "POST", body: buf.slice(i * size, (i + 1) * size) });
    if (!r.ok) return { error: "The upload stopped part way. Try again." };
  }
  const fin = await fetch(`/api/nop/upload?step=finish&id=${start.id}`, { method: "POST" }).then((r) => r.json()).catch(() => ({ error: "The upload failed." }));
  return fin.ok ? { id: Number(start.id) } : { error: fin.error ?? "The upload failed." };
}
