import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { todayCentral } from "./properties";

/**
 * Reminder rules (nop.task_template) and their occurrences (nop.task).
 * Dates are calendar dates in Central time. A rule that says "next business
 * day" moves off weekends and federal holidays (including the District of
 * Columbia's Emancipation Day, which the IRS also observes). Each occurrence
 * becomes a task row once its first reminder is near, so it can be marked
 * done once.
 */

type Obj = Record<string, unknown>;
export class TaskError extends Error {}
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));
const utc = (s: string) => new Date(`${s}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86400000);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");

/* ---------- business days ---------- */

function nthWeekday(y: number, m: number, weekday: number, n: number): string {
  const d = new Date(Date.UTC(y, m - 1, 1, 12));
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + 7 * (n - 1));
  return iso(d);
}
function lastWeekday(y: number, m: number, weekday: number): string {
  const d = new Date(Date.UTC(y, m, 0, 12));
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}
/** A fixed-date holiday on a Saturday is observed Friday; on a Sunday, Monday. */
function observed(s: string): string {
  const day = utc(s).getUTCDay();
  return day === 6 ? addDays(s, -1) : day === 0 ? addDays(s, 1) : s;
}
const holidayCache = new Map<number, Set<string>>();
/** Federal legal holidays (observed dates) plus D.C. Emancipation Day, for one year. */
export function holidays(y: number): Set<string> {
  const hit = holidayCache.get(y);
  if (hit) return hit;
  const s = new Set<string>([
    observed(`${y}-01-01`), nthWeekday(y, 1, 1, 3), nthWeekday(y, 2, 1, 3), observed(`${y}-04-16`), lastWeekday(y, 5, 1),
    observed(`${y}-06-19`), observed(`${y}-07-04`), nthWeekday(y, 9, 1, 1), nthWeekday(y, 10, 1, 2), observed(`${y}-11-11`),
    nthWeekday(y, 11, 4, 4), observed(`${y}-12-25`),
  ]);
  if (utc(`${y + 1}-01-01`).getUTCDay() === 6) s.add(`${y}-12-31`); // New Year's Day on a Saturday is observed the Friday before
  holidayCache.set(y, s);
  return s;
}
export const isBusinessDay = (s: string) => { const w = utc(s).getUTCDay(); return w !== 0 && w !== 6 && !holidays(Number(s.slice(0, 4))).has(s); };
export function nextBusinessDay(s: string): string { let d = s; while (!isBusinessDay(d)) d = addDays(d, 1); return d; }

/* ---------- rules ---------- */

export type Occurrence = { due: string; period: string; base: string };

/** Is this due rule one the app understands? Returns a plain-words problem, or null. */
export function ruleProblem(rule: string): string | null {
  const r = rule.trim().toLowerCase();
  if (/^once \d{4}-\d{2}-\d{2}\b/.test(r) || /^once$/.test(r)) return null;
  if (/^monthly day ([1-9]|[12]\d|3[01])\b/.test(r)) return null;
  if (/^yearly (0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/.test(r)) return null;
  return 'Write the due rule as "once 2027-03-31", "monthly day 5" or "yearly 04-15" (add ", next business day" to move it off weekends and holidays).';
}

/** Every occurrence of a rule from its first date through `until`. */
export function occurrences(rule: string, firstDue: string, until: string): Occurrence[] {
  const out: Occurrence[] = [];
  const r = rule.toLowerCase();
  const roll = /next business day/.test(r);
  const move = (s: string) => (roll ? nextBusinessDay(s) : s);
  const first = utc(firstDue);
  let m: RegExpExecArray | null;
  if ((m = /^once (\d{4}-\d{2}-\d{2})/.exec(r))) { const due = move(m[1] > firstDue ? m[1] : firstDue); return due <= until ? [{ due, period: "once", base: m[1] }] : []; }
  if (/^once\b/.test(r)) return firstDue <= until ? [{ due: move(firstDue), period: "once", base: firstDue }] : [];
  if ((m = /^monthly day (\d+)/.exec(r))) {
    const day = Number(m[1]);
    for (let y = first.getUTCFullYear(), mo = first.getUTCMonth() + 1; ; mo === 12 ? (y++, mo = 1) : mo++) {
      const base = `${y}-${pad(mo)}-${pad(Math.min(day, lastDay(y, mo)))}`;
      if (base > until) break;
      if (base >= firstDue) out.push({ due: move(base), period: base.slice(0, 7), base });
    }
    return out;
  }
  if ((m = /^yearly (\d{2})-(\d{2})/.exec(r))) {
    for (let y = first.getUTCFullYear(); ; y++) {
      const base = `${y}-${m[1]}-${m[2]}`;
      let due = move(base);
      if (y === first.getUTCFullYear() && firstDue > due) due = firstDue;
      if (base > until && due > until) break;
      if (due <= until && due >= firstDue) out.push({ due, period: String(y), base });
    }
    return out;
  }
  return firstDue <= until ? [{ due: firstDue, period: "once", base: firstDue }] : [];
}

/* ---------- conditions ---------- */

export type Context = { filingType: string; years: Map<number, { extension_filed: boolean; owner_extension_filed: boolean }> };
export const CONDITIONS: { value: string; label: string }[] = [
  { value: "always", label: "Always" },
  { value: "company.federal_filing_type == 'form_1065'", label: "Only if the LLC files a partnership return (Form 1065)" },
  { value: "company.federal_filing_type == 'unconfirmed'", label: "Only while the filing type is not confirmed" },
  { value: "company.federal_filing_type == 'form_1065' and tax_year.extension_filed", label: "Only if the LLC's return was extended" },
  { value: "tax_year.owner_extension_filed", label: "Only if the owners' return was extended" },
];
export const conditionLabel = (c: string) => CONDITIONS.find((x) => x.value === c.trim())?.label ?? c;

/** Does a reminder's condition hold for an occurrence due on `due`? Extensions are for the tax year before the due date's year. */
export function applies(cond: string, ctx: Context, due: string): boolean {
  const c = (cond || "always").trim();
  if (c === "always") return true;
  const ty = ctx.years.get(Number(due.slice(0, 4)) - 1);
  return c.split(/\s+and\s+/).every((part) => {
    let m: RegExpExecArray | null;
    if ((m = /^company\.federal_filing_type\s*==\s*'([^']*)'$/.exec(part))) return ctx.filingType === m[1];
    if ((m = /^tax_year\.(extension_filed|owner_extension_filed)$/.exec(part))) return !!ty?.[m[1] as "extension_filed" | "owner_extension_filed"];
    return false; // a condition the app does not understand stays off
  });
}

export async function context(): Promise<Context> {
  const company = rowsOf<Obj>(await db!.execute(sql`select federal_filing_type from nop.company where id = 1`))[0];
  const ys = rowsOf<Obj>(await db!.execute(sql`select * from nop.tax_year_status`));
  return { filingType: String(company?.federal_filing_type ?? "unconfirmed"), years: new Map(ys.map((y) => [Number(y.tax_year), { extension_filed: !!y.extension_filed, owner_extension_filed: !!y.owner_extension_filed }])) };
}

/* ---------- templates ---------- */

export type Template = { code: string; title: string; category: string; dueRule: string; firstDue: string | null; appliesIf: string; lead: number[]; overdueEvery: number; steps: string[]; source: string | null; note: string | null; recipients: string[]; active: boolean };
const toTemplate = (t: Obj): Template => ({
  code: String(t.code), title: String(t.title), category: String(t.category), dueRule: String(t.due_rule), firstDue: ymd(t.first_due), appliesIf: String(t.applies_if ?? "always"),
  lead: ((t.remind_days_before as number[]) ?? [0]).map(Number).sort((a, b) => b - a), overdueEvery: Number(t.overdue_every_days ?? 3), steps: (t.steps as string[]) ?? [],
  source: (t.source as string) ?? null, note: (t.note as string) ?? null, recipients: (t.recipients as string[]) ?? [], active: !!t.active,
});
export async function templates(): Promise<Template[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select * from nop.task_template order by category, first_due nulls last, code`)).map(toTemplate);
}

export type TemplateInput = { code?: string | null; title: string; category: string; dueRule: string; firstDue: string; appliesIf: string; lead: number[]; overdueEvery: number; steps: string[]; source: string | null; note: string | null };
export const CATEGORIES = ["tax", "property tax", "bookkeeping", "leases", "loans", "insurance", "company"] as const;

/** Add or change a reminder. Changes apply to occurrences not yet created; open ones keep their date. */
export async function saveTemplate(input: TemplateInput, actor: string): Promise<string> {
  if (!db) throw new TaskError("The database is not configured.");
  const title = input.title.trim();
  if (title.length < 3) throw new TaskError("Give the reminder a title.");
  const problem = ruleProblem(input.dueRule);
  if (problem) throw new TaskError(problem);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDue)) throw new TaskError("Enter the first due date.");
  if (!(CATEGORIES as readonly string[]).includes(input.category)) throw new TaskError("Choose a category.");
  if (!CONDITIONS.some((c) => c.value === input.appliesIf.trim()) && !input.code) throw new TaskError("Choose when it applies.");
  const lead = [...new Set(input.lead.filter((n) => Number.isInteger(n) && n >= 0 && n <= 3650))].sort((a, b) => b - a);
  if (!lead.length) throw new TaskError("Enter at least one reminder day (0 means on the due date).");
  if (!Number.isInteger(input.overdueEvery) || input.overdueEvery < 1 || input.overdueEvery > 60) throw new TaskError("Overdue reminders: every 1 to 60 days.");
  const steps = input.steps.map((s) => s.trim()).filter(Boolean);
  const source = input.source?.trim() || null;
  if (source && !/^https:\/\//.test(source)) throw new TaskError("The source must be a web address starting with https://.");
  return db.transaction(async (tx) => {
    if (input.code) {
      const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.task_template where code = ${input.code}`))[0];
      if (!before) throw new TaskError("That reminder is not on the list.");
      await tx.execute(sql`update nop.task_template set title = ${title}, category = ${input.category}, due_rule = ${input.dueRule.trim()}, first_due = ${input.firstDue}::date, applies_if = ${input.appliesIf.trim()},
        remind_days_before = ${`{${lead.join(",")}}`}::int[], overdue_every_days = ${input.overdueEvery}, steps = ${JSON.stringify(steps)}::jsonb, source = ${source}, note = ${input.note?.trim() || null} where code = ${input.code}`);
      await nopAudit(tx, actor, "update", "reminder", input.code, toTemplate(before), { title, dueRule: input.dueRule, firstDue: input.firstDue, lead, steps });
      return input.code;
    }
    let code = title.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "REMINDER";
    for (let i = 2; rowsOf(await tx.execute(sql`select 1 from nop.task_template where code = ${code}`)).length; i++) code = `${code.replace(/_\d+$/, "")}_${i}`;
    await tx.execute(sql`insert into nop.task_template (code, title, category, due_rule, first_due, applies_if, remind_days_before, overdue_every_days, steps, source, note, recipients, active)
      values (${code}, ${title}, ${input.category}, ${input.dueRule.trim()}, ${input.firstDue}::date, ${input.appliesIf.trim()}, ${`{${lead.join(",")}}`}::int[], ${input.overdueEvery}, ${JSON.stringify(steps)}::jsonb, ${source}, ${input.note?.trim() || null}, '{}'::text[], true)`);
    await nopAudit(tx, actor, "create", "reminder", code, null, { title, dueRule: input.dueRule, firstDue: input.firstDue, lead });
    return code;
  });
}

export async function setTemplateActive(code: string, active: boolean, actor: string): Promise<void> {
  if (!db) throw new TaskError("The database is not configured.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task_template set active = ${active} where code = ${code} returning code`))[0];
    if (!r) throw new TaskError("That reminder is not on the list.");
    await nopAudit(tx, actor, active ? "resume" : "pause", "reminder", code, { active: !active }, { active });
  });
}

/* ---------- task rows ---------- */

/** Create the task rows whose first reminder is within reach (at least 45 days ahead, for the Overview). Idempotent. */
export async function syncTasks(today = todayCentral()): Promise<void> {
  if (!db) return;
  const ctx = await context();
  for (const t of await templates()) {
    if (!t.active || !t.firstDue) continue;
    const until = addDays(today, Math.max(45, (t.lead[0] ?? 0) + 1));
    for (const o of occurrences(t.dueRule, t.firstDue, until)) {
      if (!applies(t.appliesIf, ctx, o.due)) continue;
      await db.execute(sql`insert into nop.task (template_code, title, due, period_key, steps)
        values (${t.code}, ${t.title}, ${o.due}, ${o.period}, ${JSON.stringify(t.steps)}::jsonb)
        on conflict (template_code, period_key) do nothing`);
    }
  }
}

export type Task = { id: number; code: string | null; title: string; category: string; due: string; period: string; steps: string[]; status: "open" | "done" | "skipped"; snoozedUntil: string | null;
  doneBy: string | null; doneAt: string | null; proofDocumentId: number | null; proofTitle: string | null; notes: string | null; skippedReason: string | null; source: string | null; note: string | null; active: boolean; lead: number[]; overdueEvery: number };
const toTask = (r: Obj): Task => ({
  id: Number(r.id), code: (r.template_code as string) ?? null, title: String(r.title), category: String(r.category ?? "tax"), due: ymd(r.due)!, period: String(r.period_key), steps: (r.steps as string[]) ?? [],
  status: r.status as Task["status"], snoozedUntil: ymd(r.snoozed_until), doneBy: (r.done_by as string) ?? null, doneAt: r.done_at ? new Date(r.done_at as string).toISOString() : null,
  proofDocumentId: r.proof_document_id == null ? null : Number(r.proof_document_id), proofTitle: (r.proof_title as string) ?? null, notes: (r.notes as string) ?? null, skippedReason: (r.skipped_reason as string) ?? null,
  source: (r.source as string) ?? null, note: (r.note as string) ?? null, active: r.active == null ? true : !!r.active, lead: ((r.remind_days_before as number[]) ?? [0]).map(Number).sort((a, b) => b - a), overdueEvery: Number(r.overdue_every_days ?? 3),
});
const TASK_SELECT = sql`select k.*, t.category, t.source, t.note, t.active, t.remind_days_before, t.overdue_every_days, d.title proof_title from nop.task k left join nop.task_template t on t.code = k.template_code left join nop.document d on d.id = k.proof_document_id and d.deleted_at is null`;

export async function task(id: number): Promise<Task | null> {
  if (!db) return null;
  const r = rowsOf<Obj>(await db.execute(sql`${TASK_SELECT} where k.id = ${id}`))[0];
  return r ? toTask(r) : null;
}
export async function openTasks(): Promise<Task[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`${TASK_SELECT} where k.status = 'open' order by k.due, k.id`)).map(toTask);
}

export async function completeTask(id: number, actor: string, proofDocumentId?: number | null, notes?: string | null): Promise<void> {
  if (!db) throw new TaskError("No database.");
  await db.transaction(async (tx) => {
    if (proofDocumentId && !rowsOf(await tx.execute(sql`select 1 from nop.document where id = ${proofDocumentId} and deleted_at is null`)).length) throw new TaskError("That proof document is not on the list.");
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task set status = 'done', done_by = ${actor}, done_at = now(), snoozed_until = null, proof_document_id = coalesce(${proofDocumentId ?? null}::bigint, proof_document_id), notes = coalesce(${notes?.trim() || null}, notes) where id = ${id} and status = 'open' returning id, title, due`))[0];
    if (!r) throw new TaskError("That item is already done.");
    await nopAudit(tx, actor, "done", "task", id, { status: "open" }, { status: "done", title: r.title, due: ymd(r.due), proof: proofDocumentId ?? null });
  });
}
export async function snoozeTask(id: number, until: string, actor: string): Promise<void> {
  if (!db) throw new TaskError("No database.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until <= todayCentral()) throw new TaskError("Choose a date after today.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task set snoozed_until = ${until}::date where id = ${id} and status = 'open' returning id`))[0];
    if (!r) throw new TaskError("Only an open item can be snoozed.");
    await nopAudit(tx, actor, "snooze", "task", id, null, { until });
  });
}
export async function skipTask(id: number, reason: string, actor: string): Promise<void> {
  if (!db) throw new TaskError("No database.");
  if (reason.trim().length < 3) throw new TaskError("Say why it is not needed this time.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task set status = 'skipped', skipped_reason = ${reason.trim()}, done_by = ${actor}, done_at = now() where id = ${id} and status = 'open' returning id`))[0];
    if (!r) throw new TaskError("Only an open item can be skipped.");
    await nopAudit(tx, actor, "skip", "task", id, { status: "open" }, { status: "skipped", reason: reason.trim() });
  });
}
export async function reopenTask(id: number, actor: string): Promise<void> {
  if (!db) throw new TaskError("No database.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.task set status = 'open', done_by = null, done_at = null, skipped_reason = null where id = ${id} and status <> 'open' returning id`))[0];
    if (!r) throw new TaskError("That item is already open.");
    await nopAudit(tx, actor, "reopen", "task", id, null, { status: "open" });
  });
}
export async function setExtension(taxYear: number, which: "extension_filed" | "owner_extension_filed", value: boolean, actor: string): Promise<void> {
  if (!db) throw new TaskError("No database.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.tax_year_status where tax_year = ${taxYear}`))[0] ?? null;
    if (which === "extension_filed") await tx.execute(sql`insert into nop.tax_year_status (tax_year, extension_filed, updated_by) values (${taxYear}, ${value}, ${actor}) on conflict (tax_year) do update set extension_filed = ${value}, updated_by = ${actor}, updated_at = now()`);
    else await tx.execute(sql`insert into nop.tax_year_status (tax_year, owner_extension_filed, updated_by) values (${taxYear}, ${value}, ${actor}) on conflict (tax_year) do update set owner_extension_filed = ${value}, updated_by = ${actor}, updated_at = now()`);
    await nopAudit(tx, actor, "update", "tax_year_status", taxYear, before, { [which]: value });
  });
}

/* ---------- this year's timeline ---------- */

export type TimelineItem = { key: string; taskId: number | null; code: string; title: string; category: string; due: string; state: "done" | "skipped" | "open" | "overdue" | "snoozed" | "planned" | "paused" | "not-applicable";
  steps: string[]; source: string | null; note: string | null; condition: string; doneBy: string | null; doneAt: string | null; proofDocumentId: number | null; proofTitle: string | null; snoozedUntil: string | null; skippedReason: string | null; monthly: boolean };

export async function timeline(year: number): Promise<TimelineItem[]> {
  if (!db) return [];
  const today = todayCentral();
  await syncTasks(today);
  const ctx = await context();
  const tpl = await templates();
  const rows = rowsOf<Obj>(await db.execute(sql`${TASK_SELECT} where extract(year from k.due) = ${year}`)).map(toTask);
  const out: TimelineItem[] = [];
  const seen = new Set<string>();
  for (const k of rows) {
    const t = tpl.find((x) => x.code === k.code);
    seen.add(`${k.code}|${k.period}`);
    const state: TimelineItem["state"] = k.status === "done" ? "done" : k.status === "skipped" ? "skipped" : t && !t.active ? "paused" : k.snoozedUntil && k.snoozedUntil > today ? "snoozed" : k.due < today ? "overdue" : "open";
    out.push({ key: `t${k.id}`, taskId: k.id, code: k.code ?? "", title: k.title, category: t?.category ?? "tax", due: k.due, state, steps: k.steps, source: k.source, note: k.note, condition: t?.appliesIf ?? "always",
      doneBy: k.doneBy, doneAt: k.doneAt, proofDocumentId: k.proofDocumentId, proofTitle: k.proofTitle, snoozedUntil: k.snoozedUntil, skippedReason: k.skippedReason, monthly: /^monthly/i.test(t?.dueRule ?? "") });
  }
  for (const t of tpl) {
    if (!t.firstDue) continue;
    for (const o of occurrences(t.dueRule, t.firstDue, `${year}-12-31`)) {
      if (o.due.slice(0, 4) !== String(year) || seen.has(`${t.code}|${o.period}`)) continue;
      const state = !t.active ? "paused" : applies(t.appliesIf, ctx, o.due) ? "planned" : "not-applicable";
      out.push({ key: `p${t.code}${o.period}`, taskId: null, code: t.code, title: t.title, category: t.category, due: o.due, state, steps: t.steps, source: t.source, note: t.note, condition: t.appliesIf,
        doneBy: null, doneAt: null, proofDocumentId: null, proofTitle: null, snoozedUntil: null, skippedReason: null, monthly: /^monthly/i.test(t.dueRule) });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}
