import Link from "next/link";
import { Building2 } from "lucide-react";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { INVENTORY_CATEGORIES, INVENTORY_CONDITIONS, INVENTORY_OWNERS, inventory, inventoryLocations, propertyCards, type PropertyCard } from "@/lib/nop/properties";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { Inventory } from "@/components/nop/NopProperties";

export const dynamic = "force-dynamic";
const money = (c: number | null | undefined) => (c == null ? "" : fmtMoney(c / 100));
const STATUS: Record<string, string> = { owned: "Owned", leased_in: "Leased in", leased_in_unconfirmed: "Leased in (to confirm)", sold: "Sold" };

function Card({ c, photo }: { c: PropertyCard; photo: string | null }) {
  const leasedIn = c.status.startsWith("leased_in");
  return (
    <Link href={`/admin/nop/properties/${encodeURIComponent(c.code)}`} className="nop-pcard" data-testid={`nop-card-${c.code}`}>
      <div className="nop-pcard-photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photo ? <img src={photo} alt={`Photo of ${c.address}`} /> : <span aria-hidden="true"><Building2 size={40} /></span>}
      </div>
      <div className="nop-pcard-body">
        <div className="nop-pcard-title">{c.address}</div>
        <div className="nop-muted nop-mini">{[c.type.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), c.county ? `${c.county} County` : null].filter(Boolean).join(" · ")} <span className={`nop-badge ${leasedIn ? "warn" : "ok"}`} style={{ marginLeft: "0.25rem" }}>{STATUS[c.status] ?? c.status}</span></div>
        <dl className="nop-pcard-facts">
          {!leasedIn && <><dt>Value</dt><dd>{c.value ? <>{money(c.value.cents)} <span className="nop-muted nop-mini">{c.value.label}</span></> : <span className="nop-muted">—</span>}</dd></>}
          {!leasedIn && <><dt>Loan</dt><dd>{c.loan ? <>{money(c.loan.balance)} <span className="nop-muted nop-mini">owed · {money(c.loan.payment)}/mo</span></> : <span className="nop-muted">None</span>}</dd></>}
          <dt>{leasedIn ? "Rent paid" : "Rent"}</dt>
          <dd>{leasedIn
            ? (c.rentPaid ? <>{money(c.rentPaid.monthly)}/mo <span className="nop-muted nop-mini">{c.rentPaid.note}</span></> : "—")
            : c.rent ? <>{money(c.rent.monthly)}/mo</> : c.draftRent ? <>{money(c.draftRent.monthly)}/mo <span className="nop-muted nop-mini">lease not signed{c.draftRent.startsOn ? `, from ${fmtDate(c.draftRent.startsOn)}` : ""}</span></> : <span className="nop-muted">None</span>}</dd>
          {!leasedIn && <><dt>Costs</dt><dd>{c.monthlyExpenses != null ? <>{money(c.monthlyExpenses)}/mo <span className="nop-muted nop-mini">average, before the loan</span></> : <span className="nop-muted">—</span>}</dd></>}
          {!leasedIn && <><dt>Insurance</dt><dd>{c.insurance.state === "active" ? <span className="nop-ok-text">✓ To {fmtDate(c.insurance.endsOn)}</span> : c.insurance.state === "expired" ? <span className="nop-bad-text">Expired {fmtDate(c.insurance.endsOn)}</span> : <span className="nop-bad-text">No policy on file</span>}</dd></>}
        </dl>
        {c.flags.length > 0 && <div className="nop-mini nop-muted">{c.flags.length} warning{c.flags.length === 1 ? "" : "s"}: {c.flags.map((f) => f.title).join("; ")}</div>}
      </div>
    </Link>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  const sp = await searchParams;
  const view = sp.v === "inventory" ? "inventory" : "cards";
  if (!(await nopTablesReady())) {
    return (<><h1 className="nop-title">Properties</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first.</NopEmpty></>);
  }
  return (
    <>
      <h1 className="nop-title">Properties</h1>
      <p className="nop-sub">Each property with its value, loan, rent, costs and insurance. Open one for its rooms, values and property tax by year, leases, documents and inventory.</p>
      <nav className="nop-tabs" aria-label="Properties" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }}>
        <Link href="?v=cards" aria-current={view === "cards" ? "page" : undefined}>Properties</Link>
        <Link href="?v=inventory" aria-current={view === "inventory" ? "page" : undefined}>Inventory, all places</Link>
      </nav>
      <div style={{ marginTop: "1rem" }}>
        {view === "cards" && (
          <div className="nop-pcards" data-testid="nop-cards">
            {(await propertyCards()).map((c) => <Card key={c.code} c={c} photo={c.photoDocumentId ? fileLink(c.photoDocumentId, actor.id) : null} />)}
          </div>
        )}
        {view === "inventory" && <Inventory items={await inventory()} locations={await inventoryLocations()} categories={INVENTORY_CATEGORIES} owners={INVENTORY_OWNERS} conditions={INVENTORY_CONDITIONS} />}
      </div>
    </>
  );
}
