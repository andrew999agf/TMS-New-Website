import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf, type Runner } from "./audit";
import { compareTotals, seedTotals, type Check } from "./totals";

/**
 * Loads the company's data from the portal package's seed files (01 to 13).
 *
 * The files are uploaded by an owner from NOP → Settings; they are never
 * stored in the website's code. Everything happens in one transaction: if
 * any control total from 08-control-totals.json differs, by even a cent,
 * the whole import is undone and the differences are reported. Nothing is
 * adjusted to make the numbers fit.
 *
 * Running it again adds nothing: every row has a natural key (a property's
 * code, a loan's code, a journal entry's source_ref, …) and existing rows are
 * left exactly as they are.
 */
export const SEED_FILES = [
  "01-company", "02-properties", "03-loans", "04-leases", "05-insurance", "06-chart-of-accounts", "07-ledger-2026",
  "08-control-totals", "09-contacts", "10-prospects", "11-open-items", "12-reminder-calendar", "13-tax-rules-2027",
] as const;
export type SeedName = (typeof SEED_FILES)[number];
export type SeedSet = Record<SeedName, unknown>;

export class ImportMismatch extends Error {
  constructor(public checks: Check[]) { super("The imported numbers do not match the control totals."); }
}

type J = Record<string, unknown>;
const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const omit = (o: J, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
/** A Postgres text[] / int[] built from a JSON list (a bare JS array would be spread into separate parameters). */
const textArr = (v: unknown) => sql`array(select jsonb_array_elements_text(${JSON.stringify(Array.isArray(v) ? v.map(String) : [])}::jsonb))::text[]`;
const intArr = (v: unknown) => sql`array(select (jsonb_array_elements_text(${JSON.stringify(Array.isArray(v) ? v.map(Number) : [0])}::jsonb))::int)::int[]`;

/** Insert, or leave an existing row alone; returns 1 if a row was added. */
async function ins(run: Runner, q: ReturnType<typeof sql>): Promise<number> {
  return rowsOf(await run.execute(q)).length;
}
async function idOf(run: Runner, q: ReturnType<typeof sql>): Promise<number | null> {
  const r = rowsOf<{ id: number }>(await run.execute(q))[0];
  return r ? Number(r.id) : null;
}

export function validateSeeds(files: Partial<Record<string, unknown>>): string[] {
  const missing = SEED_FILES.filter((f) => files[f] == null);
  const problems = missing.map((f) => `Missing seed/${f}.json`);
  const ledger = files["07-ledger-2026"];
  if (ledger != null && !Array.isArray(ledger)) problems.push("seed/07-ledger-2026.json is not a list of rows");
  return problems;
}

export type ImportResult = { inserted: Record<string, number>; checks: Check[] };

export async function importSeeds(seeds: SeedSet, actor: string): Promise<ImportResult> {
  if (!db) throw new Error("The database is not configured.");
  const inserted: Record<string, number> = {};
  const add = (k: string, v: number) => { inserted[k] = (inserted[k] ?? 0) + v; };
  let checks: Check[] = [];

  await db.transaction(async (tx) => {
    // ---- 01 company and members
    const co = seeds["01-company"] as J;
    const coSettings = omit(co, ["legal_name", "ein", "members", "federal_filing_type", "reminder_email"]);
    add("company", await ins(tx, sql`insert into nop.company (id, legal_name, settings, federal_filing_type, reminder_email)
      values (1, ${String(co.legal_name)}, ${JSON.stringify(coSettings)}::jsonb, ${String(co.federal_filing_type ?? "unconfirmed")}, ${String(co.reminder_email ?? "max@texaslawsmith.com")})
      on conflict (id) do nothing returning id`));
    for (const m of (co.members as J[]) ?? []) {
      add("members", await ins(tx, sql`insert into nop.member (name, percent, roles, capital_contribution)
        values (${String(m.name)}, ${num(m.percent) ?? 0}, ${textArr(m.roles)}, ${num(m.capital_contribution)})
        on conflict (name) do nothing returning id`));
    }

    // ---- 06 chart of accounts, and the bank account behind 1000
    for (const a of seeds["06-chart-of-accounts"] as J[]) {
      add("accounts", await ins(tx, sql`insert into nop.account (number, name, type, use) values (${String(a.number)}, ${String(a.name)}, ${String(a.type)}, ${str(a.use)})
        on conflict (number) do nothing returning number`));
    }
    add("bank accounts", await ins(tx, sql`insert into nop.bank_account (name, last4, account_number) values ('Checking ending 3137', '3137', '1000')
      on conflict (last4) do nothing returning id`));
    const bankId = await idOf(tx, sql`select id from nop.bank_account where last4 = '3137'`);

    // ---- 09 contacts
    const contactId = async (name: unknown, role?: string): Promise<number | null> => {
      const nm = String(name ?? "").trim();
      if (!nm) return null;
      const exact = await idOf(tx, sql`select id from nop.contact where name = ${nm}`);
      if (exact) return exact;
      // "Edwin S. Nichols, Jr., PO Box 326, …" is the same person as "Edwin S. Nichols, Jr."
      const prefix = await idOf(tx, sql`select id from nop.contact where ${nm} like name || ',%' order by length(name) desc limit 1`);
      if (prefix) return prefix;
      add("contacts", await ins(tx, sql`insert into nop.contact (name, role) values (${nm}, ${role ?? null}) on conflict (name) do nothing returning id`));
      return idOf(tx, sql`select id from nop.contact where name = ${nm}`);
    };
    for (const c of seeds["09-contacts"] as J[]) {
      add("contacts", await ins(tx, sql`insert into nop.contact (name, role, notes) values (${String(c.name)}, ${str(c.role)}, ${str(c.notes) || null})
        on conflict (name) do nothing returning id`));
    }

    // ---- 02 properties, values and spaces
    const propId = new Map<string, number>();
    for (const p of seeds["02-properties"] as J[]) {
      const code = String(p.code);
      const details = omit(p, ["code", "address", "county", "type", "status", "purchase_price", "values", "flags", "spaces"]);
      add("properties", await ins(tx, sql`insert into nop.property (code, address, county, type, status, acquired_on, purchase_price, details, flags)
        values (${code}, ${String(p.address)}, ${str(p.county)}, ${String(p.type)}, ${String(p.status)}, ${date(p.deed_date) ?? date(p.closing_date)}::date,
          ${num(p.purchase_price)}, ${JSON.stringify(details)}::jsonb, ${textArr(p.flags)})
        on conflict (code) do nothing returning id`));
      const id = (await idOf(tx, sql`select id from nop.property where code = ${code}`))!;
      propId.set(code, id);
      const byYear = new Map<number, J>();
      for (const [k, v] of Object.entries((p.values as J) ?? {})) {
        const m = /^(\d{4})_(notice|final_total|final_land|final_improvements)$/.exec(k);
        if (!m) continue;
        const y = Number(m[1]);
        byYear.set(y, { ...(byYear.get(y) ?? {}), [m[2]]: v });
      }
      for (const [y, v] of byYear) {
        add("property values", await ins(tx, sql`insert into nop.property_value (property_id, tax_year, notice_value, final_total, final_land, final_improvements)
          values (${id}, ${y}, ${num(v.notice)}, ${num(v.final_total)}, ${num(v.final_land)}, ${num(v.final_improvements)})
          on conflict (property_id, tax_year) do nothing returning id`));
      }
      for (const s of (p.spaces as J[]) ?? []) {
        add("spaces", await ins(tx, sql`insert into nop.property_space (property_id, letter, name, sqft, use, details)
          values (${id}, ${str(s.id)}, ${String(s.name)}, ${num(s.sqft)}, ${str(s.use)}, ${JSON.stringify(omit(s, ["id", "name", "sqft", "use"]))}::jsonb)
          on conflict (property_id, letter) do nothing returning id`));
      }
    }
    const pid = (code: unknown) => (code == null ? null : propId.get(String(code)) ?? null);

    // ---- 03 loans, holders and the original schedules
    const loans = seeds["03-loans"] as Record<string, J[]>;
    const loanId = new Map<string, number>();
    for (const direction of ["nop_paying", "nop_collecting"] as const) {
      for (const l of loans[direction] ?? []) {
        const code = String(l.code);
        const counterparty = await contactId(l.current_holder ?? l.borrower ?? l.original_lender, direction === "nop_paying" ? "Lender" : "Borrower");
        const first = date(l.first_payment)!;
        const details = omit(l, ["code", "property", "original_lender", "note_date", "principal", "rate", "rate_status", "payment", "first_payment", "amortization_months", "maturity", "related_party", "schedule", "holder_history"]);
        add("loans", await ins(tx, sql`insert into nop.loan (code, direction, property_id, counterparty_id, original_party, note_date, principal, annual_rate, rate_status, payment, first_payment, due_day, amortization_months, maturity, related_party, details)
          values (${code}, ${direction}, ${pid(l.property)}, ${counterparty}, ${str(l.original_lender ?? l.original_borrower)}, ${date(l.note_date)}::date, ${num(l.principal)}, ${num(l.rate)},
            ${String(l.rate_status ?? "unconfirmed")}, ${num(l.payment)}, ${first}::date, ${Number(first.slice(8, 10))}, ${num(l.amortization_months)}, ${date(l.maturity)}::date,
            ${l.related_party === true}, ${JSON.stringify(details)}::jsonb)
          on conflict (code) do nothing returning id`));
        const id = (await idOf(tx, sql`select id from nop.loan where code = ${code}`))!;
        loanId.set(code, id);
        const history = (l.holder_history as J[]) ?? [{ holder: l.current_holder ?? l.original_lender, from: l.note_date, to: null }];
        for (const h of history) {
          const holder = String(h.holder ?? "").trim();
          if (!holder) continue;
          add("loan holders", await ins(tx, sql`insert into nop.loan_holder (loan_id, contact_id, holder_name, from_date, to_date, details)
            values (${id}, ${await contactId(holder)}, ${holder}, ${date(h.from)}::date, ${date(h.to)}::date, ${JSON.stringify(omit(h, ["holder", "from", "to"]))}::jsonb)
            on conflict (loan_id, holder_name) do nothing returning id`));
        }
        for (const s of (l.schedule as J[]) ?? []) {
          add("loan schedule rows", await ins(tx, sql`insert into nop.loan_schedule (loan_id, no, due, payment, interest, principal, balance)
            values (${id}, ${Number(s.no)}, ${date(s.due)}::date, ${num(s.payment)}, ${num(s.interest)}, ${num(s.principal)}, ${num(s.balance)})
            on conflict (loan_id, no) do nothing returning no`));
        }
      }
    }

    // ---- 04 leases (statuses like "draft_unsigned" or "unconfirmed: …" keep their wording in details)
    const leaseStatus = (v: unknown) => {
      const s = String(v ?? "").toLowerCase();
      for (const k of ["month_to_month", "active", "draft", "ended", "unconfirmed"]) if (s.startsWith(k)) return k;
      return "unconfirmed";
    };
    const rentType = (v: unknown) => (["gross", "modified_gross", "triple_net"].includes(String(v)) ? String(v) : "other");
    const leases = seeds["04-leases"] as Record<string, J[]>;
    for (const [direction, party] of [["nop_collecting", "tenant"], ["nop_paying", "landlord"]] as const) {
      for (const l of leases[direction] ?? []) {
        const code = String(l.code);
        const details = { ...omit(l, ["code", "property", "related_party", "rent", "rent_type", "nnn_estimate", "due_day", "start", "end", "market_support", party]), status_as_given: l.status, [party]: l[party] };
        add("leases", await ins(tx, sql`insert into nop.lease (code, direction, property_id, counterparty_id, status, rent_type, base_rent, nnn_estimate, due_day, starts_on, ends_on, related_party, market_support, details)
          values (${code}, ${direction}, ${pid(l.property)}, ${await contactId(l[party], direction === "nop_collecting" ? "Tenant" : "Landlord")}, ${leaseStatus(l.status)}, ${rentType(l.rent_type)},
            ${num(l.rent) ?? 0}, ${num(l.nnn_estimate) ?? 0}, ${num(l.due_day) ?? 1}, ${date(l.start)}::date, ${date(l.end)}::date, ${l.related_party === true},
            ${JSON.stringify(l.market_support ?? [])}::jsonb, ${JSON.stringify(details)}::jsonb)
          on conflict (code) do nothing returning id`));
      }
    }
    for (const s of leases.subleases_for_information ?? []) {
      const id = pid(s.building);
      if (id == null) continue;
      await tx.execute(sql`update nop.property_space set details = details || ${JSON.stringify({ sublease: omit(s, ["building", "space"]) })}::jsonb
        where property_id = ${id} and letter = ${String(s.space)} and not (details ? 'sublease')`);
    }

    // ---- 05 insurance (a row with no insurer is kept: it is the "no policy" record)
    for (const p of seeds["05-insurance"] as J[]) {
      add("insurance policies", await ins(tx, sql`insert into nop.insurance_policy (property_id, insurer, agent, policy_number, starts_on, ends_on, premium, status, details)
        values (${pid(p.property)}, ${str(p.insurer)}, ${str(p.agent)}, ${str(p.policy)}, ${date(p.start)}::date, ${date(p.end)}::date, ${num(p.premium)}, ${str(p.status)},
          ${JSON.stringify(omit(p, ["property", "insurer", "agent", "policy", "start", "end", "premium", "status"]))}::jsonb)
        on conflict do nothing returning id`));
    }

    // ---- 07 the 2026 ledger: one journal entry per entry number; cash entries get a line on 1000 and a bank transaction
    const rows = seeds["07-ledger-2026"] as J[];
    const byEntry = new Map<number, J[]>();
    for (const r of rows) byEntry.set(Number(r.entry), [...(byEntry.get(Number(r.entry)) ?? []), r]);
    const cents = (v: unknown) => Math.round(Number(v) * 100);
    for (const [entry, lines] of [...byEntry.entries()].sort((a, b) => a[0] - b[0])) {
      const ref = `seed2026:entry:${entry}`;
      const exists = await idOf(tx, sql`select id from nop.journal_entry where source_ref = ${ref}`);
      if (exists) continue;
      const first = lines[0];
      const isCash = lines.some((l) => l.is_cash === true);
      const net = lines.reduce((s, l) => s + cents(l.amount), 0); // credit-positive; for cash entries this is the money in (+) or out (-)
      let bankTxnId: number | null = null;
      if (isCash) {
        const last = lines[lines.length - 1];
        const desc = String(last.bank_description ?? first.bank_description ?? "");
        const fp = createHash("sha256").update([bankId, String(first.date), (net / 100).toFixed(2), desc, last.bank_balance ?? ""].join("|")).digest("hex");
        bankTxnId = await idOf(tx, sql`insert into nop.bank_txn (bank_account_id, posted_on, type, description, amount, balance, fingerprint, occurrence)
          values (${bankId}, ${String(first.date)}::date, ${str(first.bank_type)}, ${desc}, ${(net / 100).toFixed(2)}, ${num(last.bank_balance)}, ${fp}, 1)
          on conflict (bank_account_id, fingerprint, occurrence) do update set posted_on = excluded.posted_on returning id`);
        add("bank transactions", 1);
      }
      const memo = lines.map((l) => String(l.vendor ?? "")).filter(Boolean).join("; ").slice(0, 500);
      const entryId = (await idOf(tx, sql`insert into nop.journal_entry (entry_date, memo, source, source_ref, bank_txn_id, created_by)
        values (${String(first.date)}::date, ${memo}, 'seed-2026', ${ref}, ${bankTxnId}, ${actor}) returning id`))!;
      add("journal entries", 1);
      for (const l of lines) {
        const c = cents(l.amount);
        await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, coding_status, vendor, note)
          values (${entryId}, ${String(l.account)}, ${(c < 0 ? -c / 100 : 0).toFixed(2)}, ${(c > 0 ? c / 100 : 0).toFixed(2)}, ${pid(l.property)},
            ${String(l.status ?? "clear")}, ${str(l.vendor)}, ${str(l.note) || null})`);
        add("journal lines", 1);
      }
      if (isCash && net !== 0) {
        await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, coding_status, vendor, note)
          values (${entryId}, '1000', ${(net > 0 ? net / 100 : 0).toFixed(2)}, ${(net < 0 ? -net / 100 : 0).toFixed(2)}, 'clear', ${str(first.vendor)}, 'Cash, account ending 3137')`);
        add("journal lines", 1);
      }
    }

    // ---- 10 prospects, 11 open items, 12 reminders, 13 tax rules
    for (const p of seeds["10-prospects"] as J[]) {
      add("prospects", await ins(tx, sql`insert into nop.prospect (group_name, address, status, cad, figures, notes)
        values (${str(p.group)}, ${String(p.address)}, ${String(p.status ?? "new")}, ${str(p.cad)}, ${JSON.stringify(omit(p, ["group", "address", "status", "cad", "note"]))}::jsonb, ${str(p.note)})
        on conflict (address) do nothing returning id`));
    }
    for (const o of seeds["11-open-items"] as J[]) {
      add("open questions", await ins(tx, sql`insert into nop.open_item (item, owner, priority) values (${String(o.item)}, ${str(o.owner)}, ${str(o.priority)})
        on conflict (item) do nothing returning id`));
    }
    for (const r of seeds["12-reminder-calendar"] as J[]) {
      add("reminders", await ins(tx, sql`insert into nop.task_template (code, title, category, due_rule, first_due, applies_if, remind_days_before, overdue_every_days, steps, source, note, recipients)
        values (${String(r.code)}, ${String(r.title)}, ${String(r.category ?? "other")}, ${String(r.due_rule)}, ${date(r.first_due)}::date, ${String(r.applies_if ?? "always")},
          ${intArr(r.remind_days_before)}, ${num(r.overdue_every_days) ?? 3}, ${JSON.stringify(r.steps ?? [])}::jsonb,
          ${str(r.source)}, ${str(r.note)}, ${textArr(r.recipients)})
        on conflict (code) do nothing returning code`));
    }
    const tr = seeds["13-tax-rules-2027"] as J;
    add("tax rule sets", await ins(tx, sql`insert into nop.tax_rule_set (tax_year, version, payload, status, checked_on, approved_by)
      values (${Number(tr.tax_year)}, 1, ${JSON.stringify(tr)}::jsonb, ${tr.approved_by ? "approved" : "proposed"}, ${date(tr.checked_on) ?? "2026-12-31"}::date, ${str(tr.approved_by)})
      on conflict (tax_year, version) do nothing returning id`));

    // ---- check every control total, to the cent; any difference undoes the whole import
    const control = seeds["08-control-totals"] as J;
    const loanBal = (code: string) => {
      const l = (loans.nop_paying ?? []).find((x) => x.code === code);
      return l ? Number(l.balance_2026_12_31) : undefined;
    };
    checks = compareTotals(await seedTotals(tx), control, { middlebrook: loanBal("LOAN-MIDDLEBROOK"), nichols: loanBal("LOAN-NICHOLS") });
    const rowCount = Number(control.ledger_rows ?? 0);
    if (rowCount) checks.push({ label: "Ledger rows in the file", expected: rowCount, actual: rows.length, ok: rowCount === rows.length, money: false });
    if (checks.some((c) => !c.ok)) throw new ImportMismatch(checks);

    await nopAudit(tx, actor, "import", "seed", "2026", null, { inserted });
    await tx.execute(sql`insert into nop.import_run (actor, source, result, inserted, checks) values (${actor}, 'portal package seed 01-13', 'matched', ${JSON.stringify(inserted)}::jsonb, ${JSON.stringify(checks)}::jsonb)`);
  });
  return { inserted, checks };
}

/** Record a failed attempt (outside the undone transaction) so it shows in the history. */
export async function recordFailedImport(actor: string, reason: string, checks: Check[]): Promise<void> {
  if (!db) return;
  await db.execute(sql`insert into nop.import_run (actor, source, result, checks) values (${actor}, 'portal package seed 01-13', ${("undone: " + reason).slice(0, 500)}, ${JSON.stringify(checks)}::jsonb)`).catch(() => {});
}
