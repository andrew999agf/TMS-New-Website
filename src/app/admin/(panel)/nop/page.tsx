import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopStatus } from "@/lib/nop/setup";
import { overview } from "@/lib/nop/overview";
import { NopTaskDone } from "@/components/nop/NopTaskDone";
import { rowsOf } from "@/lib/nop/audit";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { NopEmpty } from "@/components/nop/NopEmpty";

export const dynamic = "force-dynamic";

export default async function NopOverview() {
  const status = await nopStatus();
  if (!status.ready || !status.seeded || !db) {
    return (
      <>
        <h1 className="nop-title">Overview</h1>
        <p className="nop-sub">What needs your attention, in ten seconds.</p>
        <div style={{ marginTop: "1.5rem" }}>
          <NopEmpty title={status.ready ? "Import the company's data" : "Set up New Orleans Properties"} action={{ label: status.ready ? "Import the data" : "Set up NOP", href: "/admin/nop/settings" }} testId="nop-overview-empty">
            {status.ready
              ? "The tables are ready. Import the portal package to load the properties, loans, leases, 2026 ledger, reminders and open questions."
              : "The company's records have not been set up in this database yet. Settings walks you through the one-time setup."}
          </NopEmpty>
        </div>
      </>
    );
  }
  const o = await overview();
  const open = rowsOf<{ item: string; owner: string | null; priority: string | null }>(await db.execute(sql`
    select item, owner, priority from nop.open_item where status = 'open'
    order by case priority when 'now' then 0 when 'soon' then 1 else 2 end, id limit 8`));
  const openCount = Number(rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int n from nop.open_item where status = 'open'`))[0]?.n ?? 0);
  const m = (cents: number) => fmtMoney(cents / 100);
  const stats = [
    { label: "Cash, account ending 3137", value: m(o.cash), href: "/admin/nop/bookkeeping?v=ledger", note: "From the books, through the last bank import" },
    { label: `Rent, ${o.monthLabel}`, value: `${m(o.rent.received)} of ${m(o.rent.expected)}`, href: "/admin/nop/leases", note: o.rent.rows.map((r) => `${r.label}: ${m(r.received)} of ${m(r.expected)}`).join(" · ") || "No signed leases collecting rent" },
    { label: `Loan payments, ${o.monthLabel}`, value: m(o.loans.reduce((t, l) => t + l.payment, 0)), href: "/admin/nop/loans", note: o.loans.map((l) => `${l.label} ${fmtDate(l.due)}${l.paid ? " ✓ paid" : ""}`).join(" · ") || "None due" },
    { label: `${o.ytd.year} net income so far`, value: m(o.ytd.net), href: `/admin/nop/reports?from=${o.ytd.year}-01-01&to=${o.today}`, note: `Income ${m(o.ytd.income)} · expenses ${m(o.ytd.expenses)}` },
  ];
  return (
    <>
      <h1 className="nop-title">Overview</h1>
      <p className="nop-sub">What needs your attention, then what is due next and where the money stands.</p>

      <section className="nop-section" data-testid="nop-attention">
        <h2>Needs attention ({o.attention.length})</h2>
        <div className="nop-pad">
          {o.attention.length === 0 ? <p className="nop-ok-text" style={{ margin: 0 }}>✓ Nothing needs your attention.</p> : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
              {o.attention.map((a, i) => <li key={i} style={{ marginBottom: "0.35rem" }}><span className={`nop-badge ${a.level}`}>{a.level === "bad" ? "Now" : "Soon"}</span> <Link href={a.href}>{a.text}</Link></li>)}
            </ul>
          )}
        </div>
      </section>

      <div className="nop-row" style={{ gap: "0.5rem", marginTop: "1rem" }} data-testid="nop-quick">
        <Link className="nop-btn" href="/admin/nop/bookkeeping?v=import">Import bank CSV</Link>
        <Link className="nop-btn nop-btn-quiet" href="/admin/nop/documents">Add document</Link>
        <Link className="nop-btn nop-btn-quiet" href="/admin/nop/leases" data-testid="nop-quick-rent">Rent and leases</Link>
        <Link className="nop-btn nop-btn-quiet" href="/admin/nop/bookkeeping?v=review">Code bank lines</Link>
        <Link className="nop-btn nop-btn-quiet" href="/admin/nop/reports">Statements</Link>
      </div>

      <section className="nop-section" id="nop-next" data-testid="nop-next">
        <h2>Next due</h2>
        <div className="nop-pad">
          {o.next.length === 0 ? <p className="nop-muted" style={{ margin: 0 }}>Nothing due in the next 45 days.</p> : (
            <div className="nop-table"><table>
              <thead><tr><th>Due</th><th>What</th><th></th></tr></thead>
              <tbody>{o.next.map((t) => (
                <tr key={t.id}>
                  <td data-label="Due" style={{ whiteSpace: "nowrap" }}>{fmtDate(t.due)}</td>
                  <td data-label="What">{t.title}{t.steps.length > 0 && <details className="nop-mini"><summary>Steps</summary><ol style={{ margin: "0.3rem 0 0", paddingLeft: "1.2rem" }}>{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></details>}</td>
                  <td className="num"><NopTaskDone id={t.id} title={t.title} /></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      </section>

      <div className="nop-grid" style={{ marginTop: "1.25rem" }} data-testid="nop-stats">
        {stats.map((s) => <Link key={s.label} href={s.href} className="nop-stat" style={{ textDecoration: "none", color: "inherit" }}><div className="label">{s.label}</div><div className="value">{s.value}</div><div className="nop-muted nop-mini">{s.note}</div></Link>)}
      </div>

      <section className="nop-section" id="nop-open">
        <h2>Open questions ({openCount})</h2>
        <ul className="nop-pad" style={{ margin: 0, paddingLeft: "2.2rem" }} data-testid="nop-open-items">
          {open.map((q) => (
            <li key={q.item} style={{ marginBottom: "0.35rem" }}>
              {q.item} {q.priority && <span className={`nop-badge ${q.priority === "now" ? "bad" : "warn"}`}>{q.priority === "now" ? "Now" : q.priority}</span>} {q.owner && <span className="nop-muted">({q.owner})</span>}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
