import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopStatus } from "@/lib/nop/setup";
import { DOCUMENT_CATEGORIES, listDocuments } from "@/lib/nop/files";
import { rowsOf } from "@/lib/nop/audit";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { NopDocuments } from "@/components/nop/NopDocuments";

export const dynamic = "force-dynamic";

export default async function NopDocumentsPage() {
  const status = await nopStatus();
  if (!status.ready || !db) {
    return (
      <>
        <h1 className="nop-title">Documents</h1>
        <div style={{ marginTop: "1.5rem" }}><NopEmpty title="Set up NOP first" action={{ label: "Open Settings", href: "/admin/nop/settings" }}>Documents are stored privately in the company&apos;s own section of the database, which Settings creates.</NopEmpty></div>
      </>
    );
  }
  const docs = await listDocuments();
  const properties = rowsOf<{ code: string; address: string }>(await db.execute(sql`select code, address from nop.property order by id`));
  return (
    <>
      <h1 className="nop-title">Documents</h1>
      <p className="nop-sub">Private company records. Files are stored in the company&apos;s own section of the database and open only through a link that works for five minutes, for you. Search, filters by year, lease and loan, previews and the 30-day trash arrive in phase 2.</p>
      <NopDocuments docs={docs} categories={[...DOCUMENT_CATEGORIES]} properties={properties} />
    </>
  );
}
