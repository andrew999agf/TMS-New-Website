import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopOwnerEmails } from "@/lib/nop/access";
import { nopStatus } from "@/lib/nop/setup";
import { canEncrypt, maskEin } from "@/lib/nop/crypto";
import { rowsOf } from "@/lib/nop/audit";
import { NopEinForm, NopImport, NopSetupButton, NopUpdateFile, ChecksTable } from "@/components/nop/NopSettingsClient";
import { NopAuditTable } from "@/components/nop/NopAuditTable";
import type { Check } from "@/lib/nop/totals";
import Link from "next/link";
import { CONDITIONS, conditionLabel, templates } from "@/lib/nop/tasks";
import { emailStatus, SEND_HOUR } from "@/lib/nop/reminders";
import { AddReminder, EmailButtons, FilingType, Recipients, ReminderRowActions } from "@/components/nop/NopReminders";
import { bankAccounts, chartOfAccounts, company as companyDetails, contacts, members } from "@/lib/nop/company";
import { AccountRow, AddAccount, AddBank, AddContact, BankRow, CompanyForm, ContactRow, MembersForm } from "@/components/nop/NopSettingsForms";

export const dynamic = "force-dynamic";

export default async function NopSettings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const status = await nopStatus();
  const TABS = ["reminders", "company", "contacts", "accounts"];
  const tab = status.ready && TABS.includes(sp.v ?? "") ? sp.v! : "setup";
  const tabs = (
    <nav className="nop-tabs" aria-label="Settings" style={{ margin: "1rem 0", border: "1px solid var(--nop-line)", borderRadius: 4 }} data-testid="nop-settings-tabs">
      <Link href="/admin/nop/settings" aria-current={tab === "setup" ? "page" : undefined}>Setup</Link>
      <Link href="/admin/nop/settings?v=company" aria-current={tab === "company" ? "page" : undefined} data-testid="nop-settings-company">Company and members</Link>
      <Link href="/admin/nop/settings?v=contacts" aria-current={tab === "contacts" ? "page" : undefined} data-testid="nop-settings-contacts">Contacts</Link>
      <Link href="/admin/nop/settings?v=accounts" aria-current={tab === "accounts" ? "page" : undefined} data-testid="nop-settings-accounts">Bank and accounts</Link>
      <Link href="/admin/nop/settings?v=reminders" aria-current={tab === "reminders" ? "page" : undefined} data-testid="nop-settings-reminders">Reminders and email</Link>
    </nav>
  );
  if (tab === "reminders") return <RemindersTab tabs={tabs} />;
  if (tab === "company") return <CompanyTab tabs={tabs} />;
  if (tab === "contacts") return <ContactsTab tabs={tabs} />;
  if (tab === "accounts") return <AccountsTab tabs={tabs} />;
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
      <p className="nop-sub">Setting up the company&apos;s records, who can see them, and the history of every change. The other tabs hold company details and members, contacts, bank accounts and the chart of accounts, and reminder emails.</p>

      {status.ready && tabs}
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

      {company && (
        <section className="nop-section" data-testid="nop-filing-section">
          <h2>Federal filing type</h2>
          <div className="nop-pad">
            <FilingType value={company.federal_filing_type} />
            <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.82rem" }}>Confirm this with the accountant. Reminders follow it: the partnership return (due March 15) applies only to Form 1065, and while it is not confirmed you get a reminder to confirm it.</p>
          </div>
        </section>
      )}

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

async function RemindersTab({ tabs }: { tabs: React.ReactNode }) {
  const st = await emailStatus();
  const tpl = await templates();
  const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const lead = (l: number[]) => l.map((n) => (n === 0 ? "on the day" : `${n}`)).join(", ");
  return (
    <>
      <h1 className="nop-title">Settings</h1>
      {tabs}
      <section className="nop-section" data-testid="nop-email-status">
        <h2>Reminder emails</h2>
        <div className="nop-pad">
          <p style={{ marginTop: 0 }}>Each morning at {SEND_HOUR}:00 a.m. Central, one email lists every reminder due that day, with <strong>Open task</strong> and <strong>Mark done</strong> buttons. Overdue items repeat every few days until you mark them done or snooze them. On the first of each month you also get a short summary.</p>
          {!st.configured && <p className="nop-alert">Email is not set up on this server, so nothing can be sent. The firm&apos;s email settings (SMTP) are needed.</p>}
          {!st.cronSecret && <p className="nop-alert" data-testid="nop-no-cron">The daily job is off: add <code>CRON_SECRET</code> in Vercel (Settings → Environment Variables). Until then use &ldquo;Send today&apos;s reminders now&rdquo;.</p>}
          {st.failures.length > 0 && <p className="nop-alert" data-testid="nop-email-failures">{st.failures.length} reminder email{st.failures.length === 1 ? "" : "s"} failed in the last two weeks (after three tries each). Latest: {st.failures[0].subject} ({st.failures[0].error}).</p>}
          <Recipients value={st.recipients.join(", ")} />
          <div style={{ marginTop: "0.75rem" }}><EmailButtons /></div>
          <p className="nop-muted" style={{ fontSize: "0.85rem" }} data-testid="nop-last-run">{st.lastRun ? <>Last run {when(st.lastRun.at)} ({st.lastRun.trigger}): {st.lastRun.result.skipped ? `skipped, ${st.lastRun.result.skipped}` : `${st.lastRun.result.reminders} reminder${st.lastRun.result.reminders === 1 ? "" : "s"} sent`}.</> : "The job has not run yet."}</p>
          {st.recent.length > 0 && (
            <details className="nop-details"><summary>Recent emails</summary>
              <table className="nop-table" style={{ marginTop: "0.4rem" }}><tbody>{st.recent.map((r, i) => <tr key={i}><td data-label="Sent">{when(r.at)}</td><td data-label="Subject">{r.subject}</td><td data-label="Kind">{r.kind}</td><td data-label="Status">{r.status}</td></tr>)}</tbody></table>
            </details>
          )}
        </div>
      </section>
      <section className="nop-section" data-testid="nop-reminders">
        <h2>Reminders ({tpl.length})</h2>
        <div className="nop-pad">
          <p className="nop-muted" style={{ marginTop: 0 }}>Edit, pause or test any reminder. A change applies to dates not yet on the task list; a date already there keeps its date. &ldquo;Test&rdquo; sends that reminder&apos;s email now, marked as a test.</p>
          <div style={{ marginBottom: "0.75rem" }}><AddReminder conditions={CONDITIONS} /></div>
          <div style={{ overflowX: "auto" }}>
            <table className="nop-table">
              <thead><tr><th>Reminder</th><th>When</th><th>Days before</th><th>Applies</th><th></th></tr></thead>
              <tbody>{tpl.map((t) => (
                <tr key={t.code} data-testid={`nop-rem-${t.code}`} style={t.active ? undefined : { opacity: 0.6 }}>
                  <td data-label="Reminder"><strong>{t.title}</strong><div className="nop-muted" style={{ fontSize: "0.8rem" }}>{t.category}{t.active ? "" : " · paused"}</div></td>
                  <td data-label="When">{t.dueRule}{t.firstDue ? <div className="nop-muted" style={{ fontSize: "0.8rem" }}>from {t.firstDue}</div> : null}</td>
                  <td data-label="Days before">{lead(t.lead)}</td>
                  <td data-label="Applies" style={{ fontSize: "0.85rem" }}>{t.appliesIf === "always" ? "Always" : conditionLabel(t.appliesIf)}</td>
                  <td data-label=""><ReminderRowActions tpl={t} conditions={CONDITIONS} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}

async function CompanyTab({ tabs }: { tabs: React.ReactNode }) {
  const c = await companyDetails();
  const m = await members();
  return (
    <>
      <h1 className="nop-title">Settings</h1>
      {tabs}
      <section className="nop-section" data-testid="nop-company">
        <h2>Company details</h2>
        <div className="nop-pad">{c ? <CompanyForm c={c} /> : <p className="nop-muted" style={{ margin: 0 }}>Import the company&apos;s data first.</p>}</div>
      </section>
      <section className="nop-section" data-testid="nop-members">
        <h2>Members</h2>
        <div className="nop-pad">
          <MembersForm list={m} />
          <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.82rem" }}>The shares must add up to 100%. The tax ID (EIN) and filing type are on the Setup tab.</p>
        </div>
      </section>
    </>
  );
}

async function ContactsTab({ tabs }: { tabs: React.ReactNode }) {
  const list = await contacts();
  return (
    <>
      <h1 className="nop-title">Settings</h1>
      {tabs}
      <section className="nop-section" data-testid="nop-contacts">
        <h2>Contacts ({list.length})</h2>
        <div className="nop-pad">
          <p className="nop-muted" style={{ marginTop: 0 }}>Lenders, tenants, vendors, the accountant and others. The W-9 status feeds the 1099 review; keep only the last four digits of a tax ID.</p>
          <div style={{ marginBottom: "0.75rem" }}><AddContact /></div>
          <div style={{ overflowX: "auto" }}>
            <table className="nop-table"><thead><tr><th>Name</th><th>Email and phone</th><th>W-9</th><th></th></tr></thead><tbody>{list.map((c) => <ContactRow key={c.id} c={c} />)}</tbody></table>
          </div>
        </div>
      </section>
    </>
  );
}

async function AccountsTab({ tabs }: { tabs: React.ReactNode }) {
  const banks = await bankAccounts();
  const accts = await chartOfAccounts();
  const assets = accts.filter((a) => a.type === "Asset" && a.active).map((a) => ({ number: a.number, name: a.name }));
  const groups = ["Asset", "Liability", "Equity", "Income", "Expense", "Uncoded"];
  return (
    <>
      <h1 className="nop-title">Settings</h1>
      {tabs}
      <section className="nop-section" data-testid="nop-banks">
        <h2>Bank accounts</h2>
        <div className="nop-pad">
          <p className="nop-muted" style={{ marginTop: 0 }}>Only the last four digits are kept. Bank lines come in by CSV upload on Bookkeeping; the app never connects to the bank.</p>
          <ul style={{ margin: "0 0 0.5rem", paddingLeft: "1.2rem" }}>{banks.map((b) => <BankRow key={b.id} b={b} assets={assets} />)}</ul>
          <AddBank assets={assets} />
        </div>
      </section>
      <section className="nop-section" data-testid="nop-chart">
        <h2>Chart of accounts ({accts.length})</h2>
        <div className="nop-pad">
          <p className="nop-muted" style={{ marginTop: 0 }}>Renaming an account renames its line on every report. A number never changes, and the type can change only while nothing is posted to it. Accounts not in use drop off the pick lists. Coding rules are on <Link href="/admin/nop/bookkeeping?v=rules">Bookkeeping → Coding rules</Link>.</p>
          <div style={{ marginBottom: "0.75rem" }}><AddAccount /></div>
          <div style={{ overflowX: "auto" }}>
            <table className="nop-table">
              <thead><tr><th>No.</th><th>Name</th><th>Type</th><th className="num">Entries</th><th></th></tr></thead>
              {groups.map((g) => { const rows = accts.filter((a) => a.type === g); return rows.length ? <tbody key={g}>{rows.map((a) => <AccountRow key={a.number} a={a} />)}</tbody> : null; })}
            </table>
          </div>
        </div>
      </section>
    </>
  );
}
