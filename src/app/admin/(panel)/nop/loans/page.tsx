import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rowsOf } from "@/lib/nop/audit";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { loans } from "@/lib/nop/loans";
import { AddLoan } from "@/components/nop/NopLoans";

export const dynamic = "force-dynamic";
const m = (c: number) => fmtMoney(c / 100);

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireNopOwner();
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Loans</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first.</NopEmpty></>);
  const sp = await searchParams;
  const view = sp.v === "collecting" ? "collecting" : "paying";
  const direction = view === "paying" ? "nop_paying" : "nop_collecting";
  const rows = await loans(direction);
  const properties = rowsOf<{ code: string; address: string }>(await db!.execute(sql`select code, address from nop.property where status <> 'prospect' order by id`));
  return (
    <>
      <h1 className="nop-title">Loans</h1>
      <p className="nop-sub">Loans NOP pays and loans NOP made, each with its schedule, payments and balance.</p>
      <nav className="nop-tabs" aria-label="Loans" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }}>
        <Link href="?v=paying" aria-current={view === "paying" ? "page" : undefined}>NOP paying</Link>
        <Link href="?v=collecting" aria-current={view === "collecting" ? "page" : undefined} data-testid="nop-loans-collecting">NOP collecting</Link>
        <Link href={`?v=${view}&add=1`} data-testid="nop-loan-add-tab">Add a loan</Link>
      </nav>
      {sp.add ? <AddLoan properties={properties} direction={direction} /> : null}
      <section className="nop-section" data-testid="nop-loans">
        <h2>{view === "paying" ? "Loans NOP pays" : "Loans NOP made"} ({rows.length})</h2>
        {rows.length === 0 ? <p className="nop-pad nop-muted" style={{ margin: 0 }}>None yet. <Link href={`?v=${view}&add=1`}>Add one.</Link></p> : (
          <div className="nop-table"><table>
            <thead><tr><th>{view === "paying" ? "Lender" : "Borrower"}</th><th>Property</th><th className="num">Rate</th><th className="num">Payment</th><th className="num">Balance</th><th>Next due</th><th>Maturity</th><th className="num">Due at maturity</th></tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={l.code}>
                <td data-label="Party"><Link href={`/admin/nop/loans/${l.code}`} data-testid={`nop-loan-${l.code}`}>{l.holder ?? l.party}</Link>{l.holder && l.holder !== l.party ? <div className="nop-muted nop-mini">Originally {l.party}</div> : null} {l.relatedParty && <span className="nop-badge warn">Related party</span>} {!l.confirmed && <span className="nop-badge warn">Terms not confirmed</span>}</td>
                <td data-label="Property">{l.address ? l.address.split(",")[0] : "—"}</td>
                <td data-label="Rate" className="num">{(l.rate * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%</td>
                <td data-label="Payment" className="num">{m(l.payment)}</td>
                <td data-label="Balance" className="num">{m(l.balance)}</td>
                <td data-label="Next due">{l.nextDue ? fmtDate(l.nextDue) : "—"}</td>
                <td data-label="Maturity">{fmtDate(l.maturity)}</td>
                <td data-label="Due at maturity" className="num">{m(l.payoffAtMaturity)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
