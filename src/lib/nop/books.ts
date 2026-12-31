import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf, type Runner } from "./audit";
import { bankFingerprint, isOwnerTransfer, normDesc, parseBankCsv, vendorKey, vendorName, type BankRow } from "./bank";

/**
 * NOP bookkeeping: bank CSV import (preview, duplicates, pending items),
 * coding suggestions, review, splits, the ledger, monthly close, reversing
 * entries, and the mileage log.
 *
 * Every bank line becomes one journal entry with a line on cash (1000) and one
 * or more coded lines. A line marked "Ask" sits on an Uncoded account, so it
 * stays out of profit until it is coded.
 */
export class BooksError extends Error {}
export type CodingStatus = "clear" | "likely" | "guess" | "ask";
export type Suggestion = { account: string; accountName: string; propertyCode: string | null; status: CodingStatus; reason: string };
export type PreviewStatus = "new" | "duplicate" | "possible" | "pending-posted" | "locked";
export type PreviewRow = BankRow & { status: PreviewStatus; occurrence: number; matchId: number | null; vendor: string; suggestion: Suggestion; why: string };

const r2 = (cents: number) => (cents / 100).toFixed(2);
const toCents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

async function bankAccount(run: Runner, last4: string): Promise<{ id: number; account: string }> {
  const r = rowsOf<{ id: number; account_number: string }>(await run.execute(sql`select id, account_number from nop.bank_account where last4 = ${last4} and active`))[0];
  if (!r) throw new BooksError(`No bank account ending ${last4} is set up.`);
  return { id: Number(r.id), account: r.account_number };
}
async function lockedMonths(run: Runner): Promise<Set<string>> {
  return new Set(rowsOf<{ month: unknown }>(await run.execute(sql`select month from nop.period where status = 'locked'`)).map((r) => ymd(r.month)));
}
async function accountNames(run: Runner): Promise<Map<string, { name: string; type: string }>> {
  return new Map(rowsOf<{ number: string; name: string; type: string }>(await run.execute(sql`select number, name, type from nop.account`)).map((a) => [a.number, { name: a.name, type: a.type }]));
}

/** Everything needed to suggest an account: saved rules, and what similar bank lines were coded as before. */
async function codingContext(run: Runner) {
  const rules = rowsOf<{ id: number; priority: number; pattern: string; account_number: string; property_code: string | null; auto_post: boolean }>(await run.execute(sql`
    select r.id, r.priority, r.pattern, r.account_number, p.code as property_code, r.auto_post from nop.coding_rule r left join nop.property p on p.id = r.property_id order by r.priority, r.id`));
  const past = rowsOf<{ description: string; account: string; property_code: string | null; status: string }>(await run.execute(sql`
    select t.description, l.account_number as account, p.code as property_code, l.coding_status as status
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.bank_txn t on t.id = e.bank_txn_id
    join nop.account a on a.number = l.account_number left join nop.property p on p.id = l.property_id
    where l.account_number <> '1000' and a.type <> 'Uncoded' and l.coding_status in ('clear', 'likely')`));
  const byVendor = new Map<string, Map<string, number>>();
  for (const p of past) {
    const k = vendorKey(p.description);
    if (!k) continue;
    const m = byVendor.get(k) ?? new Map<string, number>();
    const key = `${p.account}|${p.property_code ?? ""}`;
    m.set(key, (m.get(key) ?? 0) + 1);
    byVendor.set(k, m);
  }
  return { rules, byVendor, names: await accountNames(run) };
}

export function suggestFor(row: { description: string; cents: number }, ctx: Awaited<ReturnType<typeof codingContext>>): Suggestion {
  const name = (a: string) => ctx.names.get(a)?.name ?? a;
  const s = (account: string, propertyCode: string | null, status: CodingStatus, reason: string): Suggestion => ({ account, accountName: name(account), propertyCode, status, reason });
  if (isOwnerTransfer(row.description)) {
    return row.cents > 0
      ? s("3000", null, "clear", "Money moved in from an owner's personal account: an owner contribution, not income.")
      : s("3100", null, "clear", "Money moved out to an owner's personal account: an owner draw, not an expense.");
  }
  const d = normDesc(row.description);
  for (const r of ctx.rules) {
    if (r.pattern && d.includes(normDesc(r.pattern))) {
      return s(r.account_number, r.property_code, r.auto_post ? "clear" : "likely", `Your rule: the description contains "${r.pattern}".`);
    }
  }
  // A check number or a plain "Deposit" says nothing about who the money is for,
  // so earlier lines like it are no guide: those always ask.
  const k = vendorKey(row.description);
  const generic = !k || /^(CK|CHECK|DEPOSIT|ATM|ATM WITHDRAWAL|WITHDRAWAL|TRANSFER|INTERNET TRANSFER|ONLINE TRANSFER|MOBILE DEPOSIT)$/.test(k) || /^(CK|CHECK)\b/.test(d);
  const seen = generic ? undefined : ctx.byVendor.get(k);
  if (seen && seen.size) {
    const sorted = [...seen.entries()].sort((a, b) => b[1] - a[1]);
    const [best, n] = sorted[0];
    const total = sorted.reduce((t, x) => t + x[1], 0);
    const [account, prop] = best.split("|");
    const status: CodingStatus = n >= 2 && n === total ? "likely" : "guess";
    return s(account, prop || null, status, `${n} of ${total} earlier "${k}" line${total === 1 ? " was" : "s were"} coded to ${name(account)}${prop ? ` for ${prop}` : ""}.`);
  }
  const uncoded = row.cents > 0 ? "9000" : /^(CK|CHECK)\b/.test(d) ? "9100" : "9200";
  return s(uncoded, null, "ask", "No rule or earlier line matches. Choose an account.");
}

/** Read a bank CSV and say, for every line, what would happen if it were imported. Nothing is saved. */
export async function previewBankImport(text: string, last4 = "3137"): Promise<{ rows: PreviewRow[]; errors: string[] }> {
  if (!db) throw new BooksError("The database is not configured.");
  const { rows, errors } = parseBankCsv(text);
  const bank = await bankAccount(db, last4);
  const locked = await lockedMonths(db);
  const ctx = await codingContext(db);
  const existing = rowsOf<{ id: number; posted_on: unknown; description: string; amount: string; balance: string | null; fingerprint: string; pending: boolean }>(await db.execute(sql`
    select id, posted_on, description, amount, balance, fingerprint, pending from nop.bank_txn where bank_account_id = ${bank.id}`));
  const fpCount = new Map<string, number>();
  for (const e of existing) fpCount.set(e.fingerprint, (fpCount.get(e.fingerprint) ?? 0) + 1);
  const seenInFile = new Map<string, number>();
  const usedPending = new Set<number>();
  const out: PreviewRow[] = [];
  for (const r of rows) {
    const fp = bankFingerprint(bank.id, r.date, r.cents, r.description, r.balanceCents);
    const occurrence = (seenInFile.get(fp) ?? 0) + 1;
    seenInFile.set(fp, occurrence);
    const base = { ...r, occurrence, matchId: null as number | null, vendor: vendorName(r.description), suggestion: suggestFor(r, ctx) };
    if (occurrence <= (fpCount.get(fp) ?? 0)) { out.push({ ...base, status: "duplicate", why: "Already imported." }); continue; }
    const sameDay = existing.find((e) => ymd(e.posted_on) === r.date && toCents(e.amount) === r.cents && normDesc(e.description) === normDesc(r.description));
    if (sameDay) { out.push({ ...base, status: "possible", matchId: Number(sameDay.id), why: "Same date, amount and description as a line already here, but a different running balance. Is it a second, real charge?" }); continue; }
    if (!r.pending) {
      const pend = existing.find((e) => e.pending && !usedPending.has(Number(e.id)) && toCents(e.amount) === r.cents && Math.abs(Date.parse(ymd(e.posted_on)) - Date.parse(r.date)) <= 10 * 86_400_000);
      if (pend) { usedPending.add(Number(pend.id)); out.push({ ...base, status: "pending-posted", matchId: Number(pend.id), why: `This is the pending item from ${ymd(pend.posted_on)} now posted; the record will be updated, not added again.` }); continue; }
    }
    if (locked.has(monthOf(r.date))) { out.push({ ...base, status: "locked", why: "That month is closed. Unlock it first, or the line is skipped." }); continue; }
    out.push({ ...base, status: "new", why: r.pending ? "New (still pending at the bank)." : "New." });
  }
  return { rows: out, errors };
}

export type ImportSummary = { added: number; duplicates: number; updated: number; skipped: number; possibleAdded: number };

/** Save a previewed bank CSV. The preview is worked out again here; the browser only says which "possible duplicate" lines to keep. */
export async function commitBankImport(text: string, fileName: string, includePossible: number[], actor: string, last4 = "3137"): Promise<ImportSummary> {
  if (!db) throw new BooksError("The database is not configured.");
  const { rows } = await previewBankImport(text, last4);
  const bank = await bankAccount(db, last4);
  const keep = new Set(includePossible);
  const sum: ImportSummary = { added: 0, duplicates: 0, updated: 0, skipped: 0, possibleAdded: 0 };
  await db.transaction(async (tx) => {
    const importId = rowsOf<{ id: number }>(await tx.execute(sql`insert into nop.bank_import (actor, file_name, rows) values (${actor}, ${fileName.slice(0, 200)}, ${rows.length}) returning id`))[0].id;
    for (const r of rows) {
      if (r.status === "duplicate") {
        sum.duplicates++;
        if (r.pending) await tx.execute(sql`update nop.bank_txn set pending = true where bank_account_id = ${bank.id} and fingerprint = ${bankFingerprint(bank.id, r.date, r.cents, r.description, r.balanceCents)} and not pending`);
        continue;
      }
      if (r.status === "locked" || (r.status === "possible" && !keep.has(r.line))) { sum.skipped++; continue; }
      if (r.status === "pending-posted") {
        const before = rowsOf(await tx.execute(sql`select posted_on, description, balance from nop.bank_txn where id = ${r.matchId}`))[0];
        await tx.execute(sql`update nop.bank_txn set posted_on = ${r.date}::date, type = ${r.type}, description = ${r.description}, balance = ${r.balanceCents == null ? null : r2(r.balanceCents)},
          pending = false, fingerprint = ${bankFingerprint(bank.id, r.date, r.cents, r.description, r.balanceCents)}, import_id = ${importId} where id = ${r.matchId}`);
        // Move its entry to the posted date too, unless either month is closed (then it stays where it was booked).
        const locked = await lockedMonths(tx);
        if (!locked.has(monthOf(r.date)) && !locked.has(monthOf(ymd(before?.posted_on)))) {
          await tx.execute(sql`update nop.journal_entry set entry_date = ${r.date}::date where bank_txn_id = ${r.matchId}`);
        }
        await nopAudit(tx, actor, "update", "bank_txn", r.matchId, before, { posted_on: r.date, description: r.description, pending: false });
        sum.updated++;
        continue;
      }
      const fp = bankFingerprint(bank.id, r.date, r.cents, r.description, r.balanceCents);
      const occ = rowsOf<{ n: number }>(await tx.execute(sql`select coalesce(max(occurrence), 0)::int + 1 as n from nop.bank_txn where bank_account_id = ${bank.id} and fingerprint = ${fp}`))[0].n;
      const txnId = rowsOf<{ id: number }>(await tx.execute(sql`insert into nop.bank_txn (bank_account_id, posted_on, type, description, amount, balance, pending, fingerprint, occurrence, import_id)
        values (${bank.id}, ${r.date}::date, ${r.type}, ${r.description}, ${r2(r.cents)}, ${r.balanceCents == null ? null : r2(r.balanceCents)}, ${r.pending}, ${fp}, ${occ}, ${importId}) returning id`))[0].id;
      const entryId = rowsOf<{ id: number }>(await tx.execute(sql`insert into nop.journal_entry (entry_date, memo, source, source_ref, bank_txn_id, created_by)
        values (${r.date}::date, ${r.vendor}, 'bank', ${`bank:${txnId}`}, ${txnId}, ${actor}) returning id`))[0].id;
      const amt = Math.abs(r.cents);
      const propId = r.suggestion.propertyCode ? rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${r.suggestion.propertyCode}`))[0]?.id ?? null : null;
      await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, coding_status, vendor, note)
        values (${entryId}, ${bank.account}, ${r.cents > 0 ? r2(amt) : "0"}, ${r.cents < 0 ? r2(amt) : "0"}, 'clear', ${r.vendor}, ${"Bank"})`);
      await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, coding_status, vendor, note)
        values (${entryId}, ${r.suggestion.account}, ${r.cents < 0 ? r2(amt) : "0"}, ${r.cents > 0 ? r2(amt) : "0"}, ${propId}, ${r.suggestion.status}, ${r.vendor}, ${r.suggestion.reason})`);
      sum.added++;
      if (r.status === "possible") sum.possibleAdded++;
    }
    await tx.execute(sql`update nop.bank_import set added = ${sum.added}, duplicates = ${sum.duplicates}, updated = ${sum.updated}, skipped = ${sum.skipped} where id = ${importId}`);
    await nopAudit(tx, actor, "import", "bank_csv", importId, null, { file: fileName, ...sum });
  });
  return sum;
}

/* ------------------------------ review and coding ------------------------------ */

export type ReviewLine = { lineId: number; entryId: number; entryCents: number; fromBank: boolean; date: string; description: string; vendor: string; cents: number; account: string; accountName: string; accountType: string; propertyCode: string | null; status: CodingStatus; reason: string; locked: boolean; receipts: number; lines: number };

export async function ledgerLines(filter: { status?: CodingStatus[]; account?: string; propertyCode?: string; vendor?: string; from?: string; to?: string } = {}): Promise<ReviewLine[]> {
  if (!db) return [];
  const locked = await lockedMonths(db);
  const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`
    select l.id as line_id, e.id as entry_id, e.entry_date, coalesce(t.description, e.memo) as description, l.vendor, l.debit, l.credit, l.account_number, a.name, a.type, p.code as property_code,
      l.coding_status, l.note, (select count(*) from nop.document d where d.journal_entry_id = e.id and d.deleted_at is null and d.upload_state = 'ready')::int as receipts,
      (select count(*) from nop.journal_line x where x.entry_id = e.id and x.account_number <> '1000')::int as lines,
      (select coalesce(sum(x.credit - x.debit), 0) from nop.journal_line x where x.entry_id = e.id and x.account_number <> '1000') as entry_amount, e.bank_txn_id
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    left join nop.property p on p.id = l.property_id left join nop.bank_txn t on t.id = e.bank_txn_id
    where l.account_number <> '1000'
      ${filter.status?.length ? sql`and l.coding_status in (${sql.join(filter.status.map((s) => sql`${s}`), sql`, `)})` : sql``}
      ${filter.account ? sql`and l.account_number = ${filter.account}` : sql``}
      ${filter.propertyCode ? sql`and p.code = ${filter.propertyCode}` : sql``}
      ${filter.vendor ? sql`and (l.vendor ilike ${"%" + filter.vendor + "%"} or t.description ilike ${"%" + filter.vendor + "%"})` : sql``}
      ${filter.from ? sql`and e.entry_date >= ${filter.from}::date` : sql``}
      ${filter.to ? sql`and e.entry_date <= ${filter.to}::date` : sql``}
    order by e.entry_date desc, e.id desc, l.id limit 3000`));
  return rows.map((r) => ({
    lineId: Number(r.line_id), entryId: Number(r.entry_id), entryCents: toCents(r.entry_amount), fromBank: r.bank_txn_id != null, date: ymd(r.entry_date), description: String(r.description ?? ""), vendor: String(r.vendor ?? ""),
    cents: toCents(r.credit) - toCents(r.debit), account: String(r.account_number), accountName: String(r.name), accountType: String(r.type),
    propertyCode: (r.property_code as string) ?? null, status: r.coding_status as CodingStatus, reason: String(r.note ?? ""), locked: locked.has(monthOf(ymd(r.entry_date))),
    receipts: Number(r.receipts), lines: Number(r.lines),
  }));
}

async function lineInOpenMonth(run: Runner, lineId: number): Promise<{ entryId: number; date: string; before: Record<string, unknown> }> {
  const r = rowsOf<Record<string, unknown>>(await run.execute(sql`
    select l.entry_id, e.entry_date, l.account_number, l.property_id, l.coding_status from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where l.id = ${lineId}`))[0];
  if (!r) throw new BooksError("That line no longer exists.");
  const date = ymd(r.entry_date);
  if ((await lockedMonths(run)).has(monthOf(date))) throw new BooksError(`${date.slice(0, 7)} is closed. Unlock it, or fix it with a reversing entry.`);
  if (r.account_number === "1000") throw new BooksError("The cash line itself cannot be recoded.");
  return { entryId: Number(r.entry_id), date, before: { account: r.account_number, property_id: r.property_id, status: r.coding_status } };
}

/** Code one or more lines to an account (and property). Optionally save a rule for this vendor. */
export async function recodeLines(lineIds: number[], account: string, propertyCode: string | null, actor: string, rulePattern?: string): Promise<number> {
  if (!db) throw new BooksError("The database is not configured.");
  const names = await accountNames(db);
  const acct = names.get(account);
  if (!acct || account === "1000") throw new BooksError("Choose an account.");
  let n = 0;
  await db.transaction(async (tx) => {
    const propId = propertyCode ? rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${propertyCode}`))[0]?.id ?? null : null;
    const status: CodingStatus = acct.type === "Uncoded" ? "ask" : "clear";
    for (const id of lineIds) {
      const { before } = await lineInOpenMonth(tx, id);
      await tx.execute(sql`update nop.journal_line set account_number = ${account}, property_id = ${propId}, coding_status = ${status}, note = ${`Coded by ${actor}`} where id = ${id}`);
      await nopAudit(tx, actor, "recode", "journal_line", id, before, { account, property: propertyCode, status });
      n++;
    }
    if (rulePattern && rulePattern.trim()) {
      await tx.execute(sql`insert into nop.coding_rule (pattern, account_number, property_id) values (${rulePattern.trim().toUpperCase().slice(0, 120)}, ${account}, ${propId})`);
      await nopAudit(tx, actor, "create", "coding_rule", null, null, { pattern: rulePattern.trim(), account, property: propertyCode });
    }
  });
  return n;
}

/** Accept the suggested coding on many lines at once. Lines still marked Ask are left alone: they need an account. */
export async function acceptLines(lineIds: number[], actor: string): Promise<{ accepted: number; skipped: number }> {
  if (!db) throw new BooksError("The database is not configured.");
  let accepted = 0, skipped = 0;
  await db.transaction(async (tx) => {
    for (const id of lineIds) {
      const r = rowsOf<{ coding_status: string; type: string }>(await tx.execute(sql`select l.coding_status, a.type from nop.journal_line l join nop.account a on a.number = l.account_number where l.id = ${id}`))[0];
      if (!r || r.coding_status === "ask" || r.type === "Uncoded" || r.coding_status === "clear") { skipped++; continue; }
      const { before } = await lineInOpenMonth(tx, id);
      await tx.execute(sql`update nop.journal_line set coding_status = 'clear' where id = ${id}`);
      await nopAudit(tx, actor, "accept", "journal_line", id, before, { status: "clear" });
      accepted++;
    }
  });
  return { accepted, skipped };
}

export type SplitPart = { account: string; propertyCode: string | null; cents: number; note?: string };

/**
 * Split one bank line into several lines (a closing, a loan payment's interest
 * and principal). Each part's amount is its share of the bank amount, with the
 * same sign: money out is negative; a part that brings money in (a loan at a
 * closing) is positive. The parts must add up to the bank amount exactly.
 */
export async function splitEntry(entryId: number, parts: SplitPart[], actor: string): Promise<void> {
  if (!db) throw new BooksError("The database is not configured.");
  if (parts.length < 1) throw new BooksError("Add at least one line.");
  const names = await accountNames(db);
  await db.transaction(async (tx) => {
    const e = rowsOf<Record<string, unknown>>(await tx.execute(sql`select e.entry_date, t.amount from nop.journal_entry e join nop.bank_txn t on t.id = e.bank_txn_id where e.id = ${entryId} and e.status = 'posted'`))[0];
    if (!e) throw new BooksError("Only a bank line can be split.");
    const date = ymd(e.entry_date);
    if ((await lockedMonths(tx)).has(monthOf(date))) throw new BooksError(`${date.slice(0, 7)} is closed. Unlock it first.`);
    const bankCents = toCents(e.amount);
    const total = parts.reduce((s, p) => s + Math.round(p.cents), 0);
    if (total !== bankCents) throw new BooksError(`The lines add up to ${r2(total)}, but the bank amount is ${r2(bankCents)}.`);
    const before = rowsOf(await tx.execute(sql`select account_number, debit, credit, property_id, coding_status from nop.journal_line where entry_id = ${entryId} and account_number <> '1000' order by id`));
    await tx.execute(sql`delete from nop.journal_line where entry_id = ${entryId} and account_number <> '1000'`);
    for (const p of parts) {
      const a = names.get(p.account);
      if (!a || p.account === "1000") throw new BooksError("Every line needs an account.");
      const c = Math.round(p.cents);
      if (c === 0) throw new BooksError("A line cannot be zero.");
      const propId = p.propertyCode ? rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${p.propertyCode}`))[0]?.id ?? null : null;
      await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, coding_status, vendor, note)
        values (${entryId}, ${p.account}, ${c < 0 ? r2(-c) : "0"}, ${c > 0 ? r2(c) : "0"}, ${propId}, ${a.type === "Uncoded" ? "ask" : "clear"},
          (select vendor from nop.journal_line where entry_id = ${entryId} and account_number = '1000' limit 1), ${p.note?.slice(0, 300) || `Split by ${actor}`})`);
    }
    await nopAudit(tx, actor, "split", "journal_entry", entryId, { lines: before }, { lines: parts });
  });
}

/* ------------------------------ monthly close ------------------------------ */

export type MonthRow = { month: string; bankLines: number; ask: number; guess: number; likely: number; bankBalance: number | null; ledgerCash: number; matches: boolean | null; locked: boolean; lockedBy: string | null; lockedAt: string | null; unlockReason: string | null };

export async function monthRows(): Promise<MonthRow[]> {
  if (!db) return [];
  const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`
    with months as (select distinct date_trunc('month', entry_date)::date as m from nop.journal_entry where status = 'posted' and bank_txn_id is not null)
    select m as month,
      (select count(*) from nop.bank_txn t where date_trunc('month', t.posted_on)::date = m)::int as bank_lines,
      (select count(*) from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where date_trunc('month', e.entry_date)::date = m and l.coding_status = 'ask')::int as ask,
      (select count(*) from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where date_trunc('month', e.entry_date)::date = m and l.coding_status = 'guess')::int as guess,
      (select count(*) from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where date_trunc('month', e.entry_date)::date = m and l.coding_status = 'likely')::int as likely,
      (select t.balance from nop.bank_txn t where t.posted_on < (m + interval '1 month')::date and t.balance is not null order by t.posted_on desc, t.id desc limit 1) as bank_balance,
      (select coalesce(sum(l.debit - l.credit), 0) from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted'
        where l.account_number = '1000' and e.entry_date < (m + interval '1 month')::date) as ledger_cash,
      p.status, p.locked_by, p.locked_at, p.unlock_reason
    from months left join nop.period p on p.month = months.m order by m desc`));
  return rows.map((r) => {
    const bank = r.bank_balance == null ? null : toCents(r.bank_balance);
    const ledger = toCents(r.ledger_cash);
    return {
      month: ymd(r.month), bankLines: Number(r.bank_lines), ask: Number(r.ask), guess: Number(r.guess), likely: Number(r.likely),
      bankBalance: bank, ledgerCash: ledger, matches: bank == null ? null : bank === ledger, locked: r.status === "locked",
      lockedBy: (r.locked_by as string) ?? null, lockedAt: r.locked_at ? new Date(r.locked_at as string).toISOString() : null, unlockReason: (r.unlock_reason as string) ?? null,
    };
  });
}

/** Close (lock) a month: every bank line coded (none marked Ask) and the bank balance matches the books. */
export async function lockMonth(month: string, actor: string): Promise<void> {
  if (!db) throw new BooksError("The database is not configured.");
  if (!/^\d{4}-\d{2}-01$/.test(month)) throw new BooksError("Unknown month.");
  const m = (await monthRows()).find((x) => x.month === month);
  if (!m) throw new BooksError("There is nothing in that month to close.");
  const problems: string[] = [];
  if (m.ask) problems.push(`${m.ask} line${m.ask === 1 ? " is" : "s are"} still marked Ask`);
  if (m.matches === false) problems.push(`the bank's balance (${r2(m.bankBalance!)}) does not match the books (${r2(m.ledgerCash)})`);
  if (problems.length) throw new BooksError(`Not closed: ${problems.join(", and ")}.`);
  await db.execute(sql`insert into nop.period (month, status, locked_by, locked_at) values (${month}::date, 'locked', ${actor}, now())
    on conflict (month) do update set status = 'locked', locked_by = excluded.locked_by, locked_at = now()`);
  await nopAudit(db, actor, "lock", "period", month, { status: "open" }, { status: "locked" });
}

export async function unlockMonth(month: string, reason: string, actor: string): Promise<void> {
  if (!db) throw new BooksError("The database is not configured.");
  const why = String(reason ?? "").trim();
  if (why.length < 5) throw new BooksError("Say why the month is being reopened.");
  await db.execute(sql`update nop.period set status = 'open', unlock_reason = ${why.slice(0, 500)} where month = ${month}::date`);
  await nopAudit(db, actor, "unlock", "period", month, { status: "locked" }, { status: "open", reason: why });
}

/**
 * Fix a line in a closed month the right way: leave the closed month alone and
 * add a correcting entry in an open month that moves the amount from the old
 * account (and property) to the new one. Cash is not touched, so the bank
 * still matches.
 */
export async function reclassLine(lineId: number, account: string, propertyCode: string | null, date: string, actor: string): Promise<number> {
  if (!db) throw new BooksError("The database is not configured.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BooksError("Choose the date for the correcting entry.");
  const locked = await lockedMonths(db);
  if (locked.has(monthOf(date))) throw new BooksError("The correcting entry has to go in an open month.");
  const names = await accountNames(db);
  if (!names.get(account) || account === "1000") throw new BooksError("Choose the correct account.");
  const l = rowsOf<Record<string, unknown>>(await db.execute(sql`select l.entry_id, l.account_number, l.debit, l.credit, l.property_id, l.vendor, p.code as property_code
    from nop.journal_line l left join nop.property p on p.id = l.property_id where l.id = ${lineId}`))[0];
  if (!l) throw new BooksError("That line no longer exists.");
  if (l.account_number === "1000") throw new BooksError("The cash line itself cannot be moved.");
  if (l.account_number === account && (l.property_code ?? null) === (propertyCode || null)) throw new BooksError("That is already where the line is.");
  let newId = 0;
  await db.transaction(async (tx) => {
    const propId = propertyCode ? rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${propertyCode}`))[0]?.id ?? null : null;
    newId = Number(rowsOf<{ id: number }>(await tx.execute(sql`insert into nop.journal_entry (entry_date, memo, source, reverses_id, created_by)
      values (${date}::date, ${`Correction of entry ${l.entry_id as number}`}, 'correction', ${l.entry_id as number}, ${actor}) returning id`))[0].id);
    // Take it off the old account: the opposite side of the original line.
    await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, coding_status, vendor, note)
      values (${newId}, ${l.account_number as string}, ${l.credit as string}, ${l.debit as string}, ${l.property_id as number | null}, 'clear', ${l.vendor as string | null}, ${`Moved off by correction`})`);
    // Put it on the right one: the same side as the original line.
    await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, coding_status, vendor, note)
      values (${newId}, ${account}, ${l.debit as string}, ${l.credit as string}, ${propId}, ${names.get(account)!.type === "Uncoded" ? "ask" : "clear"}, ${l.vendor as string | null}, ${`Corrected by ${actor}`})`);
    await nopAudit(tx, actor, "correct", "journal_line", lineId, { account: l.account_number, property: l.property_code }, { account, property: propertyCode, correcting_entry: newId, date });
  });
  return newId;
}

/* ------------------------------ coding rules ------------------------------ */

export async function codingRules() {
  if (!db) return [];
  return rowsOf<{ id: number; pattern: string; account_number: string; name: string; property_code: string | null; auto_post: boolean }>(await db.execute(sql`
    select r.id, r.pattern, r.account_number, a.name, p.code as property_code, r.auto_post from nop.coding_rule r join nop.account a on a.number = r.account_number
    left join nop.property p on p.id = r.property_id order by r.priority, r.id`)).map((r) => ({ ...r, id: Number(r.id) }));
}

/* ------------------------------ mileage ------------------------------ */

export const MILEAGE_COMPANIES = ["NOP", "TMS Law", "Personal"] as const;
export type Trip = { id: number; date: string; miles: number; place: string; purpose: string; company: string; vehicle: string | null; notes: string | null };

export async function trips(): Promise<Trip[]> {
  if (!db) return [];
  return rowsOf<Record<string, unknown>>(await db.execute(sql`select id, trip_date, miles, place, purpose, company, vehicle, notes from nop.mileage order by trip_date desc, id desc limit 5000`))
    .map((r) => ({ id: Number(r.id), date: ymd(r.trip_date), miles: Number(r.miles), place: String(r.place), purpose: String(r.purpose), company: String(r.company), vehicle: (r.vehicle as string) ?? null, notes: (r.notes as string) ?? null }));
}
export async function addTrip(t: Omit<Trip, "id">, actor: string): Promise<void> {
  if (!db) throw new BooksError("The database is not configured.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) throw new BooksError("Enter the date.");
  if (!(t.miles > 0) || t.miles > 5000) throw new BooksError("Enter the miles.");
  if (!t.place.trim() || !t.purpose.trim()) throw new BooksError("Enter where you went and why.");
  if (!(MILEAGE_COMPANIES as readonly string[]).includes(t.company)) throw new BooksError("Choose the company.");
  const id = rowsOf<{ id: number }>(await db.execute(sql`insert into nop.mileage (trip_date, miles, place, purpose, company, vehicle, notes, created_by)
    values (${t.date}::date, ${t.miles}, ${t.place.trim().slice(0, 200)}, ${t.purpose.trim().slice(0, 300)}, ${t.company}, ${t.vehicle?.trim() || null}, ${t.notes?.trim() || null}, ${actor}) returning id`))[0].id;
  await nopAudit(db, actor, "create", "mileage", id, null, t);
}
export async function deleteTrip(id: number, actor: string): Promise<void> {
  if (!db) throw new BooksError("The database is not configured.");
  const before = rowsOf(await db.execute(sql`select trip_date, miles, place, purpose, company from nop.mileage where id = ${id}`))[0];
  await db.execute(sql`delete from nop.mileage where id = ${id}`);
  await nopAudit(db, actor, "delete", "mileage", id, before ?? null, null);
}

/* ------------------------------ lists for the forms ------------------------------ */

export async function pickLists(): Promise<{ accounts: { number: string; name: string; type: string }[]; properties: { code: string; name: string }[] }> {
  if (!db) return { accounts: [], properties: [] };
  const accounts = rowsOf<{ number: string; name: string; type: string }>(await db.execute(sql`select number, name, type from nop.account where active and number <> '1000' order by number`));
  const properties = rowsOf<{ code: string; name: string }>(await db.execute(sql`select code, address as name from nop.property where status <> 'prospect' order by id`));
  return { accounts, properties };
}

export async function importHistory() {
  if (!db) return [];
  return rowsOf<Record<string, unknown>>(await db.execute(sql`select id, at, actor, file_name, rows, added, duplicates, updated, skipped from nop.bank_import order by id desc limit 50`))
    .map((r) => ({ id: Number(r.id), at: new Date(r.at as string).toISOString(), actor: String(r.actor), file: String(r.file_name ?? ""), rows: Number(r.rows), added: Number(r.added), duplicates: Number(r.duplicates), updated: Number(r.updated), skipped: Number(r.skipped) }));
}
