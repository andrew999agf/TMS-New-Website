import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { ruleProblem, templates } from "./tasks";
import { todayCentral } from "./properties";

/**
 * Tax and landlord-law rules, saved as versions per tax year. Nothing
 * changes until an owner approves it, and a year earlier than the current
 * one never changes. The yearly update is done by hand: the app builds the
 * prompt, the owner asks Claude, pastes the answer back, reviews old and new
 * side by side, and approves. No AI service is called by the app.
 */

type Obj = Record<string, unknown>;
export class RuleError extends Error {}
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));

export type Rule = { key: string; value: unknown; unit?: string; source?: string | null; note?: string; checked?: string | null; status?: string; changed?: boolean; [k: string]: unknown };
export type RuleSet = { id: number; taxYear: number; version: number; status: "proposed" | "approved" | "retired"; checkedOn: string; checkedBy: string | null; approvedBy: string | null; approvedAt: string | null; summary: string | null; rules: Rule[] };

const toSet = (r: Obj): RuleSet => {
  const p = (r.payload as Obj) ?? {};
  return { id: Number(r.id), taxYear: Number(r.tax_year), version: Number(r.version), status: r.status as RuleSet["status"], checkedOn: ymd(r.checked_on)!, checkedBy: (p.checked_by as string) ?? null,
    approvedBy: (r.approved_by as string) ?? null, approvedAt: r.approved_at ? new Date(r.approved_at as string).toISOString() : null, summary: (p.summary as string) ?? null, rules: ((p.rules as Rule[]) ?? []) };
};

export async function ruleSets(): Promise<RuleSet[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select * from nop.tax_rule_set order by tax_year desc, version desc`)).map(toSet);
}
/** The rules in force: the newest approved set, else the newest proposed one. */
export async function currentRules(): Promise<RuleSet | null> {
  const all = await ruleSets();
  return all.find((s) => s.status === "approved") ?? all.find((s) => s.status === "proposed") ?? null;
}

export async function approveSet(id: number, actor: string): Promise<void> {
  if (!db) throw new RuleError("No database.");
  await db.transaction(async (tx) => {
    const s = rowsOf<Obj>(await tx.execute(sql`select id, tax_year, status from nop.tax_rule_set where id = ${id}`))[0];
    if (!s) throw new RuleError("That rule set is not on the list.");
    if (s.status !== "proposed") throw new RuleError("Only a proposed rule set can be approved.");
    await tx.execute(sql`update nop.tax_rule_set set status = 'retired' where tax_year = ${s.tax_year as number} and status = 'approved'`);
    await tx.execute(sql`update nop.tax_rule_set set status = 'approved', approved_by = ${actor}, approved_at = now() where id = ${id}`);
    await nopAudit(tx, actor, "approve", "tax_rule_set", id, { status: "proposed" }, { status: "approved" });
  });
}

/* ---------- the prompt ---------- */

const FILING: Record<string, string> = { unconfirmed: "not yet confirmed (the IRS letter says one member; the company agreement says two 50% members)", form_1065: "a partnership (Form 1065)", schedule_e_joint: "a disregarded entity on the owners' joint return (Schedule E)", other: "another way (see the accountant)" };

/** The tax year the update is for: the coming year from November on, otherwise this year. */
export const updateYear = (today = todayCentral()) => (Number(today.slice(5, 7)) >= 11 ? Number(today.slice(0, 4)) + 1 : Number(today.slice(0, 4)));

export async function buildPrompt(today = todayCentral()): Promise<string> {
  const year = updateYear(today);
  const props = rowsOf<Obj>(await db!.execute(sql`select address, county, status from nop.property where status in ('owned', 'leased_in', 'leased_in_unconfirmed') order by id`));
  const company = rowsOf<Obj>(await db!.execute(sql`select federal_filing_type from nop.company where id = 1`))[0];
  const rules = await currentRules();
  const cal = (await templates()).map((t) => ({ code: t.code, title: t.title, category: t.category, due_rule: t.dueRule, first_due: t.firstDue, applies_if: t.appliesIf, remind_days_before: t.lead, steps: t.steps, source: t.source, note: t.note, active: t.active }));
  const propText = props.map((p) => `${p.address} (${p.county} County${p.status === "owned" ? "" : ", leased"})`).join("; ");
  const date = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  return `Today is ${date}. Check whether these rules for my Texas LLC are still right for tax year ${year}, using current official sources such as IRS.gov, the Texas Comptroller, county tax offices and Texas statutes. The LLC owns ${propText}, has two 50% members who are married, uses the cash method, and files as ${FILING[String(company?.federal_filing_type ?? "unconfirmed")] ?? company?.federal_filing_type}. Current rules: ${JSON.stringify({ tax_year: rules?.taxYear ?? year, rules: rules?.rules ?? [] })}. Current reminders: ${JSON.stringify(cal)}.

Look for changed deadlines, dollar limits, forms, exemptions and new requirements for a small rental company. Also check Chapters 24, 91, 92 and 93 of the Texas Property Code for changes that affect my lease templates. List lease template changes in words; do not rewrite the templates.

Return a short summary in plain words, then one JSON block in the same format with every rule, its official source link, the date checked and a \`changed\` flag. If you cannot confirm something from an official source, keep the old value and mark it \`unconfirmed\`. Do not guess.

Use this JSON shape: {"tax_year": ${year}, "rules": [{"key": "...", "value": ..., "source": "https://...", "checked": "YYYY-MM-DD", "changed": true or false, "status": "confirmed" or "unconfirmed", "note": "..."}], "reminders": [only reminders whose date, steps or source should change: {"code": "...", "due_rule": "...", "first_due": "YYYY-MM-DD", "steps": [...], "source": "https://...", "note": "..."}]}`;
}

/* ---------- reading the answer ---------- */

export type RuleDiff = { key: string; kind: "same" | "changed" | "new" | "kept"; old: Rule | null; next: Rule | null; unconfirmed: boolean };
export type ReminderDiff = { code: string; title: string; fields: { field: string; old: unknown; next: unknown }[]; problem: string | null };
export type Parsed = { taxYear: number; summary: string; rules: Rule[]; reminders: Obj[]; diffs: RuleDiff[]; reminderDiffs: ReminderDiff[]; problems: string[] };

function findJson(text: string): Obj {
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  const blocks: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = fence.exec(text))) blocks.push(m[1]);
  if (!blocks.length) { const a = text.indexOf("{"), b = text.lastIndexOf("}"); if (a >= 0 && b > a) blocks.push(text.slice(a, b + 1)); }
  for (const b of blocks.reverse()) { try { const j = JSON.parse(b); if (j && typeof j === "object" && Array.isArray((j as Obj).rules)) return j as Obj; } catch { /* try the next block */ } }
  throw new RuleError("No JSON block with a \"rules\" list was found. Paste Claude's whole answer, including the JSON block.");
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function parseUpdate(text: string, today = todayCentral()): Promise<Parsed> {
  if (text.trim().length < 20) throw new RuleError("Paste Claude's answer first.");
  const j = findJson(text);
  const taxYear = Number(j.tax_year);
  if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) throw new RuleError("The JSON needs a tax_year, for example 2027.");
  if (taxYear < Number(today.slice(0, 4))) throw new RuleError(`Rules for ${taxYear} are a past year and cannot change.`);
  const problems: string[] = [];
  const rules: Rule[] = [];
  for (const [i, r] of (j.rules as Obj[]).entries()) {
    if (!r || typeof r !== "object" || typeof r.key !== "string" || !r.key.trim()) { problems.push(`Rule ${i + 1} has no key.`); continue; }
    if (!("value" in r)) problems.push(`${r.key}: no value.`);
    const src = (r.source as string) ?? null;
    if (src && !/^https?:\/\//.test(src)) problems.push(`${r.key}: the source is not a web address.`);
    const checked = ymd(r.checked ?? r.date_checked ?? r.checked_on);
    if (checked && !/^\d{4}-\d{2}-\d{2}$/.test(checked)) problems.push(`${r.key}: the date checked is not a date.`);
    rules.push({ ...r, key: r.key.trim(), source: src, checked, changed: !!r.changed, status: r.status === "unconfirmed" ? "unconfirmed" : (r.status as string) ?? "confirmed" } as Rule);
  }
  const dupes = rules.map((r) => r.key).filter((k, i, a) => a.indexOf(k) !== i);
  if (dupes.length) problems.push(`Listed twice: ${[...new Set(dupes)].join(", ")}.`);
  const current = await currentRules();
  const old = current?.rules ?? [];
  const diffs: RuleDiff[] = rules.map((n) => {
    const o = old.find((x) => x.key === n.key) ?? null;
    const changed = o ? !same(o.value, n.value) || (o.source ?? null) !== (n.source ?? null) : true;
    return { key: n.key, kind: !o ? "new" : changed ? "changed" : "same", old: o, next: n, unconfirmed: n.status === "unconfirmed" };
  });
  for (const o of old) if (!rules.some((n) => n.key === o.key)) diffs.push({ key: o.key, kind: "kept", old: o, next: null, unconfirmed: false });
  const tpl = await templates();
  const reminders = Array.isArray(j.reminders) ? (j.reminders as Obj[]) : [];
  const reminderDiffs: ReminderDiff[] = [];
  for (const r of reminders) {
    const t = tpl.find((x) => x.code === r.code);
    if (!t) { reminderDiffs.push({ code: String(r.code ?? "?"), title: "", fields: [], problem: "Not one of the current reminders; it will be left out." }); continue; }
    const fields: ReminderDiff["fields"] = [];
    const cmp = (field: string, o: unknown, n: unknown) => { if (n !== undefined && !same(o, n)) fields.push({ field, old: o, next: n }); };
    cmp("due_rule", t.dueRule, r.due_rule); cmp("first_due", t.firstDue, r.first_due); cmp("steps", t.steps, r.steps); cmp("source", t.source, r.source); cmp("note", t.note, r.note); cmp("title", t.title, r.title);
    const problem = typeof r.due_rule === "string" ? ruleProblem(r.due_rule) : r.first_due !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(r.first_due)) ? "The first due date is not a date." : null;
    reminderDiffs.push({ code: t.code, title: t.title, fields, problem });
  }
  const summary = text.slice(0, text.search(/```|\{/) >= 0 ? text.search(/```|\{/) : text.length).trim().slice(0, 4000);
  return { taxYear, summary, rules, reminders, diffs, reminderDiffs, problems };
}

/** Approve a pasted update: a new version for its tax year, and any reminder changes (future occurrences only). */
export async function approveUpdate(text: string, actor: string): Promise<{ id: number; version: number; changed: number; reminders: number }> {
  if (!db) throw new RuleError("No database.");
  const today = todayCentral();
  const p = await parseUpdate(text, today);
  if (p.problems.length) throw new RuleError(`Fix these first: ${p.problems.join(" ")}`);
  const kept = p.diffs.filter((d) => d.kind === "kept").map((d) => d.old!);
  const rules = [...p.rules, ...kept];
  return db.transaction(async (tx) => {
    const v = Number(rowsOf<Obj>(await tx.execute(sql`select coalesce(max(version), 0) v from nop.tax_rule_set where tax_year = ${p.taxYear}`))[0]?.v ?? 0) + 1;
    await tx.execute(sql`update nop.tax_rule_set set status = 'retired' where tax_year = ${p.taxYear} and status in ('approved', 'proposed')`);
    const row = rowsOf<Obj>(await tx.execute(sql`insert into nop.tax_rule_set (tax_year, version, payload, status, checked_on, approved_by, approved_at)
      values (${p.taxYear}, ${v}, ${JSON.stringify({ tax_year: p.taxYear, checked_on: today, checked_by: "Claude, pasted in by an owner", approved_by: actor, summary: p.summary, rules })}::jsonb, 'approved', ${today}::date, ${actor}, now()) returning id`))[0];
    let changedReminders = 0;
    for (const r of p.reminderDiffs) {
      if (r.problem || !r.fields.length) continue;
      const src = p.reminders.find((x) => x.code === r.code)!;
      const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.task_template where code = ${r.code}`))[0];
      await tx.execute(sql`update nop.task_template set
        due_rule = coalesce(${(src.due_rule as string) ?? null}, due_rule), first_due = coalesce(${(src.first_due as string) ?? null}::date, first_due),
        steps = coalesce(${src.steps ? JSON.stringify(src.steps) : null}::jsonb, steps), source = coalesce(${(src.source as string) ?? null}, source), note = coalesce(${(src.note as string) ?? null}, note),
        title = coalesce(${(src.title as string) ?? null}, title) where code = ${r.code}`);
      await nopAudit(tx, actor, "yearly_update", "reminder", r.code, before, r.fields);
      changedReminders++;
    }
    // The update itself is the task, so its reminders stop.
    await tx.execute(sql`update nop.task set status = 'done', done_by = ${actor}, done_at = now(), notes = 'Rules approved' where status = 'open' and template_code in ('ASK_CLAUDE_TAX_UPDATE', 'ASK_CLAUDE_MIDYEAR') and due <= ${today}::date + 45`);
    await nopAudit(tx, actor, "approve_update", "tax_rule_set", Number(row.id), null, { taxYear: p.taxYear, version: v, changed: p.diffs.filter((d) => d.kind !== "same" && d.kind !== "kept").map((d) => d.key), reminders: changedReminders });
    return { id: Number(row.id), version: v, changed: p.diffs.filter((d) => d.kind === "changed" || d.kind === "new").length, reminders: changedReminders };
  });
}
