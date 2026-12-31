import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { propertyCards, todayCentral } from "./properties";

/**
 * The Overview: what needs attention, the next due dates, and this month's
 * money. Reminder dates come from the package's reminder calendar
 * (nop.task_template); each occurrence becomes a nop.task row when it is
 * within 45 days, so "Done" is recorded once per month or year.
 */

type Obj = Record<string, unknown>;
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T12:00:00Z`);
const addDays = (s: string, n: number) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function nextBusinessDay(s: string): string {
  const d = utc(s);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Every occurrence of a rule from its first date through `until`. */
export function occurrences(rule: string, firstDue: string, until: string): { due: string; period: string }[] {
  const out: { due: string; period: string }[] = [];
  const r = rule.toLowerCase();
  const roll = /next business day/.test(r);
  const first = utc(firstDue);
  let m: RegExpExecArray | null;
  if ((m = /^once\b/.exec(r))) return firstDue <= until ? [{ due: firstDue, period: "once" }] : [];
  if ((m = /^monthly day (\d+)/.exec(r))) {
    const day = Number(m[1]);
    for (let y = first.getUTCFullYear(), mo = first.getUTCMonth() + 1; ; mo === 12 ? (y++, mo = 1) : mo++) {
      const due = `${y}-${String(mo).padStart(2, "0")}-${String(Math.min(day, lastDay(y, mo))).padStart(2, "0")}`;
      if (due > until) break;
      if (due >= firstDue) out.push({ due: roll ? nextBusinessDay(due) : due, period: due.slice(0, 7) });
    }
    return out;
  }
  if ((m = /^yearly (\d{2})-(\d{2})/.exec(r))) {
    for (let y = first.getUTCFullYear(); ; y++) {
      const base = `${y}-${m[1]}-${m[2]}`;
      const due = y === first.getUTCFullYear() ? firstDue : roll ? nextBusinessDay(base) : base;
      if (due > until) break;
      out.push({ due, period: String(y) });
    }
    return out;
  }
  return firstDue <= until ? [{ due: firstDue, period: "once" }] : [];
}

function applies(rule: string, company: Obj | undefined): boolean {
  if (!rule || rule === "always") return true;
  const m = /^company\.(\w+)\s*==\s*'([^']*)'$/.exec(rule.trim());
  if (m && company) return String(company[m[1]] ?? "") === m[2];
  return false; // conditions on data the portal does not keep yet (for example an owner's extension) stay off
}

/** Create the task rows for reminders due within the next 45 days (idempotent). */
export async function syncTasks(): Promise<void> {
  if (!db) return;
  const until = addDays(todayCentral(), 45);
  const company = rowsOf<Obj>(await db.execute(sql`select * from nop.company order by id limit 1`))[0];
  const templates = rowsOf<Obj>(await db.execute(sql`select code, title, due_rule, first_due, applies_if, steps from nop.task_template where active and first_due is not null`));
  for (const t of templates) {
    if (!applies(String(t.applies_if ?? "always"), company)) continue;
    for (const o of occurrences(String(t.due_rule), ymd(t.first_due), until)) {
      await db.execute(sql`insert into nop.task (template_code, title, due, period_key, steps)
        values (${t.code as string}, ${t.title as string}, ${o.due}, ${o.period}, ${JSON.stringify(t.steps ?? [])}::jsonb)
        on conflict (template_code, period_key) do nothing`);
    }
  }
}

export type TaskRow = { id: number; title: string; due: string; steps: string[]; overdue: boolean };

export async function completeTask(id: number, actor: string): Promise<void> {
  if (!db) throw new Error("No database.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task set status = 'done', done_by = ${actor}, done_at = now() where id = ${id} and status = 'open' returning id, title, due`))[0];
    if (!r) throw new Error("That item is already done.");
    await nopAudit(tx, actor, "done", "task", id, { status: "open" }, { status: "done", title: r.title, due: ymd(r.due) });
  });
}

export type Attention = { level: "bad" | "warn"; text: string; href: string };
export type Overview = {
  today: string; monthLabel: string;
  attention: Attention[];
  next: TaskRow[];
  cash: number;
  rent: { expected: number; received: number; rows: { label: string; expected: number; received: number }[] };
  loans: { label: string; due: string; payment: number; paid: boolean }[];
  ytd: { year: number; net: number; income: number; expenses: number };
};

export async function overview(): Promise<Overview> {
  if (!db) throw new Error("No database.");
  await syncTasks();
  const today = todayCentral();
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(lastDay(Number(today.slice(0, 4)), Number(today.slice(5, 7)))).padStart(2, "0")}`;
  const year = Number(today.slice(0, 4));
  const attention: Attention[] = [];

  const tasks = rowsOf<Obj>(await db.execute(sql`select id, title, due, steps from nop.task where status = 'open' and (snoozed_until is null or snoozed_until <= ${today}) order by due, id`));
  const toRow = (t: Obj): TaskRow => ({ id: Number(t.id), title: String(t.title), due: ymd(t.due), steps: Array.isArray(t.steps) ? (t.steps as unknown[]).map(String) : [], overdue: ymd(t.due) < today });
  const overdue = tasks.filter((t) => ymd(t.due) < today).map(toRow);
  for (const t of overdue) attention.push({ level: "bad", text: `Overdue since ${t.due}: ${t.title}`, href: "#nop-next" });

  // Rent: active leases where NOP collects.
  const leases = rowsOf<Obj>(await db.execute(sql`
    select l.id, l.code, l.base_rent, l.nnn_estimate, l.property_id, p.address,
      (select coalesce(sum(jl.credit - jl.debit), 0) from nop.journal_line jl join nop.journal_entry e on e.id = jl.entry_id
        where jl.account_number = '4000' and (jl.lease_id = l.id or (jl.lease_id is null and jl.property_id = l.property_id))
        and e.entry_date between ${monthStart} and ${monthEnd}) as received
    from nop.lease l join nop.property p on p.id = l.property_id
    where l.direction = 'nop_collecting' and l.status in ('active', 'month_to_month') and (l.starts_on is null or l.starts_on <= ${monthEnd}) and (l.ends_on is null or l.ends_on >= ${monthStart})`));
  const rentRows = leases.map((l) => ({ label: String(l.address).split(",")[0], expected: c(l.base_rent) + c(l.nnn_estimate), received: c(l.received) }));
  if (Number(today.slice(8, 10)) > 5) for (const r of rentRows) if (r.received < r.expected) attention.push({ level: "bad", text: `Rent for ${r.label} not in yet this month (${(r.received / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} of ${(r.expected / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })})`, href: "/admin/nop/bookkeeping?v=ledger" });

  // Uncoded bank lines.
  const asks = Number(rowsOf<Obj>(await db.execute(sql`select count(*)::int n from nop.journal_line where coding_status = 'ask'`))[0]?.n ?? 0);
  if (asks) attention.push({ level: "warn", text: `${asks} bank line${asks === 1 ? "" : "s"} waiting for an account`, href: "/admin/nop/bookkeeping?v=review" });

  // Insurance, and leases or loans ending within 90 days.
  const cards = await propertyCards();
  for (const p of cards.filter((x) => x.status === "owned")) {
    const short = p.address.split(",")[0];
    if (p.insurance.state !== "active") attention.push({ level: "bad", text: p.insurance.state === "expired" ? `Insurance on ${short} ended ${p.insurance.endsOn}` : `No insurance policy on file for ${short}`, href: `/admin/nop/properties/${p.code}` });
    else if (p.insurance.endsOn && p.insurance.endsOn <= addDays(today, 45)) attention.push({ level: "warn", text: `Insurance on ${short} renews ${p.insurance.endsOn}`, href: `/admin/nop/properties/${p.code}` });
  }
  const soon = addDays(today, 90);
  const ending = rowsOf<Obj>(await db.execute(sql`select l.code, l.ends_on, p.address from nop.lease l join nop.property p on p.id = l.property_id where l.status in ('active','month_to_month') and l.ends_on between ${today} and ${soon}`));
  for (const l of ending) attention.push({ level: "warn", text: `Lease at ${String(l.address).split(",")[0]} ends ${ymd(l.ends_on)}`, href: `/admin/nop/leases/${l.code}` });
  const maturing = rowsOf<Obj>(await db.execute(sql`select l.code, l.maturity, p.address from nop.loan l left join nop.property p on p.id = l.property_id where l.maturity between ${today} and ${soon}`));
  for (const l of maturing) attention.push({ level: "warn", text: `Loan on ${String(l.address ?? l.code).split(",")[0]} comes due ${ymd(l.maturity)}`, href: `/admin/nop/loans/${l.code}` });

  // Open questions marked "now".
  const urgent = Number(rowsOf<Obj>(await db.execute(sql`select count(*)::int n from nop.open_item where status = 'open' and priority = 'now'`))[0]?.n ?? 0);
  if (urgent) attention.push({ level: "warn", text: `${urgent} open question${urgent === 1 ? "" : "s"} marked “now”`, href: "#nop-open" });

  // Loan payments due this month, and whether a payment posted.
  const loanRows = rowsOf<Obj>(await db.execute(sql`
    select l.id, l.code, p.address, s.due, s.payment,
      (select coalesce(sum(jl.debit), 0) from nop.journal_line jl join nop.journal_entry e on e.id = jl.entry_id
        where e.entry_date between ${monthStart} and ${monthEnd}
        and (jl.loan_id = l.id or (jl.account_number in ('2500','2510','6300') and jl.property_id = l.property_id))) as paid
    from nop.loan l join nop.loan_schedule s on s.loan_id = l.id left join nop.property p on p.id = l.property_id
    where l.direction = 'nop_paying' and s.due between ${monthStart} and ${monthEnd} order by s.due`));
  const loans = loanRows.map((l) => ({ label: String(l.address ?? l.code).split(",")[0], due: ymd(l.due), payment: c(l.payment), paid: c(l.paid) >= c(l.payment) - 100 }));

  const cash = c(rowsOf<Obj>(await db.execute(sql`select coalesce(sum(debit - credit), 0) v from nop.journal_line where account_number = '1000'`))[0]?.v);
  const pl = rowsOf<Obj>(await db.execute(sql`
    select coalesce(sum(case when a.type = 'Income' then jl.credit - jl.debit end), 0) income, coalesce(sum(case when a.type = 'Expense' then jl.debit - jl.credit end), 0) expenses
    from nop.journal_line jl join nop.journal_entry e on e.id = jl.entry_id join nop.account a on a.number = jl.account_number
    where e.entry_date between ${`${year}-01-01`} and ${today}`))[0] ?? {};

  return {
    today, monthLabel: utc(monthStart).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    attention, next: tasks.filter((t) => ymd(t.due) >= today).slice(0, 5).map(toRow),
    cash,
    rent: { expected: rentRows.reduce((t, r) => t + r.expected, 0), received: rentRows.reduce((t, r) => t + r.received, 0), rows: rentRows },
    loans,
    ytd: { year, income: c(pl.income), expenses: c(pl.expenses), net: c(pl.income) - c(pl.expenses) },
  };
}
