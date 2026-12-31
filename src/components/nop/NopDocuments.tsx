"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, ExternalLink, Download, Pencil, Trash2, RotateCcw } from "lucide-react";
import { documentLink, refileDoc, restoreDoc, trashDoc } from "@/app/admin/(panel)/nop/actions";
import { NopTable } from "./NopTable";
import { uploadNopFile } from "./upload";
import { fmtBytes, fmtDate } from "@/lib/nop/format";
import { classifyFile, ignorable, mimeFor, type Filing, type FilingHint } from "@/lib/nop/classify";
import type { DocumentRow } from "@/lib/nop/files";

type Prop = { code: string; address: string };
type Pending = Filing & { key: number; path: string; file: File; include: boolean; state: "ready" | "saving" | "saved" | "duplicate" | "error"; message?: string };
const shortAddr = (a: string) => a.split(",")[0];

/** Pick files or zips; zips are opened in the browser and each file inside is filed on its own. */
async function expand(files: File[]): Promise<{ path: string; file: File }[]> {
  const out: { path: string; file: File }[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(f);
      const entries = Object.values(zip.files).filter((e) => !e.dir && !ignorable(e.name));
      for (const e of entries) {
        const blob = await e.async("blob");
        const name = e.name.split("/").pop() ?? e.name;
        out.push({ path: e.name, file: new File([blob], name, { type: mimeFor(name) }) });
      }
    } else out.push({ path: f.name, file: f });
  }
  return out;
}

export function NopDocuments({ docs, trash, categories, properties, hints, view }: {
  docs: DocumentRow[]; trash: DocumentRow[]; categories: string[]; properties: Prop[]; hints: FilingHint[]; view: "all" | "trash";
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Pending[]>([]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [prop, setProp] = useState("");
  const [year, setYear] = useState("");
  const [edit, setEdit] = useState<{ id: number; title: string; category: string; propertyCode: string; taxYear: string; highlyConfidential: boolean } | null>(null);
  const addr = (code: string | null) => (code ? shortAddr(properties.find((p) => p.code === code)?.address ?? code) : "");

  async function pick(list: FileList | null) {
    if (!list || list.length === 0) return;
    setMsg(null); setBusy("Opening…");
    try {
      const found = await expand([...list]);
      const base = Date.now();
      setPending((old) => [...old, ...found.map((x, i) => ({ ...classifyFile(x.path, hints), key: base + i, path: x.path, file: x.file, include: true, state: "ready" as const }))]);
      if (found.length === 0) setMsg({ ok: false, text: "There were no files in that zip." });
    } catch {
      setMsg({ ok: false, text: "That file could not be opened. If it is a zip, try making it again." });
    } finally { setBusy(""); }
  }
  const set = (key: number, patch: Partial<Pending>) => setPending((old) => old.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const toSave = pending.filter((p) => p.include && p.state === "ready");
  const missing = toSave.filter((p) => !p.category).length;

  async function saveAll() {
    let saved = 0, dupes = 0, failed = 0;
    for (let i = 0; i < toSave.length; i++) {
      const p = toSave[i];
      setBusy(`Saving ${i + 1} of ${toSave.length}…`); set(p.key, { state: "saving" });
      const r = await uploadNopFile(p.file, { title: p.title.trim() || p.file.name, category: p.category, propertyCode: p.propertyCode, taxYear: p.taxYear, highlyConfidential: p.highlyConfidential, notes: p.notes });
      if ("id" in r) { saved++; set(p.key, { state: "saved" }); }
      else if ("duplicate" in r) { dupes++; set(p.key, { state: "duplicate", message: `Already saved as “${r.duplicate.title}”` }); }
      else { failed++; set(p.key, { state: "error", message: r.error }); }
    }
    setBusy("");
    setMsg({ ok: failed === 0, text: [`Saved ${saved} file${saved === 1 ? "" : "s"}.`, dupes ? `${dupes} ${dupes === 1 ? "was" : "were"} already saved, so ${dupes === 1 ? "it was" : "they were"} skipped.` : "", failed ? `${failed} did not save; they are still listed below.` : ""].filter(Boolean).join(" ") });
    setPending((old) => old.filter((p) => p.state === "error" || (p.state === "ready" && !p.include) || p.state === "duplicate"));
    router.refresh();
  }

  async function open(id: number, download = false) {
    const r = await documentLink(id, download);
    if (r.ok) window.open(r.url, "_blank", "noopener"); else setMsg({ ok: false, text: r.error });
  }
  async function act(fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) { setEdit(null); router.refresh(); }
  }

  const years = useMemo(() => [...new Set(docs.map((d) => d.taxYear).filter((y): y is number => y != null))].sort((a, b) => b - a), [docs]);
  const shown = docs.filter((d) => (!prop || (prop === "none" ? !d.propertyCode : d.propertyCode === prop)) && (!year || String(d.taxYear ?? "") === year));

  if (view === "trash") {
    return (
      <section className="nop-section">
        <h2>Trash</h2>
        <p className="nop-pad nop-muted" style={{ margin: 0 }}>Deleted documents stay here for 30 days, then are removed for good.</p>
        {msg && <p role="status" className={msg.ok ? "nop-pad" : "nop-alert"} data-testid="nop-doc-msg">{msg.text}</p>}
        <NopTable rows={trash} rowKey={(d) => d.id} csvName="nop-documents-trash" testId="nop-trash"
          empty={<><h3>The trash is empty</h3><p>Documents you delete wait here for 30 days.</p></>}
          initialSort={{ key: "deleted", dir: "desc" }}
          columns={[
            { key: "title", label: "Title", value: (d) => d.title },
            { key: "category", label: "Category", value: (d) => d.category },
            { key: "deleted", label: "Deleted", value: (d) => d.deletedAt ?? "", render: (d) => fmtDate(d.deletedAt) },
            { key: "left", label: "Removed for good", value: (d) => d.deletedAt ?? "", render: (d) => d.deletedAt ? fmtDate(new Date(new Date(d.deletedAt).getTime() + 30 * 86400000)) : "" },
            { key: "act", label: "", value: () => "", render: (d) => (
              <span className="nop-row" style={{ gap: "0.4rem", justifyContent: "flex-end" }}>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => open(d.id)}><ExternalLink size={14} aria-hidden="true" /> View</button>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => act(() => restoreDoc(d.id))} data-testid={`nop-doc-restore-${d.id}`}><RotateCcw size={14} aria-hidden="true" /> Restore</button>
              </span>
            ) },
          ]} />
      </section>
    );
  }

  return (
    <>
      <section className="nop-section">
        <h2>Add documents</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Choose one or more files, or a zip of a whole folder. Each file is given a category, property and year from its name and folder; check them, then save.</p>
          <label className="nop-btn" style={{ cursor: "pointer" }}>
            <FileUp size={15} aria-hidden="true" /> {busy && pending.length === 0 ? busy : "Choose files or a zip"}
            <input type="file" multiple className="sr-only" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} data-testid="nop-doc-files" disabled={!!busy} />
          </label>
          {pending.length > 0 && (
            <div style={{ marginTop: "1rem" }} data-testid="nop-doc-pending">
              <p style={{ margin: "0 0 0.5rem" }}><strong>{toSave.length} file{toSave.length === 1 ? "" : "s"} to save.</strong>{missing > 0 && <span className="nop-bad-text"> Choose a category for {missing} of them.</span>}</p>
              <div className="nop-table"><table>
                <thead><tr><th>Save</th><th>Title</th><th>Category</th><th>Property</th><th>Year</th><th>Highly confidential</th><th className="num">Size</th></tr></thead>
                <tbody>{pending.map((p) => (
                  <tr key={p.key} data-testid="nop-pending-row">
                    <td data-label="Save">{p.state === "ready" ? <input type="checkbox" className="nop-tick" checked={p.include} onChange={(e) => set(p.key, { include: e.target.checked })} aria-label={`Save ${p.path}`} />
                      : p.state === "saving" ? "…" : p.state === "saved" ? "✓" : <span className={p.state === "error" ? "nop-bad-text" : "nop-muted"} style={{ fontSize: "0.8rem" }}>{p.message}</span>}</td>
                    <td data-label="Title"><input value={p.title} onChange={(e) => set(p.key, { title: e.target.value })} style={{ minWidth: "14rem", width: "100%" }} aria-label="Title" /><div className="nop-muted nop-mini">{p.path}</div></td>
                    <td data-label="Category"><select value={p.category} onChange={(e) => set(p.key, { category: e.target.value })} aria-label="Category" data-testid="nop-pending-category" style={!p.category ? { borderColor: "var(--nop-red, #b3261e)" } : undefined}>
                      <option value="">Choose…</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></td>
                    <td data-label="Property"><select value={p.propertyCode ?? ""} onChange={(e) => set(p.key, { propertyCode: e.target.value || null })} aria-label="Property">
                      <option value="">None</option>{properties.map((x) => <option key={x.code} value={x.code}>{shortAddr(x.address)}</option>)}</select></td>
                    <td data-label="Year"><input value={p.taxYear ?? ""} onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 4); set(p.key, { taxYear: v ? Number(v) : null }); }} inputMode="numeric" style={{ width: "4.5rem" }} aria-label="Year" /></td>
                    <td data-label="Highly confidential"><input type="checkbox" className="nop-tick" checked={p.highlyConfidential} onChange={(e) => set(p.key, { highlyConfidential: e.target.checked })} aria-label="Highly confidential" /></td>
                    <td data-label="Size" className="num">{fmtBytes(p.file.size)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              <p className="nop-row" style={{ gap: "0.5rem", marginBottom: 0 }}>
                <button type="button" className="nop-btn" disabled={!!busy || toSave.length === 0 || missing > 0} onClick={saveAll} data-testid="nop-doc-save">{busy || `Save ${toSave.length} file${toSave.length === 1 ? "" : "s"} privately`}</button>
                <button type="button" className="nop-btn nop-btn-quiet" disabled={!!busy} onClick={() => setPending([])}>Clear the list</button>
              </p>
            </div>
          )}
          {msg && <p role="status" className={msg.ok ? "" : "nop-alert"} style={{ marginTop: "0.75rem" }} data-testid="nop-doc-msg">{msg.text}</p>}
        </div>
      </section>

      {edit && (
        <div className="nop-panel" data-testid="nop-doc-edit">
          <strong>Change how this document is filed</strong>
          <div className="nop-row" style={{ marginTop: "0.5rem" }}>
            <label className="nop-field" style={{ flex: "1 1 14rem" }}>Title<input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
            <label className="nop-field" style={{ flex: "0 1 12rem" }}>Category<select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} data-testid="nop-edit-category">{categories.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="nop-field" style={{ flex: "0 1 12rem" }}>Property<select value={edit.propertyCode} onChange={(e) => setEdit({ ...edit, propertyCode: e.target.value })}><option value="">None</option>{properties.map((x) => <option key={x.code} value={x.code}>{shortAddr(x.address)}</option>)}</select></label>
            <label className="nop-field" style={{ flex: "0 1 6rem" }}>Year<input value={edit.taxYear} inputMode="numeric" onChange={(e) => setEdit({ ...edit, taxYear: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></label>
          </div>
          <label className="nop-row" style={{ alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}><input type="checkbox" checked={edit.highlyConfidential} onChange={(e) => setEdit({ ...edit, highlyConfidential: e.target.checked })} /> Highly confidential</label>
          <p className="nop-row" style={{ gap: "0.5rem", marginBottom: 0 }}>
            <button type="button" className="nop-btn" onClick={() => act(() => refileDoc(edit.id, { title: edit.title, category: edit.category, propertyCode: edit.propertyCode || null, taxYear: edit.taxYear ? Number(edit.taxYear) : null, highlyConfidential: edit.highlyConfidential }))} data-testid="nop-edit-save">Save</button>
            <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setEdit(null)}>Cancel</button>
          </p>
        </div>
      )}

      <section className="nop-section">
        <h2>Documents</h2>
        <div className="nop-pad nop-row" style={{ gap: "0.75rem", paddingBottom: 0 }}>
          <label className="nop-filter"><span>Property</span>
            <select value={prop} onChange={(e) => setProp(e.target.value)} data-testid="nop-doc-filter-property">
              <option value="">All</option><option value="none">No property</option>{properties.map((x) => <option key={x.code} value={x.code}>{shortAddr(x.address)}</option>)}
            </select></label>
          <label className="nop-filter"><span>Year</span>
            <select value={year} onChange={(e) => setYear(e.target.value)} data-testid="nop-doc-filter-year"><option value="">All</option>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
        </div>
        <NopTable
          rows={shown}
          rowKey={(d) => d.id}
          csvName="nop-documents"
          testId="nop-docs"
          empty={<><h3>No documents here</h3><p>Company records, deeds, loans, leases, insurance, tax and bank papers go here. Choose files or a zip above to add them.</p></>}
          filter={{ label: "Category", options: categories, value: (d) => d.category }}
          initialSort={{ key: "uploaded", dir: "desc" }}
          columns={[
            { key: "title", label: "Title", value: (d) => d.title, render: (d) => <>{d.title} {d.highlyConfidential && <span className="nop-badge bad">Highly confidential</span>}</> },
            { key: "category", label: "Category", value: (d) => d.category },
            { key: "year", label: "Year", value: (d) => d.taxYear ?? "" },
            { key: "property", label: "Property", value: (d) => addr(d.propertyCode) },
            { key: "size", label: "Size", value: (d) => d.bytes, render: (d) => fmtBytes(d.bytes), align: "right" },
            { key: "uploaded", label: "Added", value: (d) => d.uploadedAt, render: (d) => fmtDate(d.uploadedAt) },
            { key: "open", label: "", value: () => "", render: (d) => (
              <span className="nop-row" style={{ gap: "0.35rem", justifyContent: "flex-end", flexWrap: "nowrap" }}>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => open(d.id)} data-testid={`nop-doc-open-${d.id}`}><ExternalLink size={14} aria-hidden="true" /> View</button>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => open(d.id, true)} aria-label={`Download ${d.title}`}><Download size={14} aria-hidden="true" /></button>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => setEdit({ id: d.id, title: d.title, category: d.category, propertyCode: d.propertyCode ?? "", taxYear: d.taxYear ? String(d.taxYear) : "", highlyConfidential: d.highlyConfidential })} aria-label={`Change how ${d.title} is filed`} data-testid={`nop-doc-edit-${d.id}`}><Pencil size={14} aria-hidden="true" /></button>
                <button type="button" className="nop-btn nop-btn-quiet" onClick={() => { if (window.confirm(`Move “${d.title}” to the trash? You can restore it for 30 days.`)) act(() => trashDoc(d.id)); }} aria-label={`Move ${d.title} to the trash`} data-testid={`nop-doc-trash-${d.id}`}><Trash2 size={14} aria-hidden="true" /></button>
              </span>
            ) },
          ]}
        />
      </section>
    </>
  );
}
