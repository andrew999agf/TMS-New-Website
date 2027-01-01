import Link from "next/link";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { STATUSES, cashFlow, prospects, statusLabel } from "@/lib/nop/prospects";
import { AddProspect } from "@/components/nop/NopProspects";

export const dynamic = "force-dynamic";
const usd = (c: number | null) => (c == null ? "—" : (c < 0 ? "−" : "") + "$" + Math.abs(Math.round(c / 100)).toLocaleString("en-US"));

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Prospects</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and press Set up NOP again after this update.</NopEmpty></>);
  const sp = await searchParams;
  const { groups, loose } = await prospects();
  const groupNames = groups.map((g) => g.name).filter((n) => n !== "Other");
  const count = groups.reduce((t, g) => t + g.prospects.length, 0);
  const shown = sp.show === "all" ? groups : groups.filter((g) => g.prospects.some((p) => !["passed"].includes(p.status)));
  return (
    <>
      <h1 className="nop-title">Prospects</h1>
      <p className="nop-sub">Properties the company may buy: figures, files and a monthly cash-flow estimate. After closing, open one and press <strong>Turn into property</strong>.</p>
      <div style={{ margin: "0 0 1rem" }}><AddProspect statuses={STATUSES} groups={groupNames} /></div>
      {count === 0 && <NopEmpty title="No prospects yet">Add one above, or import the portal package; its prospect list loads with it.</NopEmpty>}
      {shown.map((g) => (
        <section key={g.name} className="nop-section" data-testid="nop-pr-group">
          <h2>{g.name}</h2>
          <div className="nop-pad" style={{ overflowX: "auto" }}>
            <table className="nop-table">
              <thead><tr><th>Address</th><th>Status</th><th className="num">Asking</th><th className="num">Appraisal</th><th className="num">Repairs</th><th className="num">Offer</th><th className="num">Rent</th><th className="num">Cash flow / mo</th><th className="num">Files</th></tr></thead>
              <tbody>{g.prospects.map((p) => {
                const c = p.figures.rent && (p.figures.offer ?? p.figures.asking) ? cashFlow(p.figures) : null;
                return (
                  <tr key={p.id} data-testid={`nop-pr-row-${p.id}`}>
                    <td data-label="Address"><Link href={`/admin/nop/prospects/${p.id}`}>{p.address}</Link>{p.cad && <div className="nop-muted" style={{ fontSize: "0.78rem" }}>{p.cad}</div>}</td>
                    <td data-label="Status">{p.propertyCode ? <Link href={`/admin/nop/properties/${p.propertyCode}`}>Property</Link> : statusLabel(p.status)}</td>
                    <td className="num" data-label="Asking">{usd(p.figures.asking)}</td><td className="num" data-label="Appraisal">{usd(p.figures.appraisal)}</td><td className="num" data-label="Repairs">{usd(p.figures.repairs)}</td>
                    <td className="num" data-label="Offer">{usd(p.figures.offer)}</td><td className="num" data-label="Rent">{usd(p.figures.rent)}</td>
                    <td className="num" data-label="Cash flow / mo">{c ? <span className={c.cash < 0 ? "nop-bad-text" : ""}>{usd(c.cash)}</span> : "—"}</td>
                    <td className="num" data-label="Files">{p.files.length || "—"}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            {g.files.length > 0 && (
              <details className="nop-details" style={{ marginTop: "0.6rem" }}>
                <summary data-testid="nop-pr-groupfiles">Files for the whole group ({g.files.length})</summary>
                <ul style={{ margin: "0.4rem 0 0", paddingLeft: "1.2rem", fontSize: "0.88rem" }}>{g.files.map((f) => <li key={f.id}><a href={fileLink(f.id, actor.id)} target="_blank" rel="noreferrer">{f.name}</a></li>)}</ul>
              </details>
            )}
          </div>
        </section>
      ))}
      {loose.length > 0 && (
        <section className="nop-section"><h2>Other prospect files</h2><div className="nop-pad"><ul style={{ margin: 0, paddingLeft: "1.2rem", fontSize: "0.88rem" }}>{loose.map((f) => <li key={f.id}><a href={fileLink(f.id, actor.id)} target="_blank" rel="noreferrer">{f.name}</a></li>)}</ul></div></section>
      )}
      <p className="nop-muted" style={{ fontSize: "0.85rem" }}>{sp.show === "all" ? <Link href="/admin/nop/prospects">Hide groups where every prospect was passed on</Link> : shown.length < groups.length ? <Link href="/admin/nop/prospects?show=all">Show passed groups too</Link> : null} Cash flow is shown where a price and rent are entered, using each prospect&apos;s calculator numbers.</p>
    </>
  );
}
