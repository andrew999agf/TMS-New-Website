import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { todayCentral } from "./properties";

/**
 * Loans: the original schedule (never changed), the payments in the books
 * matched to it, the balance, holder history, recording a payment as one
 * balanced entry that splits interest and principal, and adding a loan.
 * Interest each month is the annual rate divided by 12 times the balance,
 * rounded to the cent; the last payment absorbs rounding.
 */

type Obj = Record<string, unknown>;
const ymd = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export class LoanError extends Error {}

/* ---------- the schedule ---------- */

export type ScheduleRow = { no: number; due: string; payment: number; interest: number; principal: number; balance: number };

/** Monthly payment that pays off `principal` (cents) over `months` at `rate` a year, rounded to the cent. */
export function levelPayment(principal: number, rate: number, months: number): number {
  const r = rate / 12;
  if (!months) return 0;
  if (r === 0) return Math.ceil(principal / months);
  return Math.round((principal * r) / (1 - Math.pow(1 + r, -months)));
}

/** The full schedule: interest = balance × rate ÷ 12, rounded; the last payment (at maturity or payoff) absorbs rounding. All amounts in cents. */
export function buildSchedule(input: { principal: number; rate: number; payment: number; firstPayment: string; dueDay: number; maturity: string }): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  let bal = input.principal;
  let y = Number(input.firstPayment.slice(0, 4)), m = Number(input.firstPayment.slice(5, 7));
  for (let no = 1; bal > 0 && no <= 1200; no++) {
    let due = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(input.dueDay, lastDay(y, m))).padStart(2, "0")}`;
    if (no === 1) due = input.firstPayment;
    const interest = Math.round((bal * input.rate) / 12);
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const nextDue = `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(input.dueDay, lastDay(ny, nm))).padStart(2, "0")}`;
    const last = nextDue > input.maturity || input.payment >= bal + interest;
    const payment = last ? bal + interest : input.payment;
    if (payment <= interest && !last) throw new LoanError("The payment does not cover the monthly interest, so the loan would never be paid down.");
    const principal = payment - interest;
    bal -= principal;
    rows.push({ no, due, payment, interest, principal, balance: bal });
    if (last) break;
    if (m === 12) { y++; m = 1; } else m++;
  }
  return rows;
}

/* ---------- reading loans ---------- */

export type LoanPayment = { entryId: number; date: string; total: number; interest: number; principal: number; extra: boolean; row: number | null; rows: number[] };
export type LoanRow = {
  id: number; code: string; direction: string; propertyCode: string | null; address: string | null; party: string; holder: string | null;
  rate: number; rateStatus: string; confirmed: boolean; payment: number; principal: number; noteDate: string; firstPayment: string; maturity: string;
  relatedParty: boolean; account: string | null; balance: number; payoffAtMaturity: number; nextDue: string | null; details: Obj;
};
export type LoanDetail = {
  loan: LoanRow; schedule: (ScheduleRow & { paid: LoanPayment | null; status: string })[]; payments: LoanPayment[];
  byYear: { year: number; interest: number; principal: number; scheduledInterest: number; scheduledPrincipal: number }[];
  holders: { name: string; from: string | null; to: string | null }[]; documents: { id: number; title: string; category: string }[];
  unsplit: { lineId: number; date: string; amount: number; description: string }[];
};

/** The balance-sheet account a loan lives in: set on the loan, or the account named for its property's street number. */
async function loanAccount(l: Obj): Promise<string | null> {
  const set = (l.details as Obj)?.account_number as string | undefined;
  if (set) return set;
  if (!l.property_id) return null;
  const p = rowsOf<Obj>(await db!.execute(sql`select address from nop.property where id = ${Number(l.property_id)}`))[0];
  const num = /^\d+/.exec(String(p?.address ?? ""))?.[0];
  const words = String(p?.address ?? "").split(",")[0].replace(/^\d+\s+/, "").split(/\s+/).filter((w) => w.length > 2 && !/^(street|road|st|rd)\.?$/i.test(w));
  const like = l.direction === "nop_paying" ? "2%" : "1%";
  const accts = rowsOf<Obj>(await db!.execute(sql`select number, name from nop.account where number like ${like} and name ilike 'loan%'`));
  const hit = accts.find((a) => (num && String(a.name).includes(num)) || words.some((w) => new RegExp(`\\b${w}\\b`, "i").test(String(a.name))));
  return hit ? String(hit.number) : null;
}
const interestAccount = (direction: string) => (direction === "nop_paying" ? "6300" : "4200");

async function paymentsInBooks(l: Obj, account: string | null): Promise<LoanPayment[]> {
  if (!account) return [];
  const paying = l.direction === "nop_paying";
  const ia = interestAccount(String(l.direction));
  const rows = rowsOf<Obj>(await db!.execute(sql`
    select e.id, e.entry_date, e.memo,
      sum(case when jl.account_number = ${account} then ${paying ? sql`jl.debit - jl.credit` : sql`jl.credit - jl.debit`} else 0 end) as principal,
      sum(case when jl.account_number = ${ia} and (jl.loan_id = ${Number(l.id)} or (jl.loan_id is null and jl.property_id is not distinct from ${l.property_id == null ? null : Number(l.property_id)})) then ${paying ? sql`jl.debit - jl.credit` : sql`jl.credit - jl.debit`} else 0 end) as interest
    from nop.journal_entry e join nop.journal_line jl on jl.entry_id = e.id
    where e.id in (select entry_id from nop.journal_line where account_number = ${account} and (loan_id = ${Number(l.id)} or loan_id is null))
      and e.source not in ('loan_split')
    group by e.id, e.entry_date, e.memo
    having sum(case when jl.account_number = ${account} then ${paying ? sql`jl.debit - jl.credit` : sql`jl.credit - jl.debit`} else 0 end) > 0
    order by e.entry_date, e.id`));
  // Interest split out later by a "loan_split" entry belongs to the payment it splits.
  const splits = rowsOf<Obj>(await db!.execute(sql`select source_ref, sum(case when jl.account_number = ${ia} then jl.debit + jl.credit else 0 end) as interest
    from nop.journal_entry e join nop.journal_line jl on jl.entry_id = e.id where e.source = 'loan_split' and e.source_ref like ${`loan:${l.id}:%`} group by source_ref`));
  const split = new Map(splits.map((s) => [Number(String(s.source_ref).split(":")[2]), c(s.interest)]));
  return rows.map((r) => {
    const extraInterest = split.get(Number(r.id)) ?? 0;
    const principal = c(r.principal) - extraInterest, interest = c(r.interest) + extraInterest;
    return { entryId: Number(r.id), date: ymd(r.entry_date) as string, principal, interest, total: principal + interest, extra: /extra principal/i.test(String(r.memo ?? "")), row: null, rows: [] };
  });
}

/** Match payments to schedule rows: the first by its principal (or nearest due date), then in order. Extra principal payments match no row. */
function matchPayments(schedule: ScheduleRow[], payments: LoanPayment[]): void {
  const regular = payments.filter((p) => !p.extra && p.principal > 0);
  if (!regular.length) return;
  const f = regular[0];
  let idx = schedule.findIndex((s) => Math.abs(s.principal - f.principal) <= 1 && Math.abs(Date.parse(s.due) - Date.parse(f.date)) < 75 * 86400000);
  if (idx < 0) {
    idx = schedule.findIndex((s) => s.due >= new Date(Date.parse(f.date) - 25 * 86400000).toISOString().slice(0, 10));
    if (idx < 0) return;
  }
  // One payment can cover several months (two months paid together): take rows while their principal fits.
  for (const p of regular) {
    if (idx >= schedule.length) break;
    let sum = 0;
    do { sum += schedule[idx].principal; p.rows.push(schedule[idx].no); idx++; }
    while (idx < schedule.length && sum + schedule[idx].principal <= p.principal + 1);
    p.row = p.rows[0];
  }
}

async function toLoan(l: Obj): Promise<{ loan: LoanRow; schedule: ScheduleRow[]; payments: LoanPayment[] }> {
  const account = await loanAccount(l);
  const schedule = rowsOf<Obj>(await db!.execute(sql`select no, due, payment, interest, principal, balance from nop.loan_schedule where loan_id = ${Number(l.id)} order by no`))
    .map((s) => ({ no: Number(s.no), due: ymd(s.due) as string, payment: c(s.payment), interest: c(s.interest), principal: c(s.principal), balance: c(s.balance) }));
  const payments = await paymentsInBooks(l, account);
  matchPayments(schedule, payments);
  const firstRow = payments.find((p) => p.row != null)?.row ?? null;
  const opening = firstRow != null && firstRow > 1 ? schedule[firstRow - 2].balance : c(l.principal);
  const balance = opening - payments.reduce((t, p) => t + p.principal, 0);
  const holder = rowsOf<Obj>(await db!.execute(sql`select holder_name from nop.loan_holder where loan_id = ${Number(l.id)} and to_date is null order by from_date desc nulls last limit 1`))[0];
  const prop = l.property_id ? rowsOf<Obj>(await db!.execute(sql`select code, address from nop.property where id = ${Number(l.property_id)}`))[0] : undefined;
  const today = todayCentral();
  const lastPaid = Math.max(0, ...payments.flatMap((p) => p.rows));
  const next = schedule.find((s) => s.no > lastPaid && s.due >= (lastPaid ? "0000" : today));
  const status = String(l.rate_status ?? "");
  return {
    loan: {
      id: Number(l.id), code: String(l.code), direction: String(l.direction), propertyCode: (prop?.code as string) ?? null, address: (prop?.address as string) ?? null,
      party: String(l.original_party ?? ""), holder: holder?.holder_name ? String(holder.holder_name).split(/,\s*(?=P\.?\s?O\.?\s?Box|\d)/i)[0] : null, rate: Number(l.annual_rate), rateStatus: status, confirmed: /^confirmed/i.test(status),
      payment: c(l.payment), principal: c(l.principal), noteDate: ymd(l.note_date) as string, firstPayment: ymd(l.first_payment) as string, maturity: ymd(l.maturity) as string,
      relatedParty: !!l.related_party, account, balance, payoffAtMaturity: schedule.length ? (schedule[schedule.length - 1].balance > 0 ? schedule[schedule.length - 1].balance : schedule[schedule.length - 1].payment) : 0, nextDue: next?.due ?? null, details: (l.details ?? {}) as Obj,
    },
    schedule, payments,
  };
}

export async function loans(direction: string): Promise<LoanRow[]> {
  if (!db) return [];
  const rows = rowsOf<Obj>(await db.execute(sql`select * from nop.loan where direction = ${direction} order by id`));
  const out: LoanRow[] = [];
  for (const r of rows) out.push((await toLoan(r)).loan);
  return out;
}

export async function loanDetail(code: string): Promise<LoanDetail | null> {
  if (!db) return null;
  const l = rowsOf<Obj>(await db.execute(sql`select * from nop.loan where code = ${code}`))[0];
  if (!l) return null;
  const { loan, schedule, payments } = await toLoan(l);
  const today = todayCentral();
  const firstRow = payments.find((p) => p.row != null)?.row ?? null;
  const booksStart = ymd(rowsOf<Obj>(await db.execute(sql`select min(entry_date) d from nop.journal_entry`))[0]?.d) ?? today;
  // If the books open the loan at a scheduled balance, the rows up to it are in the opening balance.
  let inOpening = 0;
  if (loan.account) {
    const ob = c(rowsOf<Obj>(await db.execute(sql`select coalesce(sum(l.credit - l.debit), 0) v from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where l.account_number = ${loan.account} and e.entry_date = ${booksStart}::date`))[0]?.v);
    const signed = loan.direction === "nop_paying" ? ob : -ob;
    inOpening = schedule.find((s) => s.balance === signed)?.no ?? 0;
  }
  const rows = schedule.map((s) => {
    const paid = payments.find((p) => p.rows.includes(s.no)) ?? null;
    let status = "";
    if (paid && paid.rows.length > 1) { const late = Math.round((Date.parse(paid.date) - Date.parse(s.due)) / 86400000); status = `${late > 0 ? `${late} days late` : "On time"}, paid with ${paid.rows.length} months together`; }
    else if (paid) { const late = Math.round((Date.parse(paid.date) - Date.parse(s.due)) / 86400000); status = late > 0 ? `${late} day${late === 1 ? "" : "s"} late` : "On time"; if (Math.abs(paid.total - s.payment) > 1) status += paid.total < s.payment ? ", partial" : ", more than due"; }
    else if (s.due < booksStart) status = "Before these books";
    else if (s.no <= inOpening) status = "In the opening balance";
    else if (firstRow != null && s.no < firstRow) status = "Not in the books";
    else if (s.due < today) status = "Missed";
    return { ...s, paid, status };
  });
  const years = new Map<number, { year: number; interest: number; principal: number; scheduledInterest: number; scheduledPrincipal: number }>();
  const yr = (y: number) => years.get(y) ?? (years.set(y, { year: y, interest: 0, principal: 0, scheduledInterest: 0, scheduledPrincipal: 0 }), years.get(y)!);
  for (const s of schedule) { const e = yr(Number(s.due.slice(0, 4))); e.scheduledInterest += s.interest; e.scheduledPrincipal += s.principal; }
  for (const p of payments) { const e = yr(Number(p.date.slice(0, 4))); e.interest += p.interest; e.principal += p.principal; }
  const holders = rowsOf<Obj>(await db.execute(sql`select holder_name, from_date, to_date from nop.loan_holder where loan_id = ${loan.id} order by from_date nulls first, id`))
    .map((h) => ({ name: String(h.holder_name), from: ymd(h.from_date), to: ymd(h.to_date) }));
  const docs = rowsOf<Obj>(await db.execute(sql`select id, title, category from nop.document where deleted_at is null and upload_state = 'ready'
    and (loan_id = ${loan.id} or (category = 'Loans' and property_id is not distinct from ${l.property_id == null ? null : Number(l.property_id)} and property_id is not null)) order by uploaded_at desc`));
  // Bank lines put wholly on the loan's account, with no interest split out yet.
  const unsplit = loan.account ? payments.filter((p) => p.interest === 0 && !p.extra).map((p) => ({ lineId: p.entryId, date: p.date, amount: p.total, description: "" })) : [];
  return {
    loan, schedule: rows, payments, byYear: [...years.values()].filter((y) => y.interest || y.principal || y.year <= Number(today.slice(0, 4)) + 1).sort((a, b) => a.year - b.year),
    holders, documents: docs.map((d) => ({ id: Number(d.id), title: String(d.title), category: String(d.category) })), unsplit,
  };
}

/* ---------- recording payments ---------- */

/** Interest owed on a payment made on `date`: balance × rate ÷ 12 for each scheduled month since the last payment. */
export async function interestDue(code: string, date: string, extra: boolean): Promise<{ interest: number; periods: number; balance: number }> {
  const d = await loanDetail(code);
  if (!d) throw new LoanError("Unknown loan.");
  if (extra) return { interest: 0, periods: 0, balance: d.loan.balance };
  const lastRow = Math.max(0, ...d.payments.flatMap((p) => p.rows));
  const startRow = lastRow || (d.schedule.find((s) => s.due >= d.loan.firstPayment)?.no ?? 1) - 1;
  const periods = Math.max(1, d.schedule.filter((s) => s.no > startRow && s.due <= date).length);
  return { interest: Math.round((d.loan.balance * d.loan.rate * periods) / 12), periods, balance: d.loan.balance };
}

/**
 * Record a payment as one balanced entry.
 *  - "bank": the payment is already in the books on the loan's account (from the bank import); this splits out the interest.
 *  - "owner": an owner paid (or received) it personally; principal and interest against owner contributions (or draws).
 */
export async function recordPayment(code: string, input: { date: string; amount: number; interest: number; extra: boolean; source: "bank" | "owner"; entryId?: number | null; note?: string }, actor: string): Promise<number> {
  if (!db) throw new LoanError("No database.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new LoanError("Choose the payment date.");
  if (!(input.amount > 0)) throw new LoanError("Enter the amount paid.");
  if (input.interest < 0 || input.interest > input.amount) throw new LoanError("Interest must be between zero and the amount paid.");
  const d = await loanDetail(code);
  if (!d || !d.loan.account) throw new LoanError("This loan has no account in the books yet.");
  const L = d.loan;
  const ia = interestAccount(L.direction);
  const principal = input.amount - input.interest;
  if (principal > L.balance + 1) throw new LoanError("That pays more than the balance owed.");
  const paying = L.direction === "nop_paying";
  const memo = `${L.party}${input.extra ? ", extra principal" : ", payment"}${input.note ? ` (${input.note.slice(0, 200)})` : ""}`;
  const propId = L.propertyCode ? Number(rowsOf<Obj>(await db.execute(sql`select id from nop.property where code = ${L.propertyCode}`))[0].id) : null;
  const dr = (n: number) => ((paying ? n : 0) / 100).toFixed(2), cr = (n: number) => ((paying ? 0 : n) / 100).toFixed(2);
  try {
    return await db.transaction(async (tx) => {
      let entryId: number;
      if (input.source === "bank") {
        const p = d.payments.find((x) => x.entryId === input.entryId);
        if (!p) throw new LoanError("Choose the bank payment to split.");
        if (p.interest > 0) throw new LoanError("That payment already has its interest split out.");
        if (input.amount !== p.total) throw new LoanError("The amount must match the bank payment.");
        if (input.interest === 0) throw new LoanError("There is no interest to split out.");
        entryId = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.journal_entry (entry_date, memo, source, source_ref, status, created_by)
          values (${p.date}, ${`${L.party}, interest split from the payment`}, 'loan_split', ${`loan:${L.id}:${p.entryId}`}, 'posted', ${actor}) returning id`))[0].id);
        await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, loan_id, coding_status, vendor) values
          (${entryId}, ${ia}, ${dr(input.interest)}, ${cr(input.interest)}, ${propId}, ${L.id}, 'clear', ${L.party}),
          (${entryId}, ${L.account}, ${cr(input.interest)}, ${dr(input.interest)}, ${propId}, ${L.id}, 'clear', ${L.party})`);
        await tx.execute(sql`update nop.journal_line set loan_id = ${L.id} where entry_id = ${p.entryId} and account_number = ${L.account}`);
      } else {
        entryId = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.journal_entry (entry_date, memo, source, source_ref, status, created_by)
          values (${input.date}, ${memo}, 'loan', ${`loan:${L.id}`}, 'posted', ${actor}) returning id`))[0].id);
        const owner = paying ? "3000" : "3100";
        if (principal > 0) await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, loan_id, coding_status, vendor, note) values
          (${entryId}, ${L.account}, ${dr(principal)}, ${cr(principal)}, ${propId}, ${L.id}, 'clear', ${L.party}, ${input.extra ? "extra principal" : null})`);
        await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, loan_id, coding_status, vendor, note) values
          (${entryId}, ${owner}, ${cr(input.amount)}, ${dr(input.amount)}, ${propId}, ${L.id}, 'clear', ${L.party}, ${paying ? "paid personally by an owner" : "received personally by an owner"})`);
        if (input.interest > 0) await tx.execute(sql`insert into nop.journal_line (entry_id, account_number, debit, credit, property_id, loan_id, coding_status, vendor) values
          (${entryId}, ${ia}, ${dr(input.interest)}, ${cr(input.interest)}, ${propId}, ${L.id}, 'clear', ${L.party})`);
      }
      await nopAudit(tx, actor, "loan_payment", "loan", code, null, { date: input.date, amount: input.amount / 100, interest: input.interest / 100, principal: principal / 100, source: input.source, extra: input.extra, entry: entryId });
      return entryId;
    });
  } catch (e) {
    if (/locked/i.test((e as Error).message)) throw new LoanError("That month is closed. Reopen it in Bookkeeping first, or date the payment in an open month.");
    throw e;
  }
}

export async function changeHolder(code: string, name: string, from: string, actor: string): Promise<void> {
  if (name.trim().length < 3) throw new LoanError("Enter the new holder's name.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new LoanError("Choose the date the note changed hands.");
  await db!.transaction(async (tx) => {
    const l = rowsOf<Obj>(await tx.execute(sql`select id from nop.loan where code = ${code}`))[0];
    if (!l) throw new LoanError("Unknown loan.");
    const cur = rowsOf<Obj>(await tx.execute(sql`select id, holder_name, from_date from nop.loan_holder where loan_id = ${Number(l.id)} and to_date is null`))[0];
    if (cur && ymd(cur.from_date) && from <= (ymd(cur.from_date) as string)) throw new LoanError("The new holder's date must be after the current holder's.");
    if (cur) await tx.execute(sql`update nop.loan_holder set to_date = ${from} where id = ${Number(cur.id)}`);
    await tx.execute(sql`insert into nop.loan_holder (loan_id, holder_name, from_date) values (${Number(l.id)}, ${name.trim()}, ${from})`);
    await tx.execute(sql`update nop.loan set details = details || ${JSON.stringify({ current_holder: name.trim() })}::jsonb where id = ${Number(l.id)}`);
    await nopAudit(tx, actor, "change_holder", "loan", code, cur ? { holder: cur.holder_name } : null, { holder: name.trim(), from });
  });
}

export async function confirmTerms(code: string, note: string, actor: string): Promise<void> {
  if (note.trim().length < 5) throw new LoanError("Say what confirms the terms (for example, the lender's signed letter).");
  await db!.transaction(async (tx) => {
    const l = rowsOf<Obj>(await tx.execute(sql`select rate_status from nop.loan where code = ${code}`))[0];
    if (!l) throw new LoanError("Unknown loan.");
    await tx.execute(sql`update nop.loan set rate_status = ${`confirmed: ${note.trim().slice(0, 300)}`} where code = ${code}`);
    await nopAudit(tx, actor, "confirm_terms", "loan", code, { rate_status: l.rate_status }, { rate_status: `confirmed: ${note.trim()}` });
  });
}

/* ---------- adding a loan ---------- */

export type NewLoan = { direction: "nop_paying" | "nop_collecting"; party: string; propertyCode: string | null; noteDate: string; principal: number; rate: number; payment: number; amortizationMonths: number | null; firstPayment: string; maturity: string; relatedParty: boolean; rateStatus: string };

export function validateNewLoan(n: NewLoan): ScheduleRow[] {
  if (n.party.trim().length < 3) throw new LoanError(n.direction === "nop_paying" ? "Enter the lender." : "Enter the borrower.");
  for (const [k, v] of [["note date", n.noteDate], ["first payment date", n.firstPayment], ["maturity date", n.maturity]] as const) if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new LoanError(`Enter the ${k}.`);
  if (!(n.principal > 0)) throw new LoanError("Enter the amount borrowed.");
  if (!(n.rate >= 0 && n.rate < 1)) throw new LoanError("Enter the yearly rate as a percent, for example 6.5.");
  if (n.firstPayment < n.noteDate) throw new LoanError("The first payment is before the note date.");
  if (n.maturity < n.firstPayment) throw new LoanError("The maturity date is before the first payment.");
  const payment = n.payment > 0 ? n.payment : n.amortizationMonths ? levelPayment(n.principal, n.rate, n.amortizationMonths) : 0;
  if (!payment) throw new LoanError("Enter the monthly payment, or the months it is spread over.");
  return buildSchedule({ principal: n.principal, rate: n.rate, payment, firstPayment: n.firstPayment, dueDay: Number(n.firstPayment.slice(8, 10)), maturity: n.maturity });
}

export async function addLoan(n: NewLoan, actor: string): Promise<string> {
  if (!db) throw new LoanError("No database.");
  const schedule = validateNewLoan(n);
  const payment = schedule[0].payment;
  return db.transaction(async (tx) => {
    const prop = n.propertyCode ? rowsOf<Obj>(await tx.execute(sql`select id, address from nop.property where code = ${n.propertyCode}`))[0] : undefined;
    const label = (prop ? String(prop.address).split(",")[0] : n.party).replace(/\s+/g, " ");
    // Its own account: a liability for money NOP owes, an asset for money owed to NOP.
    const paying = n.direction === "nop_paying";
    const existing = rowsOf<Obj>(await tx.execute(sql`select number from nop.account where number like ${paying ? "25%" : "13%"} order by number desc limit 1`))[0];
    const number = String(existing ? Number(existing.number) + 10 : paying ? 2500 : 1300);
    await tx.execute(sql`insert into nop.account (number, name, type, use) values (${number}, ${paying ? `Loan on ${label}` : `Loan to ${n.party.trim()}`}, ${paying ? "Liability" : "Asset"}, ${paying ? "Principal owed" : "Principal owed to the company"}) on conflict do nothing`);
    if (!paying) await tx.execute(sql`insert into nop.account (number, name, type, use) values ('4200', 'Interest income', 'Income', 'Interest on loans the company made') on conflict do nothing`);
    const base = `LOAN-${label.replace(/^\d+\s+/, "").split(/\s+/)[0].replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "NEW"}`;
    const k = Number(rowsOf<Obj>(await tx.execute(sql`select count(*)::int n from nop.loan where code like ${base + "%"}`))[0]?.n ?? 0);
    const code = k ? `${base}-${k + 1}` : base;
    const contactId = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.contact (name, role) values (${n.party.trim()}, ${paying ? "lender" : "borrower"}) on conflict (name) do update set name = excluded.name returning id`))[0].id);
    const id = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.loan (code, direction, property_id, counterparty_id, original_party, note_date, principal, annual_rate, rate_status, payment, first_payment, due_day, amortization_months, maturity, related_party, details)
      values (${code}, ${n.direction}, ${prop ? Number(prop.id) : null}, ${contactId}, ${n.party.trim()}, ${n.noteDate}, ${(n.principal / 100).toFixed(2)}, ${n.rate.toFixed(6)}, ${n.rateStatus || "confirmed from the note"}, ${(payment / 100).toFixed(2)}, ${n.firstPayment}, ${Number(n.firstPayment.slice(8, 10))}, ${n.amortizationMonths}, ${n.maturity}, ${n.relatedParty},
        ${JSON.stringify({ account_number: number, current_holder: n.party.trim() })}::jsonb) returning id`))[0].id);
    for (const s of schedule) await tx.execute(sql`insert into nop.loan_schedule (loan_id, no, due, payment, interest, principal, balance) values (${id}, ${s.no}, ${s.due}, ${(s.payment / 100).toFixed(2)}, ${(s.interest / 100).toFixed(2)}, ${(s.principal / 100).toFixed(2)}, ${(s.balance / 100).toFixed(2)})`);
    await tx.execute(sql`insert into nop.loan_holder (loan_id, contact_id, holder_name, from_date) values (${id}, ${contactId}, ${n.party.trim()}, ${n.noteDate})`);
    await nopAudit(tx, actor, "create", "loan", code, null, { ...n, principal: n.principal / 100, payment: payment / 100, account: number, rows: schedule.length });
    return code;
  });
}

/* ---------- yearly letters ---------- */

export async function yearSummary(code: string, year: number) {
  const d = await loanDetail(code);
  if (!d) throw new LoanError("Unknown loan.");
  const pays = d.payments.filter((p) => p.date.startsWith(String(year)));
  const later = d.payments.filter((p) => p.date > `${year}-12-31`).reduce((t, p) => t + p.principal, 0);
  return { loan: d.loan, year, payments: pays, interest: pays.reduce((t, p) => t + p.interest, 0), principal: pays.reduce((t, p) => t + p.principal, 0), balanceAtYearEnd: d.loan.balance + later };
}
