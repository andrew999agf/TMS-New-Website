"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, ExternalLink, Download } from "lucide-react";
import { documentLink } from "@/app/admin/(panel)/nop/actions";
import { NopTable } from "./NopTable";
import { fmtBytes, fmtDate } from "@/lib/nop/format";
import type { DocumentRow } from "@/lib/nop/files";

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function NopDocuments({ docs, categories, properties }: { docs: DocumentRow[]; categories: string[]; properties: { code: string; address: string }[] }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ title: "", category: "", taxYear: "", propertyCode: "", highlyConfidential: false });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dupe, setDupe] = useState<{ id: number; title: string; category: string } | null>(null);

  async function upload(allowDuplicate = false) {
    if (!file) return;
    setMsg(null); setDupe(null);
    try {
      setBusy("Reading the file…");
      const buf = await file.arrayBuffer();
      const sha256 = await sha256Hex(buf);
      setBusy("Starting…");
      const start = await fetch("/api/nop/upload?step=start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        title: f.title || file.name, originalName: file.name, category: f.category, bytes: file.size, mime: file.type, sha256,
        taxYear: f.taxYear || null, propertyCode: f.propertyCode || null, highlyConfidential: f.highlyConfidential, allowDuplicate,
      }) }).then((r) => r.json());
      if (start.duplicate) { setDupe(start.duplicate); setBusy(""); return; }
      if (!start.id) throw new Error(start.error || "The upload could not start.");
      const size = start.chunkBytes as number;
      const pieces = Math.ceil(buf.byteLength / size);
      for (let i = 0; i < pieces; i++) {
        setBusy(`Uploading ${i + 1} of ${pieces}…`);
        const r = await fetch(`/api/nop/upload?step=chunk&id=${start.id}&no=${i}`, { method: "POST", body: buf.slice(i * size, (i + 1) * size) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "A piece of the file did not upload.");
      }
      setBusy("Checking the file…");
      const fin = await fetch(`/api/nop/upload?step=finish&id=${start.id}`, { method: "POST" }).then((r) => r.json());
      if (!fin.ok) throw new Error(fin.error || "The file could not be checked.");
      setMsg({ ok: true, text: `Saved “${f.title || file.name}”.` });
      setFile(null); setF({ title: "", category: f.category, taxYear: "", propertyCode: "", highlyConfidential: false });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(""); }
  }

  async function open(id: number, download = false) {
    const r = await documentLink(id, download);
    if (r.ok) window.open(r.url, "_blank", "noopener"); else setMsg({ ok: false, text: r.error });
  }

  return (
    <>
      <section className="nop-section">
        <h2>Add a document</h2>
        <div className="nop-pad">
          <div className="nop-row">
            <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}>
              <FileUp size={15} aria-hidden="true" /> {file ? file.name : "Choose a file"}
              <input type="file" className="sr-only" onChange={(e) => { const x = e.target.files?.[0] ?? null; setFile(x); if (x && !f.title) setF({ ...f, title: x.name.replace(/\.[^.]+$/, "") }); }} data-testid="nop-doc-file" />
            </label>
            <label className="nop-field" style={{ flex: "1 1 14rem" }}>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="nop-doc-title" /></label>
            <label className="nop-field" style={{ flex: "0 1 13rem" }}>Category
              <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} data-testid="nop-doc-category">
                <option value="">Choose…</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="nop-field" style={{ flex: "0 1 7rem" }}>Year<input value={f.taxYear} onChange={(e) => setF({ ...f, taxYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} inputMode="numeric" placeholder="2026" /></label>
            <label className="nop-field" style={{ flex: "0 1 14rem" }}>Property
              <select value={f.propertyCode} onChange={(e) => setF({ ...f, propertyCode: e.target.value })}>
                <option value="">None</option>{properties.map((p) => <option key={p.code} value={p.code}>{p.address}</option>)}
              </select>
            </label>
          </div>
          <label className="nop-row" style={{ alignItems: "center", gap: "0.5rem", marginTop: "0.6rem" }}>
            <input type="checkbox" checked={f.highlyConfidential} onChange={(e) => setF({ ...f, highlyConfidential: e.target.checked })} />
            <span>Highly confidential (for example the IRS EIN letter)</span>
          </label>
          <p style={{ marginBottom: 0 }}>
            <button type="button" className="nop-btn" disabled={!file || !f.category || !!busy} onClick={() => upload(false)} data-testid="nop-doc-upload">{busy || "Upload privately"}</button>
          </p>
          {dupe && (
            <div className="nop-note" role="alert" style={{ marginTop: "0.75rem" }} data-testid="nop-doc-dupe">
              This exact file is already saved as <strong>{dupe.title}</strong> ({dupe.category}).{" "}
              <button type="button" className="nop-btn nop-btn-quiet" onClick={() => upload(true)}>Save another copy anyway</button>
            </div>
          )}
          {msg && <p role="status" className={msg.ok ? "" : "nop-alert"} style={{ marginTop: "0.75rem" }} data-testid="nop-doc-msg">{msg.text}</p>}
        </div>
      </section>
      <section className="nop-section">
        <h2>Documents</h2>
        <NopTable
          rows={docs}
          rowKey={(d) => d.id}
          csvName="nop-documents"
          testId="nop-docs"
          empty={<><h3>No documents yet</h3><p>Company records, deeds, loans, leases, insurance, tax and bank papers go here. Choose a file above to add the first one.</p></>}
          filter={{ label: "Category", options: categories, value: (d) => d.category }}
          initialSort={{ key: "uploaded", dir: "desc" }}
          columns={[
            { key: "title", label: "Title", value: (d) => d.title, render: (d) => <>{d.title} {d.highlyConfidential && <span className="nop-badge bad">Highly confidential</span>}</> },
            { key: "category", label: "Category", value: (d) => d.category },
            { key: "year", label: "Year", value: (d) => d.taxYear ?? "" },
            { key: "property", label: "Property", value: (d) => d.propertyCode ?? "" },
            { key: "size", label: "Size", value: (d) => d.bytes, render: (d) => fmtBytes(d.bytes), align: "right" },
            { key: "uploaded", label: "Added", value: (d) => d.uploadedAt, render: (d) => fmtDate(d.uploadedAt) },
            { key: "open", label: "Open", value: () => "", render: (d) => (
              <span className="nop-row" style={{ gap: "0.4rem", justifyContent: "flex-end" }}>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => open(d.id)} data-testid={`nop-doc-open-${d.id}`}><ExternalLink size={14} aria-hidden="true" /> View</button>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => open(d.id, true)} aria-label={`Download ${d.title}`}><Download size={14} aria-hidden="true" /></button>
              </span>
            ) },
          ]}
        />
      </section>
    </>
  );
}
