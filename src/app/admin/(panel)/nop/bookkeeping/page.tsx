import Link from "next/link";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { codingRules, importHistory, ledgerLines, monthRows, pickLists, trips } from "@/lib/nop/books";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { BankImport, CloseMonths, LinesView, MileageLog, RulesList } from "@/components/nop/NopBooks";

export const dynamic = "force-dynamic";

const VIEWS = [
  { key: "review", label: "To review" },
  { key: "import", label: "Import bank file" },
  { key: "ledger", label: "Ledger" },
  { key: "close", label: "Close months" },
  { key: "mileage", label: "Mileage log" },
  { key: "rules", label: "Coding rules" },
] as const;
type View = (typeof VIEWS)[number]["key"];

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireNopOwner();
  const sp = await searchParams;
  const view: View = (VIEWS.find((v) => v.key === sp.v)?.key ?? "review") as View;
  if (!(await nopTablesReady())) {
    return (
      <>
        <h1 className="nop-title">Bookkeeping</h1>
        <NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP and import the portal package first.</NopEmpty>
      </>
    );
  }
  const lists = await pickLists();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from : undefined;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to : undefined;

  return (
    <>
      <h1 className="nop-title">Bookkeeping</h1>
      <p className="nop-sub">Bank lines come in from the bank&apos;s CSV file. Each one is coded to an account and, where it belongs to one, a property. Nothing here moves money.</p>
      <nav className="nop-tabs" aria-label="Bookkeeping" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-books-tabs">
        {VIEWS.map((v) => <Link key={v.key} href={`?v=${v.key}`} aria-current={v.key === view ? "page" : undefined}>{v.label}</Link>)}
      </nav>
      <div style={{ marginTop: "1rem" }}>
        {view === "review" && <LinesView mode="review" rows={await ledgerLines({ status: ["ask", "guess", "likely"] })} lists={lists} />}
        {view === "ledger" && (
          <>
            <form className="nop-row" method="get" style={{ marginBottom: "0.75rem" }}>
              <input type="hidden" name="v" value="ledger" />
              <label className="nop-field">From<input type="date" name="from" defaultValue={from} /></label>
              <label className="nop-field">To<input type="date" name="to" defaultValue={to} /></label>
              <button type="submit" className="nop-btn">Show</button>
            </form>
            <LinesView mode="ledger" rows={await ledgerLines({ from, to })} lists={lists} />
          </>
        )}
        {view === "import" && <BankImport history={await importHistory()} />}
        {view === "close" && <CloseMonths months={await monthRows()} />}
        {view === "mileage" && <MileageLog trips={await trips()} />}
        {view === "rules" && <RulesList rules={await codingRules()} />}
      </div>
    </>
  );
}
