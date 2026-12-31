import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopOwnerEmails } from "@/lib/nop/access";
import { nopStatus } from "@/lib/nop/setup";
import { canEncrypt, maskEin } from "@/lib/nop/crypto";
import { rowsOf } from "@/lib/nop/audit";
import { NopEinForm, NopImport, NopSetupButton, NopUpdateFile, ChecksTable } from "@/components/nop/NopSettingsClient";
import { NopAuditTable } from "@/components/nop/NopAuditTable";
import type { Check } from "@/lib/nop/totals";

export const dynamic = "force-dynamic";

export default async function NopSettings() {
  const status = await nopStatus();
  const owners = nopOwnerEmails();
  type Company = { legal_name: string; ein_last4: string | null; federal_filing_type: string };
  let company: Company | null = null;
  let runs: { id: number; at: string; actor: string; result: string; checks: Check[] }[] = [];
  let audit: { id: number; at: string; actor: string; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown }[] = [];
  if (status.ready && db) {
    company = rowsOf<Company>(await db.execute(sql`select legal_name, ein_last4, federal_filing_type from nop.company where id = 1`))[0] ?? null;
    runs = rowsOf<{ id: number; at: Date; actor: string; result: string; checks: Check[] }>(await db.execute(sql`select id, at, actor, result, checks from nop.import_run order by id desc limit 10`))
      .map((r) => ({ ...r, id: Number(r.id), at: new Date(r.at).toISOString() }));
    audit = rowsOf<{ id: number; at: Date; actor: string; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown }>(await db.execute(sql`select id, at, actor, action, entity, entity_id, before, after from nop.audit_log order by id desc limit 200`))
      .map((r) => ({ ...r, id: Number(r.id), at: new Date(r.at).toISOString() }));
  }
  const lastGood = runs.find((r) => r.result === "matched");
  return (
    <>
      <h1 className="nop-title">Settings</h1>
      <p className="nop-sub">Setting up the company&apos;s records, who can see them, and the history of every change. Company details, contacts, bank accounts, the chart of accounts, coding rules and reminder settings are added here in later phases.</p>

      <section className="nop-section" data-testid="nop-step-setup">
        <h2>1. Set up the NOP tables {status.ready && <span className="nop-badge ok" style={{ marginLeft: "0.5rem" }}>✓ Done</span>}</h2>
        <div className="nop-pad">
          {status.ready ? (
            <p style={{ margin: 0 }}>The company&apos;s tables are in their own private section of the database (&ldquo;nop&rdquo;), apart from every law-firm table.</p>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>This creates the company&apos;s tables in their own section of the database. It only adds: nothing the law firm uses is changed or removed.</p>
              <NopSetupButton />
            </>
          )}
        </div>
      </section>

      <section className="nop-section" data-testid="nop-step-import">
        <h2>2. Import the company&apos;s data {status.seeded && <span className="nop-badge ok" style={{ marginLeft: "0.5rem" }}>✓ Imported</span>}</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Choose the <strong>NOP portal package</strong> zip. The app reads seed files 01 to 13, loads them, and checks every control total to the cent. If any number differs, nothing is kept and you see exactly which numbers. Running it again adds nothing.</p>
          {status.ready ? <NopImport /> : <p className="nop-muted">Set up the tables first.</p>}
          {lastGood && (
            <div style={{ marginTop: "1.25rem" }}>
              <p style={{ margin: "0 0 0.5rem" }}><strong>Last successful check</strong> <span className="nop-muted">({new Date(lastGood.at).toLocaleString("en-US", { timeZone: "America/Chicago" })}, {lastGood.actor})</span></p>
              <ChecksTable checks={lastGood.checks} />
            </div>
          )}
          {runs.length > 0 && (
            <p className="nop-muted" style={{ marginBottom: 0 }} data-testid="nop-import-history">
              Import history: {runs.map((r) => `${new Date(r.at).toLocaleDateString("en-US", { timeZone: "America/Chicago" })} ${r.result}`).join(" · ")}
            </p>
          )}
        </div>
      </section>

      <section className="nop-section" data-testid="nop-step-update">
        <h2>3. Load update files</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Facts that came after the package, such as an appraisal record or a new insurance policy, come as a small update file. Load each one here once; loading the same file again changes nothing.</p>
          {status.seeded ? <NopUpdateFile /> : <p className="nop-muted" style={{ margin: 0 }}>Import the company&apos;s data first.</p>}
        </div>
      </section>

      <section className="nop-section">
        <h2>Company tax ID (EIN)</h2>
        <div className="nop-pad">
          {company ? <NopEinForm masked={maskEin(company.ein_last4)} canStore={canEncrypt()} /> : <p className="nop-muted" style={{ margin: 0 }}>Import the company&apos;s data first.</p>}
          <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.82rem" }}>The EIN is stored encrypted and is never shown in full, emailed, or written to logs.</p>
        </div>
      </section>

      <section className="nop-section" data-testid="nop-owners">
        <h2>Who can see New Orleans Properties</h2>
        <div className="nop-pad">
          <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>{owners.map((o) => <li key={o}>{o}</li>)}</ul>
          <p className="nop-muted" style={{ marginBottom: 0 }}>Nobody else at the law firm can open any NOP page, file or link, including the firm&apos;s admins. This list is set in Vercel (Settings → Environment Variables → <code>NOP_OWNER_EMAILS</code>), not in User Management, so no one can add themselves from the portal.</p>
        </div>
      </section>

      <section className="nop-section">
        <h2>Audit log</h2>
        <div className="nop-pad"><p className="nop-muted" style={{ marginTop: 0 }}>Who changed what and when, with the before and after values. Tax IDs appear masked.</p></div>
        <NopAuditTable rows={audit} />
      </section>
    </>
  );
}
