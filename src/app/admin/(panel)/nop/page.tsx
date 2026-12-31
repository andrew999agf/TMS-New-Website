import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopStatus } from "@/lib/nop/setup";
import { seedTotals } from "@/lib/nop/totals";
import { rowsOf } from "@/lib/nop/audit";
import { fmtMoney } from "@/lib/nop/format";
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
              : "The company's records have not been set up in this database yet. Settings walks you through a backup and the one-time setup."}
          </NopEmpty>
        </div>
      </>
    );
  }
  const t = await seedTotals(db);
  const open = rowsOf<{ item: string; owner: string | null; priority: string | null }>(await db.execute(sql`
    select item, owner, priority from nop.open_item where status = 'open'
    order by case priority when 'now' then 0 when 'soon' then 1 else 2 end, id limit 8`));
  const openCount = Number(rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int n from nop.open_item where status = 'open'`))[0]?.n ?? 0);
  const asks = Number(rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int n from nop.journal_line where coding_status in ('ask','guess')`))[0]?.n ?? 0);
  const stats = [
    { label: "Cash, account ending 3137", value: fmtMoney(t.cash3137) },
    { label: "2026 income", value: fmtMoney(t.income) },
    { label: "2026 expenses", value: fmtMoney(t.expenses) },
    { label: "2026 net income", value: fmtMoney(t.net) },
  ];
  return (
    <>
      <h1 className="nop-title">Overview</h1>
      <p className="nop-sub">The company&apos;s 2026 records are loaded and every control total matches. The full overview (due dates, rent, loan payments and alerts) arrives in phase 2.</p>
      <div className="nop-grid" style={{ marginTop: "1.25rem" }} data-testid="nop-stats">
        {stats.map((s) => <div key={s.label} className="nop-stat"><div className="label">{s.label}</div><div className="value">{s.value}</div></div>)}
      </div>
      <section className="nop-section">
        <h2>Open questions ({openCount})</h2>
        <ul className="nop-pad" style={{ margin: 0, paddingLeft: "2.2rem" }} data-testid="nop-open-items">
          {open.map((o) => (
            <li key={o.item} style={{ marginBottom: "0.35rem" }}>
              {o.item} {o.priority && <span className={`nop-badge ${o.priority === "now" ? "bad" : "warn"}`}>{o.priority === "now" ? "Now" : o.priority}</span>} {o.owner && <span className="nop-muted">({o.owner})</span>}
            </li>
          ))}
        </ul>
      </section>
      <section className="nop-section">
        <h2>Coding to review</h2>
        <p className="nop-pad" style={{ margin: 0 }}>{asks} ledger lines are marked <strong>Guess</strong> or <strong>Ask</strong> in the 2026 records. Reviewing them arrives with Bookkeeping in phase 2. <Link href="/admin/nop/settings">See the control totals →</Link></p>
      </section>
    </>
  );
}
