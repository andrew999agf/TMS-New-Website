import Link from "next/link";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { leases } from "@/lib/nop/leases";
import { TEMPLATES, type TemplateKey } from "@/lib/nop/templates";
import { templateForm } from "@/lib/nop/lease-docs";
import { TemplateForm } from "@/components/nop/NopLeases";

export const dynamic = "force-dynamic";
const m = (c: number) => fmtMoney(c / 100);
const STATUS: Record<string, string> = { draft: "Ready to sign", active: "Active", month_to_month: "Month to month", unconfirmed: "To confirm", ended: "Ended" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireNopOwner();
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Leases</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first.</NopEmpty></>);
  const sp = await searchParams;
  const view = sp.v === "paying" ? "paying" : sp.v === "new" ? "new" : "collecting";
  const tabs = (
    <nav className="nop-tabs" aria-label="Leases" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }}>
      <Link href="?v=collecting" aria-current={view === "collecting" ? "page" : undefined}>NOP collecting</Link>
      <Link href="?v=paying" aria-current={view === "paying" ? "page" : undefined}>NOP paying</Link>
      <Link href="?v=new" aria-current={view === "new" ? "page" : undefined} data-testid="nop-lease-new-tab">New from a template</Link>
    </nav>
  );
  if (view === "new") {
    const key = TEMPLATES.find((t) => t.key === sp.t)?.key as TemplateKey | undefined;
    const form = key ? await templateForm(key, { propertyCode: sp.property, leaseCode: sp.lease, loanCode: sp.loan }) : null;
    return (
      <>
        <h1 className="nop-title">Leases</h1>
        <p className="nop-sub">Leases NOP collects on and leases it pays, with monthly charges, payments and balance due.</p>
        {tabs}
        {!form ? (
          <section className="nop-section"><h2>Choose a template</h2><ul className="nop-pad" style={{ margin: 0, paddingLeft: "2.2rem" }} data-testid="nop-template-list">
            {TEMPLATES.map((t) => <li key={t.key} style={{ marginBottom: "0.5rem" }}><Link href={`?v=new&t=${t.key}`}>{t.key.slice(4)}. {t.name}</Link><div className="nop-muted nop-mini">{t.note}</div></li>)}
          </ul></section>
        ) : <TemplateForm form={form} />}
      </>
    );
  }
  const rows = await leases(view === "paying" ? "nop_paying" : "nop_collecting");
  return (
    <>
      <h1 className="nop-title">Leases</h1>
      <p className="nop-sub">Leases NOP collects on and leases it pays, with monthly charges, payments and balance due.</p>
      {tabs}
      <section className="nop-section" data-testid="nop-leases">
        <h2>{view === "paying" ? "Leases NOP pays" : "Leases NOP collects on"} ({rows.length})</h2>
        {rows.length === 0 ? <p className="nop-pad nop-muted" style={{ margin: 0 }}>None yet. <Link href="?v=new">Make one from a template.</Link></p> : (
          <div className="nop-table"><table>
            <thead><tr><th>Property</th><th>{view === "paying" ? "Landlord" : "Tenant"}</th><th>Status</th><th>Term</th><th className="num">Rent a month</th><th className="num">Deposit</th><th className="num">Balance due</th></tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={l.code}>
                <td data-label="Property"><Link href={`/admin/nop/leases/${l.code}`} data-testid={`nop-lease-${l.code}`}>{l.address.split(",")[0]}</Link></td>
                <td data-label={view === "paying" ? "Landlord" : "Tenant"}>{l.party ?? "—"} {l.relatedParty && <span className="nop-badge warn">Related party</span>}</td>
                <td data-label="Status">{STATUS[l.status] ?? l.status}</td>
                <td data-label="Term">{l.startsOn ? fmtDate(l.startsOn) : "—"} to {l.endsOn ? fmtDate(l.endsOn) : "—"}</td>
                <td data-label="Rent a month" className="num">{m(l.base + l.nnn)}{l.nnn ? <div className="nop-muted nop-mini">{m(l.base)} + {m(l.nnn)} taxes and insurance</div> : null}</td>
                <td data-label="Deposit" className="num">{m(l.deposit)}</td>
                <td data-label="Balance due" className="num">{l.status === "active" || l.status === "month_to_month" || l.status === "ended" ? (l.balance > 0 ? <span className="nop-bad-text">{m(l.balance)}</span> : m(l.balance)) : <span className="nop-muted">Not started</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
