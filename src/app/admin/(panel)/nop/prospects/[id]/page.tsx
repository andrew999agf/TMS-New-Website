import Link from "next/link";
import { notFound } from "next/navigation";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { PROPERTY_TYPES, STATUSES, prospect, prospects, statusLabel, suggestCode } from "@/lib/nop/prospects";
import { CashFlow, EditProspect, KeepFile, ProspectUpload, TurnIntoProperty } from "@/components/nop/NopProspects";

export const dynamic = "force-dynamic";
const usd = (c: number | null) => (c == null ? "—" : "$" + Math.round(c / 100).toLocaleString("en-US"));
const kb = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Prospect</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP first.</NopEmpty></>);
  const { id } = await params;
  const r = /^\d+$/.test(id) ? await prospect(Number(id)) : null;
  if (!r) notFound();
  const { p, groupFiles } = r;
  const groups = (await prospects()).groups.map((g) => g.name).filter((n) => n !== "Other");
  const county = /meridian|bosque|clifton/i.test(`${p.address} ${p.group}`) ? "Bosque" : /fort worth|benbrook|tarrant/i.test(`${p.address} ${p.group}`) ? "Tarrant" : "";
  return (
    <>
      <Link href="/admin/nop/prospects" className="nop-back">← Prospects</Link>
      <h1 className="nop-title" data-testid="nop-pr-title">{p.address}</h1>
      <p className="nop-sub">{p.group ? `${p.group}. ` : ""}{p.propertyCode ? <>Bought: <Link href={`/admin/nop/properties/${p.propertyCode}`}>open the property</Link>.</> : <>Status: <strong data-testid="nop-pr-status-text">{statusLabel(p.status)}</strong>.</>}{p.cad ? ` Appraisal ID ${p.cad}.` : ""}</p>
      <section className="nop-section">
        <h2>Figures</h2>
        <div className="nop-pad">
          <dl className="nop-facts" data-testid="nop-pr-figures">
            <div><dt>Asking price</dt><dd>{usd(p.figures.asking)}</dd></div>
            <div><dt>Appraisal value</dt><dd>{usd(p.figures.appraisal)}</dd></div>
            <div><dt>Repair estimate</dt><dd>{usd(p.figures.repairs)}</dd></div>
            <div><dt>Offer</dt><dd>{usd(p.figures.offer)}</dd></div>
            <div><dt>Expected rent</dt><dd>{p.figures.rent == null ? "—" : `${usd(p.figures.rent)} a month`}</dd></div>
          </dl>
          {p.notes && <p style={{ whiteSpace: "pre-wrap" }}>{p.notes}</p>}
          <EditProspect p={{ id: p.id, group: p.group, address: p.address, status: p.status, cad: p.cad, notes: p.notes, figures: p.figures }} statuses={STATUSES} groups={groups} />
        </div>
      </section>
      <section className="nop-section">
        <h2>Monthly cash flow</h2>
        <div className="nop-pad"><CashFlow id={p.id} figures={p.figures} /></div>
      </section>
      <section className="nop-section" data-testid="nop-pr-files">
        <h2>Files ({p.files.length})</h2>
        <div className="nop-pad">
          {p.files.length ? (
            <ul style={{ margin: "0 0 0.75rem", paddingLeft: "1.2rem", fontSize: "0.9rem", lineHeight: 1.7 }}>{p.files.map((f) => (
              <li key={f.id}><a href={fileLink(f.id, actor.id)} target="_blank" rel="noreferrer">{f.name}</a> <span className="nop-muted">{kb(f.bytes)}{f.how === "matched" ? " · matched by name" : ""}</span> {f.how === "matched" && <KeepFile docId={f.id} prospectId={p.id} />}</li>
            ))}</ul>
          ) : <p className="nop-muted" style={{ marginTop: 0 }}>No files yet.</p>}
          {groupFiles.length > 0 && (
            <details className="nop-details" style={{ marginBottom: "0.75rem" }}>
              <summary>Files for the whole group ({groupFiles.length})</summary>
              <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.2rem", fontSize: "0.88rem" }}>{groupFiles.map((f) => <li key={f.id}><a href={fileLink(f.id, actor.id)} target="_blank" rel="noreferrer">{f.name}</a> <KeepFile docId={f.id} prospectId={p.id} /></li>)}</ul>
            </details>
          )}
          <label className="nop-field" style={{ display: "block" }}>Add files (saved privately, under Documents → Prospects)</label>
          <ProspectUpload id={p.id} />
        </div>
      </section>
      {!p.propertyCode && (
        <section className="nop-section">
          <h2>After closing</h2>
          <div className="nop-pad"><TurnIntoProperty id={p.id} suggested={suggestCode(p.address)} county={county} types={PROPERTY_TYPES} fileCount={p.files.length} /></div>
        </section>
      )}
    </>
  );
}
