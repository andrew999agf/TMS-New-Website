import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";

/** Settings: company details, members, contacts, bank accounts and the chart of accounts. Every change is audited. */

type Obj = Record<string, unknown>;
export class SettingsError extends Error {}
const clean = (v: unknown, max = 300) => (v == null ? null : String(v).trim().slice(0, max) || null);

/* ---------- company ---------- */

export type Company = {
  legalName: string; shortName: string | null; mailingAddress: string | null; registeredAgent: string | null; registeredOffice: string | null;
  phoneFortWorth: string | null; phoneBosque: string | null; fax: string | null; accountant: string | null; accountantEmail: string | null; accountantPhone: string | null;
  annualMeeting: string | null; fiscalYearEnd: string | null; accountingMethod: string; formationFiled: string | null; txTaxpayerLast4: string | null; state: string | null;
};

export async function company(): Promise<Company | null> {
  if (!db) return null;
  const r = rowsOf<Obj>(await db.execute(sql`select legal_name, settings from nop.company where id = 1`))[0];
  if (!r) return null;
  const s = (r.settings ?? {}) as Obj;
  const ph = (s.phones ?? {}) as Obj;
  return {
    legalName: String(r.legal_name), shortName: clean(s.short_name), mailingAddress: clean(s.mailing_address), registeredAgent: clean(s.registered_agent), registeredOffice: clean(s.registered_office),
    phoneFortWorth: clean(ph.fort_worth), phoneBosque: clean(ph.bosque), fax: clean(ph.fax), accountant: clean(s.accountant), accountantEmail: clean(s.accountant_email), accountantPhone: clean(s.accountant_phone),
    annualMeeting: clean(s.annual_meeting), fiscalYearEnd: clean(s.fiscal_year_end), accountingMethod: String(s.accounting_method ?? "cash"), formationFiled: clean(s.certificate_of_formation_filed),
    txTaxpayerLast4: clean(s.texas_taxpayer_last4), state: clean(s.state),
  };
}

export async function saveCompany(c: Company, actor: string): Promise<void> {
  if (!db) throw new SettingsError("No database.");
  if (!c.legalName?.trim()) throw new SettingsError("Enter the company's legal name.");
  if (!["cash", "accrual"].includes(c.accountingMethod)) throw new SettingsError("Choose cash or accrual.");
  if (c.accountantEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.accountantEmail)) throw new SettingsError("The accountant's email doesn't look right.");
  if (c.txTaxpayerLast4 && !/^\d{4}$/.test(c.txTaxpayerLast4)) throw new SettingsError("Enter only the last four digits of the Texas taxpayer number.");
  if (c.fiscalYearEnd && !/^\d{2}-\d{2}$/.test(c.fiscalYearEnd)) throw new SettingsError("Write the fiscal year end as MM-DD, like 12-31.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select legal_name, settings from nop.company where id = 1`))[0];
    if (!before) throw new SettingsError("Import the company's data first.");
    const s = { ...((before.settings as Obj) ?? {}) };
    Object.assign(s, {
      short_name: clean(c.shortName), mailing_address: clean(c.mailingAddress), registered_agent: clean(c.registeredAgent), registered_office: clean(c.registeredOffice),
      phones: { ...((s.phones as Obj) ?? {}), fort_worth: clean(c.phoneFortWorth), bosque: clean(c.phoneBosque), fax: clean(c.fax) },
      accountant: clean(c.accountant), accountant_email: clean(c.accountantEmail), accountant_phone: clean(c.accountantPhone), annual_meeting: clean(c.annualMeeting),
      fiscal_year_end: clean(c.fiscalYearEnd), accounting_method: c.accountingMethod, certificate_of_formation_filed: clean(c.formationFiled), texas_taxpayer_last4: clean(c.txTaxpayerLast4), state: clean(c.state),
    });
    // The Texas taxpayer number contains the EIN, so only its last four digits are kept.
    delete s.texas_franchise_tax_id;
    await tx.execute(sql`update nop.company set legal_name = ${c.legalName.trim()}, settings = ${JSON.stringify(s)}::jsonb, updated_at = now() where id = 1`);
    await nopAudit(tx, actor, "update", "company", 1, before, { legal_name: c.legalName.trim(), settings: s });
  });
}

/* ---------- members ---------- */

export type Member = { id: number | null; name: string; percent: number; roles: string[]; capital: number | null };
export async function members(): Promise<Member[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select * from nop.member order by id`)).map((m) => ({ id: Number(m.id), name: String(m.name), percent: Number(m.percent), roles: (m.roles as string[]) ?? [], capital: m.capital_contribution == null ? null : Math.round(Number(m.capital_contribution) * 100) }));
}
/** Saves the whole member list at once, so the percentages always add up to 100. */
export async function saveMembers(list: Member[], actor: string): Promise<void> {
  if (!db) throw new SettingsError("No database.");
  const rows = list.filter((m) => m.name.trim());
  if (!rows.length) throw new SettingsError("The company needs at least one member.");
  if (rows.some((m) => !Number.isFinite(m.percent) || m.percent <= 0 || m.percent > 100)) throw new SettingsError("Each member's share must be between 0 and 100%.");
  const total = Math.round(rows.reduce((t, m) => t + m.percent, 0) * 100) / 100;
  if (total !== 100) throw new SettingsError(`The shares add up to ${total}%, not 100%.`);
  if (new Set(rows.map((m) => m.name.trim().toLowerCase())).size !== rows.length) throw new SettingsError("Each member is listed once.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.member order by id`));
    const keep = rows.filter((m) => m.id != null).map((m) => Number(m.id));
    for (const b of before) if (!keep.includes(Number(b.id))) await tx.execute(sql`delete from nop.member where id = ${b.id as number}`);
    for (const m of rows) {
      const roles = `{${m.roles.map((r) => `"${r.replace(/["\\]/g, "")}"`).join(",")}}`;
      const cap = m.capital == null ? null : (m.capital / 100).toFixed(2);
      if (m.id != null) await tx.execute(sql`update nop.member set name = ${m.name.trim()}, percent = ${m.percent}, roles = ${roles}::text[], capital_contribution = ${cap} where id = ${m.id}`);
      else await tx.execute(sql`insert into nop.member (name, percent, roles, capital_contribution) values (${m.name.trim()}, ${m.percent}, ${roles}::text[], ${cap})`);
    }
    await nopAudit(tx, actor, "update", "members", null, before, rows);
  });
}

/* ---------- contacts ---------- */

export const W9_STATUSES = ["unknown", "requested", "on file", "not needed"] as const;
export type Contact = { id: number | null; name: string; role: string | null; email: string | null; phone: string | null; address: string | null; w9: string; taxIdLast4: string | null; eligible: boolean | null; notes: string | null };
export async function contacts(): Promise<Contact[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select * from nop.contact order by lower(name)`)).map((c) => ({ id: Number(c.id), name: String(c.name), role: (c.role as string) ?? null, email: (c.email as string) ?? null, phone: (c.phone as string) ?? null,
    address: (c.address as string) ?? null, w9: String(c.tax_form_status ?? "unknown"), taxIdLast4: c.tax_id_last4 ? String(c.tax_id_last4) : null, eligible: c.is_1099_eligible == null ? null : !!c.is_1099_eligible, notes: (c.notes as string) ?? null }));
}
export async function saveContact(c: Contact, actor: string): Promise<number> {
  if (!db) throw new SettingsError("No database.");
  const name = c.name.trim();
  if (name.length < 2) throw new SettingsError("Enter the contact's name.");
  if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())) throw new SettingsError("That email doesn't look right.");
  if (c.taxIdLast4 && !/^\d{4}$/.test(c.taxIdLast4)) throw new SettingsError("Enter only the last four digits of the tax ID.");
  if (!(W9_STATUSES as readonly string[]).includes(c.w9)) throw new SettingsError("Choose a W-9 status.");
  if (c.notes && /\b\d{3}-?\d{2}-?\d{4}\b|\b\d{2}-\d{7}\b/.test(c.notes)) throw new SettingsError("Notes can't hold a Social Security number or EIN. Keep only the last four digits.");
  return db.transaction(async (tx) => {
    const dupe = rowsOf(await tx.execute(sql`select 1 from nop.contact where lower(name) = lower(${name}) and id <> ${c.id ?? 0}`));
    if (dupe.length) throw new SettingsError("A contact with that name is already on the list.");
    const vals = { name, role: clean(c.role), email: clean(c.email), phone: clean(c.phone), address: clean(c.address, 500), w9: c.w9, last4: clean(c.taxIdLast4), eligible: c.eligible, notes: clean(c.notes, 2000) };
    if (c.id == null) {
      const r = rowsOf<Obj>(await tx.execute(sql`insert into nop.contact (name, role, email, phone, address, tax_form_status, tax_id_last4, is_1099_eligible, notes)
        values (${vals.name}, ${vals.role}, ${vals.email}, ${vals.phone}, ${vals.address}, ${vals.w9}, ${vals.last4}, ${vals.eligible}, ${vals.notes}) returning id`))[0];
      await nopAudit(tx, actor, "create", "contact", Number(r.id), null, vals);
      return Number(r.id);
    }
    const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.contact where id = ${c.id}`))[0];
    if (!before) throw new SettingsError("That contact is not on the list.");
    await tx.execute(sql`update nop.contact set name = ${vals.name}, role = ${vals.role}, email = ${vals.email}, phone = ${vals.phone}, address = ${vals.address}, tax_form_status = ${vals.w9},
      tax_id_last4 = ${vals.last4}, is_1099_eligible = ${vals.eligible}, notes = ${vals.notes} where id = ${c.id}`);
    await nopAudit(tx, actor, "update", "contact", c.id, before, vals);
    return c.id;
  });
}

/* ---------- bank accounts and chart of accounts ---------- */

export type BankAccount = { id: number | null; name: string; last4: string; account: string; active: boolean };
export async function bankAccounts(): Promise<BankAccount[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select * from nop.bank_account order by id`)).map((b) => ({ id: Number(b.id), name: String(b.name), last4: String(b.last4), account: String(b.account_number), active: !!b.active }));
}
export async function saveBankAccount(b: BankAccount, actor: string): Promise<void> {
  if (!db) throw new SettingsError("No database.");
  if (!b.name.trim()) throw new SettingsError("Name the account, like \"Checking ending 3137\".");
  if (!/^\d{4}$/.test(b.last4)) throw new SettingsError("Enter only the last four digits of the account number.");
  if (/\d{5,}/.test(b.name)) throw new SettingsError("Don't put the full account number in the name; the last four digits are enough.");
  await db.transaction(async (tx) => {
    const acct = rowsOf<Obj>(await tx.execute(sql`select type from nop.account where number = ${b.account}`))[0];
    if (!acct || acct.type !== "Asset") throw new SettingsError("Link it to an asset account, such as 1000 Cash.");
    const dupe = rowsOf(await tx.execute(sql`select 1 from nop.bank_account where last4 = ${b.last4} and id <> ${b.id ?? 0}`));
    if (dupe.length) throw new SettingsError("An account ending in those digits is already listed.");
    if (b.id == null) {
      await tx.execute(sql`insert into nop.bank_account (name, last4, account_number, active) values (${b.name.trim()}, ${b.last4}, ${b.account}, ${b.active})`);
      await nopAudit(tx, actor, "create", "bank_account", b.last4, null, { name: b.name.trim(), last4: b.last4, account: b.account, active: b.active });
    } else {
      const before = rowsOf<Obj>(await tx.execute(sql`select name, last4, account_number, active from nop.bank_account where id = ${b.id}`))[0];
      if (!before) throw new SettingsError("That bank account is not on the list.");
      await tx.execute(sql`update nop.bank_account set name = ${b.name.trim()}, last4 = ${b.last4}, account_number = ${b.account}, active = ${b.active} where id = ${b.id}`);
      await nopAudit(tx, actor, "update", "bank_account", b.id, before, { name: b.name.trim(), last4: b.last4, account: b.account, active: b.active });
    }
  });
}

export const ACCOUNT_TYPES = ["Asset", "Liability", "Equity", "Income", "Expense"] as const;
export type Account = { number: string; name: string; type: string; use: string | null; active: boolean; lines: number; bank: boolean };
export async function chartOfAccounts(): Promise<Account[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select a.*, (select count(*) from nop.journal_line l where l.account_number = a.number)::int as lines,
    exists (select 1 from nop.bank_account b where b.account_number = a.number and b.active) as bank from nop.account a order by a.number`))
    .map((a) => ({ number: String(a.number), name: String(a.name), type: String(a.type), use: (a.use as string) ?? null, active: !!a.active, lines: Number(a.lines), bank: !!a.bank }));
}
/** Add an account, or rename one. A number never changes; a type changes only while nothing is posted to it. */
export async function saveAccount(a: { number: string; name: string; type: string; use: string | null; active: boolean; isNew: boolean }, actor: string): Promise<void> {
  if (!db) throw new SettingsError("No database.");
  if (!/^\d{4}$/.test(a.number)) throw new SettingsError("Account numbers have four digits.");
  if (!a.name.trim()) throw new SettingsError("Name the account.");
  if (!(ACCOUNT_TYPES as readonly string[]).includes(a.type)) throw new SettingsError("Choose the account type.");
  const expected = ({ "1": "Asset", "2": "Liability", "3": "Equity", "4": "Income", "5": "Expense", "6": "Expense", "7": "Expense", "8": "Expense" } as Record<string, string>)[a.number[0]];
  if (a.isNew && expected && expected !== a.type) throw new SettingsError(`Numbers starting with ${a.number[0]} are ${expected} accounts.`);
  if (a.isNew && a.number[0] === "9") throw new SettingsError("Numbers starting with 9 are kept for uncoded lines.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select a.*, (select count(*) from nop.journal_line l where l.account_number = a.number)::int as lines from nop.account a where number = ${a.number}`))[0];
    if (a.isNew) {
      if (before) throw new SettingsError("That account number is already used.");
      await tx.execute(sql`insert into nop.account (number, name, type, use, active) values (${a.number}, ${a.name.trim()}, ${a.type}, ${clean(a.use)}, true)`);
      await nopAudit(tx, actor, "create", "account", a.number, null, { name: a.name.trim(), type: a.type, use: clean(a.use) });
      return;
    }
    if (!before) throw new SettingsError("That account is not on the list.");
    if (before.type !== a.type && Number(before.lines) > 0) throw new SettingsError("This account has entries, so its type can't change. Add a new account instead.");
    if (before.type === "Uncoded" && a.type !== "Uncoded") throw new SettingsError("The uncoded accounts keep their type.");
    if (!a.active && a.number === "1000") throw new SettingsError("Cash can't be turned off.");
    if (!a.active && rowsOf(await tx.execute(sql`select 1 from nop.bank_account where account_number = ${a.number} and active`)).length) throw new SettingsError("A bank account uses this account; turn the bank account off first.");
    const type = before.type === "Uncoded" ? "Uncoded" : a.type;
    await tx.execute(sql`update nop.account set name = ${a.name.trim()}, type = ${type}, use = ${clean(a.use)}, active = ${a.active} where number = ${a.number}`);
    await nopAudit(tx, actor, "update", "account", a.number, { name: before.name, type: before.type, use: before.use, active: before.active }, { name: a.name.trim(), type, use: clean(a.use), active: a.active });
  });
}
