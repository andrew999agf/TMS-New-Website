"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, MapPin, Printer, Trash2 } from "lucide-react";
import { NopTable } from "./NopTable";
import { uploadNopFile } from "./upload";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import type { Item } from "@/lib/nop/properties";
import { addInventoryItem, deleteInventoryItem, disposeInventoryItem, getStreetView, savePropertyPhoto } from "@/app/admin/(panel)/nop/properties/actions";

type Msg = { ok: boolean; text: string } | null;
const money = (c: number | null) => (c == null ? "" : fmtMoney(c / 100));
function Flash({ msg, testId }: { msg: Msg; testId?: string }) {
  if (!msg) return null;
  return <p className={msg.ok ? "nop-note" : "nop-alert"} role={msg.ok ? "status" : "alert"} data-testid={testId} style={{ margin: "0.5rem 0" }}>{msg.text}</p>;
}

/** Upload a photo for the card, or fetch the Street View picture of the address. */
export function PhotoButtons({ code, address, streetView }: { code: string; address: string; streetView: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <div className="nop-row" style={{ gap: "0.5rem" }}>
        <label className="nop-btn nop-btn-quiet nop-mini" style={{ cursor: "pointer" }}>
          <Camera size={14} aria-hidden="true" /> Upload a photo
          <input type="file" accept="image/*" capture="environment" className="sr-only" data-testid="nop-photo-file" onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            if (!/^image\//.test(f.type)) { setMsg({ ok: false, text: "Choose a photo (JPG, PNG or HEIC)." }); return; }
            start(async () => {
              const up = await uploadNopFile(f, { title: `Photo, ${address}`, category: "Photos", propertyCode: code, allowDuplicate: true });
              if ("error" in up) { setMsg({ ok: false, text: up.error }); return; }
              const id = "id" in up ? up.id : up.duplicate.id;
              const r = await savePropertyPhoto(code, id);
              setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            });
          }} />
        </label>
        <button type="button" className="nop-btn nop-btn-quiet nop-mini" disabled={pending || !streetView} data-testid="nop-streetview"
          title={streetView ? "Fetch Google's Street View picture of this address" : "Needs a Google Maps key in the site's settings"}
          onClick={() => start(async () => { const r = await getStreetView(code); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) router.refresh(); })}>
          <MapPin size={14} aria-hidden="true" /> Street View photo
        </button>
        {pending && <span className="nop-muted nop-mini">Working…</span>}
      </div>
      {!streetView && <p className="nop-muted nop-mini" style={{ margin: "0.35rem 0 0" }}>Street View needs a Google Maps key in the site&apos;s settings.</p>}
      <Flash msg={msg} testId="nop-photo-msg" />
    </div>
  );
}

/* ------------------------------ inventory ------------------------------ */

type Loc = { label: string; propertyCode: string | null };
export function Inventory({ items, locations, categories, owners, conditions, fixedLocation }: {
  items: Item[]; locations: Loc[]; categories: readonly string[]; owners: readonly string[]; conditions: readonly string[]; fixedLocation?: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [showGone, setShowGone] = useState(false);
  const blank = { location: fixedLocation ?? locations[0]?.label ?? "", room: "", name: "", category: "", serial: "", acquiredOn: "", cost: "", condition: "", owner: "NOP", notes: "" };
  const [f, setF] = useState(blank);
  const [photo, setPhoto] = useState<File | null>(null);
  const year = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(0, 4));
  const shown = items.filter((i) => (showGone || !i.disposedOn) && (!fixedLocation || i.location === fixedLocation));
  const rooms = useMemo(() => [...new Set(items.filter((i) => i.location === f.location && i.room).map((i) => i.room!))].sort(), [items, f.location]);

  // In service on January 1 (what the business personal property report asks about), by place and owner.
  const totals = useMemo(() => {
    const jan1 = `${year}-01-01`;
    const m = new Map<string, Map<string, number>>();
    for (const i of items) {
      if (fixedLocation && i.location !== fixedLocation) continue;
      if (i.acquiredOn && i.acquiredOn >= jan1) continue;
      if (i.disposedOn && i.disposedOn < jan1) continue;
      const byOwner = m.get(i.location) ?? new Map<string, number>();
      byOwner.set(i.owner, (byOwner.get(i.owner) ?? 0) + (i.cost ?? 0));
      m.set(i.location, byOwner);
    }
    return m;
  }, [items, year, fixedLocation]);

  const printHref = `/api/nop/inventory?format=print${fixedLocation ? `&location=${encodeURIComponent(fixedLocation)}` : ""}`;
  return (
    <div>
      <form className="nop-section nop-pad" style={{ marginTop: 0 }} data-testid="nop-item-form" onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          let photoId: number | null = null;
          if (photo) {
            const up = await uploadNopFile(photo, { title: `Photo, ${f.name}`, category: "Photos", propertyCode: locations.find((l) => l.label === f.location)?.propertyCode ?? null, allowDuplicate: true });
            if ("error" in up) { setMsg({ ok: false, text: up.error }); return; }
            photoId = "id" in up ? up.id : up.duplicate.id;
          }
          const r = await addInventoryItem({ ...f, cost: f.cost === "" ? null : Number(f.cost.replace(/[$,]/g, "")), photoDocumentId: photoId });
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
          if (r.ok) { setF({ ...blank, location: f.location, room: f.room, owner: f.owner }); setPhoto(null); router.refresh(); }
        });
      }}>
        <h3 style={{ margin: "0 0 0.6rem", fontSize: "0.95rem", color: "var(--nop-green)" }}>Add an item</h3>
        <div className="nop-row">
          {!fixedLocation && (
            <label className="nop-field" style={{ minWidth: "14rem" }}>Where
              <select value={f.location} onChange={(e) => setF({ ...f, location: e.target.value, room: "" })} data-testid="nop-item-location">
                {locations.map((l) => <option key={l.label} value={l.label}>{l.label}</option>)}
              </select>
            </label>
          )}
          <label className="nop-field">Room<input value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} list="nop-rooms" data-testid="nop-item-room" /></label>
          <datalist id="nop-rooms">{rooms.map((r) => <option key={r} value={r} />)}</datalist>
          <label className="nop-field" style={{ flex: 2, minWidth: "12rem" }}>What it is<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required data-testid="nop-item-name" /></label>
          <label className="nop-field">Kind<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">—</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="nop-field">Owned by<select value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} data-testid="nop-item-owner">{owners.map((o) => <option key={o}>{o}</option>)}</select></label>
        </div>
        <div className="nop-row" style={{ marginTop: "0.5rem" }}>
          <label className="nop-field">Cost<input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} data-testid="nop-item-cost" /></label>
          <label className="nop-field">Date bought<input type="date" value={f.acquiredOn} onChange={(e) => setF({ ...f, acquiredOn: e.target.value })} data-testid="nop-item-date" /></label>
          <label className="nop-field">Serial number<input value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} /></label>
          <label className="nop-field">Condition<select value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })}><option value="">—</option>{conditions.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="nop-btn nop-btn-quiet" style={{ cursor: "pointer" }}>
            <Camera size={15} aria-hidden="true" /> {photo ? "Photo chosen" : "Photo"}
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          </label>
          <button type="submit" className="nop-btn" disabled={pending} data-testid="nop-item-add">Add item</button>
        </div>
      </form>
      <Flash msg={msg} testId="nop-item-msg" />

      <section className="nop-section">
        <h2>On hand January 1, {year}, at cost</h2>
        <div className="nop-pad">
          {totals.size === 0 ? <p className="nop-muted" style={{ margin: 0 }}>Nothing with a date before this year yet. Items without a date bought are counted.</p> : (
            <table className="nop-mini" style={{ borderCollapse: "collapse", width: "100%" }} data-testid="nop-inv-totals">
              <thead><tr><th style={{ textAlign: "left" }}>Where</th>{owners.map((o) => <th key={o} className="num" style={{ textAlign: "right" }}>{o}</th>)}</tr></thead>
              <tbody>{[...totals.entries()].map(([loc, m]) => (
                <tr key={loc}><td>{loc}</td>{owners.map((o) => <td key={o} style={{ textAlign: "right" }}>{money(m.get(o) ?? 0)}</td>)}</tr>
              ))}</tbody>
            </table>
          )}
          <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>The NOP column is what goes on the company&apos;s business personal property report for each place; the accountant confirms.</p>
        </div>
      </section>

      <div className="nop-row" style={{ margin: "1rem 0 0.5rem", alignItems: "center" }}>
        <label className="nop-row" style={{ alignItems: "center", gap: "0.35rem" }}><input type="checkbox" checked={showGone} onChange={(e) => setShowGone(e.target.checked)} /> Show items no longer on hand</label>
        <a className="nop-btn nop-btn-quiet" href={printHref} target="_blank" rel="noopener" style={{ marginLeft: "auto" }} data-testid="nop-inv-print"><Printer size={15} aria-hidden="true" /> Printable list</a>
      </div>
      <NopTable rows={shown} rowKey={(i) => i.id} csvName="nop-inventory" testId="nop-inventory"
        empty={<><h3>No items yet</h3><p>Add furniture, appliances, equipment and vehicles above, room by room. On a phone, the Photo button opens the camera.</p></>}
        filter={fixedLocation ? { label: "Owned by", options: [...owners], value: (i) => i.owner } : { label: "Where", options: locations.map((l) => l.label), value: (i) => i.location }}
        columns={[
          ...(fixedLocation ? [] : [{ key: "loc", label: "Where", value: (i: Item) => i.location }]),
          { key: "room", label: "Room", value: (i) => i.room ?? "" },
          { key: "name", label: "Item", value: (i) => i.name, render: (i) => <>{i.name}{i.photoDocumentId && <span className="nop-muted nop-mini"> · photo</span>}{i.disposedOn && <span className="nop-badge warn" style={{ marginLeft: "0.35rem" }}>Gone {fmtDate(i.disposedOn)}</span>}</> },
          { key: "kind", label: "Kind", value: (i) => i.category ?? "" },
          { key: "owner", label: "Owned by", value: (i) => i.owner },
          { key: "date", label: "Bought", value: (i) => i.acquiredOn ?? "", render: (i) => fmtDate(i.acquiredOn) },
          { key: "cost", label: "Cost", value: (i) => (i.cost == null ? null : i.cost / 100), money: true },
          { key: "serial", label: "Serial", value: (i) => i.serial ?? "" },
          { key: "cond", label: "Condition", value: (i) => i.condition ?? "" },
          { key: "do", label: "", value: () => "", render: (i) => (
            <span className="nop-row" style={{ gap: "0.35rem", flexWrap: "nowrap" }}>
              <button type="button" className="nop-btn nop-btn-quiet nop-mini" disabled={pending}
                onClick={() => start(async () => { const r = await disposeInventoryItem(i.id, i.disposedOn ? null : new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" })); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); router.refresh(); })}>
                {i.disposedOn ? "Back" : "Gone"}
              </button>
              <button type="button" className="nop-btn nop-btn-quiet nop-mini" aria-label={`Remove ${i.name}`} disabled={pending}
                onClick={() => { if (confirm(`Remove ${i.name} from the list? Use "Gone" instead if it was sold or thrown away.`)) start(async () => { const r = await deleteInventoryItem(i.id); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); router.refresh(); }); }}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </span>
          ) },
        ]} />
    </div>
  );
}
