import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopStatus } from "@/lib/nop/setup";
import { DOCUMENT_CATEGORIES, filingHints, listDocuments, purgeTrash } from "@/lib/nop/files";
import { rowsOf } from "@/lib/nop/audit";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { NopDocuments } from "@/components/nop/NopDocuments";

export const dynamic = "force-dynamic";

export default async function NopDocumentsPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const actor = await requireNopOwner();
  const status = await nopStatus();
  if (!status.ready || !db) {
    return (
      <>
        <h1 className="nop-title">Documents</h1>
        <div style={{ marginTop: "1.5rem" }}><NopEmpty title="Set up NOP first" action={{ label: "Open Settings", href: "/admin/nop/settings" }}>Documents are stored privately in the company&apos;s own section of the database. Run the one-time setup in Settings first.</NopEmpty></div>
      </>
    );
  }
  const view = (await searchParams).v === "trash" ? "trash" : "all";
  await purgeTrash(actor.email);
  const [docs, trash, hints] = await Promise.all([listDocuments(), listDocuments({ trash: true }), filingHints()]);
  const properties = rowsOf<{ code: string; address: string }>(await db.execute(sql`select code, address from nop.property where status <> 'prospect' order by id`));
  return (
    <>
      <h1 className="nop-title">Documents</h1>
      <p className="nop-sub">Private company records. Files are kept in the company&apos;s own section of the database and open only through a link that works for five minutes, for you.</p>
      <nav className="nop-tabs" aria-label="Documents" style={{ marginTop: "1rem", border: "1px solid var(--nop-line)", borderRadius: 4 }}>
        <Link href="?v=all" aria-current={view === "all" ? "page" : undefined}>All documents ({docs.length})</Link>
        <Link href="?v=trash" aria-current={view === "trash" ? "page" : undefined} data-testid="nop-doc-trash-tab">Trash ({trash.length})</Link>
      </nav>
      <NopDocuments docs={docs} trash={trash} categories={[...DOCUMENT_CATEGORIES]} properties={properties} hints={hints} view={view} />
    </>
  );
}
