import Link from "next/link";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { insuranceByProperty, type Policy } from "@/lib/nop/insurance";
import { todayCentral } from "@/lib/nop/properties";
import { PolicyForm } from "@/components/nop/NopInsurance";

export const dynamic = "force-dynamic";
const text = (v: unknown) => (v == null || v === "" ? null : typeof v === "number" ? fmtMoney(v) : String(v));

function initialOf(code: string, p: Policy) {
  const d = p.details;
  return {
    id: p.id, propertyCode: code, insurer: p.insurer ?? "", agent: p.agent ?? "", policy: p.policy ?? "", startsOn: p.startsOn ?? "", endsOn: p.endsOn ?? "",
    premium: p.premium != null ? (p.premium / 100).toFixed(2) : "", limits: String(d.building_limits_text ?? d.building_limit ?? ""), deductible: String(d.deductible ?? ""),
    liability: String(d.liability ?? ""), lenderNamed: (p.lenderNamed == null ? "unknown" : p.lenderNamed ? "yes" : "no") as "unknown" | "yes" | "no", lender: String(d.lender ?? ""), notes: String(d.notes ?? ""),
  };
}

export default async function Page() {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Insurance</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first.</NopEmpty></>);
  const rows = await insuranceByProperty();
  const today = todayCentral();
  const soon = new Date(Date.parse(today) + 45 * 86400000).toISOString().slice(0, 10);
  const properties = rows.map((r) => ({ code: r.code, address: r.address }));
  return (
    <>
      <h1 className="nop-title">Insurance</h1>
      <p className="nop-sub">Every policy by property, with its dates, premium, limits and documents.</p>
      {rows.map((r) => (
        <section key={r.code} className="nop-section" data-testid={`nop-ins-${r.code}`}>
          <h2><Link href={`/admin/nop/properties/${r.code}`}>{r.address.split(",")[0]}</Link></h2>
          <div className="nop-pad nop-text">
            {r.owned && !r.active && <p className="nop-alert" style={{ marginTop: 0 }} data-testid="nop-no-policy">No policy on file. NOP owns this property and no active coverage is recorded.</p>}
            {!r.owned && !r.policies.length && <p className="nop-muted" style={{ marginTop: 0 }}>NOP doesn&apos;t own this property; the owner insures the building. Record a renter&apos;s policy here if NOP has one.</p>}
            {r.policies.map((p) => {
              const d = p.details;
              return (
                <div key={p.id} className="nop-panel" style={p.state === "expired" ? { opacity: 0.7, borderLeftColor: "var(--nop-line)" } : undefined}>
                  <h3>{p.insurer ?? "Insurer not recorded"} {p.policy ? `· ${p.policy}` : ""} <span className={`nop-badge ${p.state === "active" ? (p.endsOn && p.endsOn <= soon ? "warn" : "ok") : p.state === "expired" ? "" : "warn"}`}>{p.state === "active" ? (p.endsOn && p.endsOn <= soon ? "Renews soon" : "Active") : p.state === "expired" ? "Expired" : "Starts later"}</span></h3>
                  <dl className="nop-kv">
                    <dt>Dates</dt><dd>{p.startsOn ? fmtDate(p.startsOn) : "—"} to {p.endsOn ? fmtDate(p.endsOn) : "—"}</dd>
                    <dt>Premium</dt><dd>{p.premium != null ? `${fmtMoney(p.premium / 100)} a year` : "—"}{d.payments ? ` (${String(d.payments)})` : ""}</dd>
                    {p.agent && <><dt>Agent</dt><dd>{p.agent}</dd></>}
                    {(d.building_limits_text || d.building_limit) ? <><dt>Building</dt><dd>{text(d.building_limits_text ?? d.building_limit)}</dd></> : null}
                    {d.deductible ? <><dt>Deductible</dt><dd>{text(d.deductible)}</dd></> : null}
                    {d.liability ? <><dt>Liability</dt><dd>{text(d.liability)}</dd></> : null}
                    <dt>Lender named</dt><dd>{p.lenderNamed == null ? "Not recorded" : p.lenderNamed ? `Yes${d.lender ? `, ${String(d.lender)}` : ""}` : "No"}</dd>
                    {d.form ? <><dt>Form</dt><dd>{String(d.form)}</dd></> : null}
                    {d.notes ? <><dt>Notes</dt><dd>{String(d.notes)}</dd></> : null}
                  </dl>
                  <div style={{ marginTop: "0.5rem" }}><PolicyForm properties={properties} initial={initialOf(r.code, p)} label="Edit" /></div>
                </div>
              );
            })}
            {r.documents.length > 0 && <><h3 style={{ fontSize: "0.9rem", margin: "0.75rem 0 0.3rem" }}>Insurance documents</h3><ul style={{ margin: 0, paddingLeft: "1.1rem" }}>{r.documents.map((x) => <li key={x.id}><a href={fileLink(x.id, actor.id)} target="_blank" rel="noopener">{x.title}</a></li>)}</ul></>}
            <p style={{ marginBottom: 0 }}><PolicyForm properties={properties} initial={{ propertyCode: r.code }} label={r.active ? "Add a renewal or another policy" : "Add the policy"} /></p>
          </div>
        </section>
      ))}
    </>
  );
}
