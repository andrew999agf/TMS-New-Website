"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopAudit, rowsOf } from "@/lib/nop/audit";
import { TaskError, saveTemplate, setTemplateActive, type TemplateInput } from "@/lib/nop/tasks";
import { runReminders, sendTest, setRecipients } from "@/lib/nop/reminders";
import { SettingsError, saveAccount, saveBankAccount, saveCompany, saveContact, saveMembers, type BankAccount, type Company, type Contact, type Member } from "@/lib/nop/company";

type Done = { ok: true; message: string } | { ok: false; error: string };
const fail = (e: unknown): Done => ({ ok: false, error: e instanceof TaskError ? e.message : (e as Error).message });
const refresh = () => { revalidatePath("/admin/nop/settings"); revalidatePath("/admin/nop/taxes"); revalidatePath("/admin/nop"); };
const FILING_TYPES = ["unconfirmed", "form_1065", "schedule_e_joint", "other"] as const;

export async function saveReminderAction(input: TemplateInput): Promise<Done> {
  const actor = await requireNopOwner();
  try { const code = await saveTemplate(input, actor.email); refresh(); return { ok: true, message: input.code ? "Saved. Dates already on the list keep their date; later ones follow the new rule." : `Added (${code}).` }; } catch (e) { return fail(e); }
}
export async function pauseReminderAction(code: string, active: boolean): Promise<Done> {
  const actor = await requireNopOwner();
  try { await setTemplateActive(code, active, actor.email); refresh(); return { ok: true, message: active ? "Turned back on." : "Paused. No emails until you turn it back on." }; } catch (e) { return fail(e); }
}
export async function testReminderAction(code: string | null): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    const r = await sendTest(code, actor.email);
    refresh();
    return r.sent ? { ok: true, message: `Test sent to ${r.to.join(", ")}.` } : { ok: false, error: `The test did not send: ${r.error === "not-configured" ? "email is not set up on this server" : r.error}.` };
  } catch (e) { return fail(e); }
}
export async function setRecipientsAction(list: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await setRecipients(list, actor.email); refresh(); return { ok: true, message: "Saved." }; } catch (e) { return fail(e); }
}
export async function runRemindersNowAction(): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    const r = await runReminders({ trigger: `run now (${actor.email})`, force: true });
    refresh();
    const parts = [r.reminders ? `${r.reminders} reminder${r.reminders === 1 ? "" : "s"} sent in one email` : "no reminders were due", r.summary === "sent" ? "the monthly summary was sent" : null, r.emailsFailed ? `${r.emailsFailed} email${r.emailsFailed === 1 ? "" : "s"} failed` : null].filter(Boolean);
    return r.emailsFailed ? { ok: false, error: `Ran: ${parts.join("; ")}.` } : { ok: true, message: `Ran: ${parts.join("; ")}.` };
  } catch (e) { return fail(e); }
}
export async function setFilingTypeAction(type: string): Promise<Done> {
  const actor = await requireNopOwner();
  if (!(FILING_TYPES as readonly string[]).includes(type)) return { ok: false, error: "Choose a filing type." };
  try {
    await db!.transaction(async (tx) => {
      const before = rowsOf<Record<string, unknown>>(await tx.execute(sql`select federal_filing_type from nop.company where id = 1`))[0];
      await tx.execute(sql`update nop.company set federal_filing_type = ${type}, updated_at = now() where id = 1`);
      if (type !== "unconfirmed") await tx.execute(sql`update nop.task set status = 'done', done_by = ${actor.email}, done_at = now(), notes = 'Filing type set in Settings' where status = 'open' and template_code = 'CONFIRM_FILING_TYPE'`);
      await nopAudit(tx, actor.email, "update", "company", 1, before ?? null, { federal_filing_type: type });
    });
    refresh();
    return { ok: true, message: "Saved. Reminders now follow this filing type." };
  } catch (e) { return fail(e); }
}

/* ---------- company, members, contacts, bank accounts, chart of accounts ---------- */

const fail6 = (e: unknown): Done => ({ ok: false, error: e instanceof SettingsError ? e.message : `Something went wrong: ${(e as Error).message}` });
const refresh6 = () => { revalidatePath("/admin/nop/settings"); revalidatePath("/admin/nop/bookkeeping"); };

export async function saveCompanyAction(c: Company): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveCompany(c, actor.email); refresh6(); return { ok: true, message: "Saved." }; } catch (e) { return fail6(e); }
}
export async function saveMembersAction(list: Member[]): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveMembers(list, actor.email); refresh6(); return { ok: true, message: "Saved." }; } catch (e) { return fail6(e); }
}
export async function saveContactAction(c: Contact): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveContact(c, actor.email); refresh6(); revalidatePath("/admin/nop/taxes"); return { ok: true, message: c.id ? "Saved." : "Added." }; } catch (e) { return fail6(e); }
}
export async function saveBankAccountAction(b: BankAccount): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveBankAccount(b, actor.email); refresh6(); return { ok: true, message: b.id ? "Saved." : "Added." }; } catch (e) { return fail6(e); }
}
export async function saveAccountAction(a: { number: string; name: string; type: string; use: string | null; active: boolean; isNew: boolean }): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveAccount(a, actor.email); refresh6(); return { ok: true, message: a.isNew ? "Added." : "Saved." }; } catch (e) { return fail6(e); }
}
