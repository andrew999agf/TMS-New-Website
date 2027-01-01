import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { sendEmail, emailConfigured } from "@/lib/email";
import { SITE_URL } from "@/lib/seo";
import { nopAudit, rowsOf } from "./audit";
import { addDays, applies, context, daysBetween, openTasks, syncTasks, templates, type Task, type Template } from "./tasks";
import { leases } from "./leases";
import { propertyShortName } from "./statements";

/**
 * The reminder email job. It runs each morning at 7:00 Central (the
 * scheduler calls it at both 12:00 and 13:00 UTC so daylight saving time
 * never moves it; the earlier call does nothing in winter). It creates the
 * coming tasks, then sends one email with every reminder due that day.
 *
 * Each reminder has a key (task and reminder date) in nop.email_log, claimed
 * before sending, so running twice never sends twice. After a missed day
 * the next run sends only the latest reminder for each task. Done, skipped,
 * snoozed and paused tasks send nothing. Overdue tasks repeat every few days.
 */

type Obj = Record<string, unknown>;
export const SEND_HOUR = 7;
export const DEFAULT_RECIPIENT = "max@texaslawsmith.com";
const GREEN = "#034333", CREAM = "#f8f4ea", GOLD = "#b18731", INK = "#1d2421";

/** The date and hour in Central time. */
export function centralNow(now = new Date()): { date: string; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const shouldSendNow = (now = new Date()) => centralNow(now).hour >= SEND_HOUR;

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** No account numbers in email: any run of six or more digits is removed. */
/** Removes anything that could be an account, policy or ID number (6+ digits), but keeps dates and phone numbers. */
const scrub = (s: string) => s.replace(/\d[\d-]{4,}\d/g, (m) => (/^\d{4}-\d{2}-\d{2}$|^\d{3}-\d{3}-\d{4}$/.test(m) || m.replace(/\D/g, "").length < 6 ? m : "[number removed]"));
const long = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });
const weekend = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w === 0 ? "a Sunday" : w === 6 ? "a Saturday" : null; };

/** The latest reminder date on or before `today` for a task, or null if none is due yet. */
export function reminderDate(t: { due: string }, lead: number[], overdueEvery: number, today: string): string | null {
  const dates = lead.map((l) => addDays(t.due, -l)).filter((d) => d <= today);
  if (today > t.due) {
    const every = Math.max(1, overdueEvery);
    const k = Math.floor(daysBetween(t.due, today) / every);
    if (k >= 1) dates.push(addDays(t.due, k * every));
  }
  return dates.length ? dates.sort().at(-1)! : null;
}

export async function recipients(): Promise<string[]> {
  const c = rowsOf<Obj>(await db!.execute(sql`select reminder_email from nop.company where id = 1`))[0];
  const list = String(c?.reminder_email ?? "").split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  return list.length ? list : [DEFAULT_RECIPIENT];
}

/* ---------- email layout ---------- */

type Item = { task: Task; tpl: Template | null; state: "due" | "today" | "overdue"; days: number };
const btn = (href: string, label: string, primary: boolean) => `<a href="${esc(href)}" style="display:inline-block;padding:10px 18px;margin:0 8px 8px 0;border-radius:4px;font-weight:600;text-decoration:none;${primary ? `background:${GREEN};color:#ffffff;` : `border:1px solid ${GREEN};color:${GREEN};`}">${esc(label)}</a>`;
const when = (i: Item) => (i.state === "overdue" ? `${i.days} day${i.days === 1 ? "" : "s"} overdue (was due ${short(i.task.due)})` : i.state === "today" ? "Due today" : `Due in ${i.days} day${i.days === 1 ? "" : "s"}`);
const headline = (i: Item) => `${i.task.title} ${i.state === "overdue" ? `(was due ${short(i.task.due)})` : `by ${short(i.task.due)}`}`;
const extraNote = (i: Item) => (i.task.code === "CONFIRM_FILING_TYPE" ? "If the LLC files a partnership return (Form 1065), that return is due March 15, so confirm before then." : null);

function itemHtml(i: Item, base: string): string {
  const t = i.task;
  const we = weekend(t.due);
  const notes = [t.note, extraNote(i)].filter(Boolean) as string[];
  return `<tr><td style="padding:18px 24px;border-top:1px solid #e4dccb;">
    <p style="margin:0 0 4px;font-size:18px;font-weight:700;color:${GREEN};">${esc(scrub(t.title))}</p>
    <p style="margin:0 0 10px;font-size:15px;color:${INK};"><strong>${esc(long(t.due))}</strong>${we ? ` (${we})` : ""}. <span style="color:${i.state === "overdue" ? "#a32d2d" : GOLD};font-weight:600;">${esc(when(i))}</span></p>
    ${notes.map((n) => `<p style="margin:0 0 10px;font-size:14px;color:${INK};">${esc(scrub(n))}</p>`).join("")}
    ${t.steps.length ? `<ol style="margin:0 0 12px 20px;padding:0;font-size:14px;color:${INK};line-height:1.5;">${t.steps.map((s) => `<li>${esc(scrub(s))}</li>`).join("")}</ol>` : ""}
    ${t.source ? `<p style="margin:0 0 12px;font-size:13px;"><a href="${esc(t.source)}" style="color:${GREEN};">Official source</a></p>` : ""}
    ${btn(`${base}/admin/nop/tasks/${t.id}`, "Open task", false)}${btn(`${base}/admin/nop/tasks/${t.id}?done=1`, "Mark done", true)}
  </td></tr>`;
}
function itemText(i: Item, base: string, n: number): string {
  const t = i.task;
  return [`${n}. ${scrub(t.title)}: ${long(t.due)}. ${when(i)}.`, ...[t.note, extraNote(i)].filter(Boolean).map((x) => `   ${scrub(String(x))}`), ...t.steps.map((s, k) => `   ${k + 1}) ${scrub(s)}`),
    ...(t.source ? [`   Official source: ${t.source}`] : []), `   Open task: ${base}/admin/nop/tasks/${t.id}`, `   Mark done: ${base}/admin/nop/tasks/${t.id}?done=1`, ""].join("\n");
}
function frame(inner: string, base: string, intro: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:${CREAM};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};"><tr><td align="center" style="padding:20px 10px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fffdf7;border:1px solid #e4dccb;font-family:Georgia,'Times New Roman',serif;color:${GREEN};">
    <tr><td><img src="${esc(base)}/nop-brand/nop-email-header.png" width="600" alt="New Orleans Properties, LLC" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>
    <tr><td style="padding:18px 24px 6px;font-size:15px;color:${INK};">${intro}</td></tr>
    ${inner}
    <tr><td style="padding:16px 24px;border-top:1px solid #e4dccb;font-size:12px;color:#6b7671;">New Orleans Properties, LLC reminders. Reminders and estimates, not tax advice; the accountant makes the final call. Marking a task done stops its reminders.</td></tr>
  </table></td></tr></table></body></html>`;
}

export function reminderEmail(items: Item[], base = SITE_URL): { subject: string; html: string; text: string } {
  const sorted = [...items].sort((a, b) => (a.state === "overdue" ? 0 : 1) - (b.state === "overdue" ? 0 : 1) || a.task.due.localeCompare(b.task.due));
  const first = sorted[0];
  const lead = first.state === "overdue" ? `Overdue: ${first.task.title} (was due ${short(first.task.due)})` : first.state === "today" ? `${first.task.title} today (${short(first.task.due)})` : `${first.task.title} by ${short(first.task.due)} (${first.days} day${first.days === 1 ? "" : "s"})`;
  const subject = scrub(`NOP: ${sorted.length > 1 ? `${lead}, and ${sorted.length - 1} more` : lead}`);
  const intro = `<p style="margin:0;font-size:17px;"><strong>${esc(scrub(headline(first)))}</strong></p>${sorted.length > 1 ? `<p style="margin:6px 0 0;">Plus ${sorted.length - 1} more below.</p>` : ""}`;
  const html = frame(sorted.map((i) => itemHtml(i, base)).join(""), base, intro);
  const text = [`NEW ORLEANS PROPERTIES, LLC — REMINDERS`, "", scrub(headline(first)), "", ...sorted.map((i, n) => itemText(i, base, n + 1)), "Reminders and estimates, not tax advice; the accountant makes the final call."].join("\n");
  return { subject, html, text };
}

/* ---------- sending, once ---------- */

async function claim(key: string, taskId: number | null, to: string, subject: string, kind: string, runDate: string): Promise<number | null> {
  const ins = rowsOf<Obj>(await db!.execute(sql`insert into nop.email_log (dedupe_key, task_id, recipient, subject, status, kind, run_date) values (${key}, ${taskId}, ${to}, ${subject}, 'sending', ${kind}, ${runDate}::date) on conflict (dedupe_key) do nothing returning id`))[0];
  if (ins) return Number(ins.id);
  const retry = rowsOf<Obj>(await db!.execute(sql`update nop.email_log set status = 'sending', subject = ${subject}, run_date = ${runDate}::date where dedupe_key = ${key} and (status = 'failed' or (status = 'sending' and created_at < now() - interval '1 hour')) returning id`))[0];
  return retry ? Number(retry.id) : null;
}

/** Send with up to three tries; record the outcome on every claimed log row. */
async function deliver(ids: number[], msg: { to: string[]; subject: string; html: string; text: string }): Promise<{ sent: boolean; error?: string }> {
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await sendEmail({ to: msg.to, subject: msg.subject, html: msg.html, text: msg.text, fromName: "New Orleans Properties" }).catch((e) => ({ sent: false, reason: (e as Error).message }));
    if (r.sent) {
      await db!.execute(sql`update nop.email_log set status = 'sent', sent_at = now(), attempts = attempts + ${attempt}, error = null where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
      return { sent: true };
    }
    last = r.reason ?? "unknown";
    if (attempt < 3) await new Promise((res) => setTimeout(res, attempt * 1000));
  }
  await db!.execute(sql`update nop.email_log set status = 'failed', attempts = attempts + 3, error = ${last.slice(0, 500)} where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  return { sent: false, error: last };
}

/* ---------- the monthly summary ---------- */

async function summaryEmail(today: string, base = SITE_URL): Promise<{ subject: string; html: string; text: string }> {
  const month = today.slice(0, 7);
  const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  const open = await openTasks();
  const dueThisMonth = open.filter((t) => t.due.startsWith(month) && t.due >= today);
  const overdue = open.filter((t) => t.due < today);
  const unpaid = (await leases("nop_collecting")).filter((l) => l.balance > 0 && l.status !== "draft");
  const qs = rowsOf<Obj>(await db!.execute(sql`select item, priority from nop.open_item where status = 'open' order by (priority = 'now') desc, id`));
  const now = qs.filter((q) => q.priority === "now");
  const li = (s: string) => `<li>${esc(scrub(s))}</li>`;
  const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const sec = (title: string, items: string[], empty: string) => `<tr><td style="padding:14px 24px;border-top:1px solid #e4dccb;"><p style="margin:0 0 6px;font-size:16px;font-weight:700;color:${GREEN};">${title}</p>${items.length ? `<ul style="margin:0 0 0 18px;padding:0;font-size:14px;color:${INK};line-height:1.5;">${items.map(li).join("")}</ul>` : `<p style="margin:0;font-size:14px;color:#6b7671;">${empty}</p>`}</td></tr>`;
  const due = dueThisMonth.map((t) => `${short(t.due)}: ${t.title}`);
  const od = overdue.map((t) => `${t.title} (was due ${short(t.due)})`);
  const rent = unpaid.map((l) => `${propertyShortName(l.address)}: ${money(l.balance)} due`);
  const qList = now.map((q) => String(q.item));
  const subject = `NOP: ${label} summary (${due.length} due, ${od.length} overdue)`;
  const html = frame(sec(`Due in ${label.split(" ")[0]}`, due, "Nothing else due this month.") + sec("Overdue", od, "Nothing overdue.") + sec("Rent not received", rent, "All rent is in.") +
    sec(`Open questions (${qs.length})`, qList.length ? [...qList, ...(qs.length > qList.length ? [`And ${qs.length - qList.length} more for the accountant, books and leases.`] : [])] : [], qs.length ? `${qs.length} open; none marked "now".` : "None open.") +
    `<tr><td style="padding:6px 24px 18px;">${btn(`${base}/admin/nop`, "Open the Overview", true)}</td></tr>`, base, `<p style="margin:0;font-size:17px;"><strong>${esc(label)}: ${due.length} due this month, ${od.length} overdue.</strong></p>`);
  const text = [`NEW ORLEANS PROPERTIES, LLC — ${label.toUpperCase()} SUMMARY`, "", `Due this month:`, ...(due.length ? due.map((x) => `- ${x}`) : ["- Nothing else"]), "", "Overdue:", ...(od.length ? od.map((x) => `- ${x}`) : ["- Nothing"]), "",
    "Rent not received:", ...(rent.length ? rent.map((x) => `- ${x}`) : ["- All rent is in"]), "", `Open questions: ${qs.length}`, ...qList.map((x) => `- ${x}`), "", `Overview: ${base}/admin/nop`].map(scrub).join("\n");
  return { subject: scrub(subject), html, text };
}

/* ---------- the run ---------- */

export type RunResult = { date: string; skipped?: string; reminders: number; emailsSent: number; emailsFailed: number; summary: "sent" | "failed" | "already" | "not-due"; keys: string[] };

export async function runReminders(opts: { now?: Date; trigger?: string; force?: boolean } = {}): Promise<RunResult> {
  if (!db) throw new Error("No database.");
  const now = opts.now ?? new Date();
  const { date: today } = centralNow(now);
  const result: RunResult = { date: today, reminders: 0, emailsSent: 0, emailsFailed: 0, summary: "not-due", keys: [] };
  if (!opts.force && !shouldSendNow(now)) return { ...result, skipped: `before ${SEND_HOUR}:00 Central` };
  await syncTasks(today);
  const ctx = await context();
  const tpl = new Map((await templates()).map((t) => [t.code, t]));
  const to = await recipients();

  const due: { item: Item; key: string }[] = [];
  for (const t of await openTasks()) {
    const tp = t.code ? tpl.get(t.code) ?? null : null;
    if (tp && !tp.active) continue;
    if (t.snoozedUntil && t.snoozedUntil > today) continue;
    if (tp && !applies(tp.appliesIf, ctx, t.due)) continue;
    const at = reminderDate(t, tp?.lead ?? [0], tp?.overdueEvery ?? 3, today);
    if (!at) continue;
    const days = Math.abs(daysBetween(today, t.due));
    due.push({ item: { task: t, tpl: tp, state: t.due < today ? "overdue" : t.due === today ? "today" : "due", days }, key: `task:${t.id}:${at}` });
  }
  if (due.length) {
    const claimed: { item: Item; id: number; key: string }[] = [];
    const draft = reminderEmail(due.map((d) => d.item));
    for (const d of due) {
      const id = await claim(d.key, d.item.task.id, to.join(", "), draft.subject, "task", today);
      if (id != null) claimed.push({ ...d, id });
    }
    if (claimed.length) {
      const msg = reminderEmail(claimed.map((c) => c.item));
      await db.execute(sql`update nop.email_log set subject = ${msg.subject} where id in (${sql.join(claimed.map((c) => sql`${c.id}`), sql`, `)})`);
      const r = await deliver(claimed.map((c) => c.id), { to, ...msg });
      result.reminders = claimed.length;
      result.keys = claimed.map((c) => c.key);
      if (r.sent) result.emailsSent++; else result.emailsFailed++;
    }
  }

  // The monthly summary: the first run of each month.
  const sKey = `summary:${today.slice(0, 7)}`;
  const s = await summaryEmail(today);
  const sid = await claim(sKey, null, to.join(", "), s.subject, "summary", today);
  if (sid == null) result.summary = "already";
  else {
    const r = await deliver([sid], { to, ...s });
    result.summary = r.sent ? "sent" : "failed";
    if (r.sent) result.emailsSent++; else result.emailsFailed++;
  }
  await db.execute(sql`insert into nop.reminder_run (trigger, run_date, result) values (${opts.trigger ?? "schedule"}, ${today}::date, ${JSON.stringify(result)}::jsonb)`);
  return result;
}

/* ---------- tests from Settings ---------- */

/** Send one reminder's email now, marked as a test. It does not count as the real reminder. */
export async function sendTest(code: string | null, actor: string): Promise<{ sent: boolean; error?: string; to: string[] }> {
  if (!db) throw new Error("No database.");
  const to = await recipients();
  const { date: today } = centralNow();
  let items: Item[];
  if (code) {
    const tp = (await templates()).find((t) => t.code === code);
    if (!tp) throw new Error("That reminder is not on the list.");
    const open = (await openTasks()).find((t) => t.code === code);
    const due = open?.due ?? tp.firstDue ?? today;
    const task: Task = open ?? { id: 0, code, title: tp.title, category: tp.category, due, period: "test", steps: tp.steps, status: "open", snoozedUntil: null, doneBy: null, doneAt: null, proofDocumentId: null, proofTitle: null, notes: null, skippedReason: null, source: tp.source, note: tp.note, active: tp.active, lead: tp.lead, overdueEvery: tp.overdueEvery };
    items = [{ task, tpl: tp, state: due < today ? "overdue" : due === today ? "today" : "due", days: Math.abs(daysBetween(today, due)) }];
  } else {
    items = [{ task: { id: 0, code: null, title: "Test email from the NOP portal", category: "tax", due: today, period: "test", steps: ["Check that this email arrived", "Check that the header and buttons look right"], status: "open", snoozedUntil: null, doneBy: null, doneAt: null, proofDocumentId: null, proofTitle: null, notes: null, skippedReason: null, source: null, note: "This is a test. Nothing needs doing.", active: true, lead: [0], overdueEvery: 3 }, tpl: null, state: "today", days: 0 }];
  }
  const msg = reminderEmail(items);
  const subject = `[Test] ${msg.subject}`;
  const id = await claim(`test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, null, to.join(", "), subject, "test", today);
  const r = await deliver([id!], { to, subject, html: msg.html, text: msg.text });
  await nopAudit(db, actor, "test_email", "reminder", code ?? "test", null, { sent: r.sent, to });
  return { ...r, to };
}

export type EmailStatus = { configured: boolean; cronSecret: boolean; recipients: string[]; lastRun: { at: string; trigger: string; result: RunResult } | null; failures: { at: string; subject: string; error: string | null }[]; recent: { at: string; subject: string; status: string; kind: string }[] };

export async function emailStatus(): Promise<EmailStatus> {
  const last = rowsOf<Obj>(await db!.execute(sql`select at, trigger, result from nop.reminder_run order by id desc limit 1`))[0];
  const fails = rowsOf<Obj>(await db!.execute(sql`select created_at, subject, error from nop.email_log where status = 'failed' and kind <> 'test' and created_at > now() - interval '14 days' order by id desc limit 10`));
  const recent = rowsOf<Obj>(await db!.execute(sql`select coalesce(sent_at, created_at) at, subject, status, kind from nop.email_log order by id desc limit 12`));
  return {
    configured: emailConfigured, cronSecret: !!process.env.CRON_SECRET, recipients: await recipients(),
    lastRun: last ? { at: new Date(last.at as string).toISOString(), trigger: String(last.trigger), result: last.result as RunResult } : null,
    failures: fails.map((f) => ({ at: new Date(f.created_at as string).toISOString(), subject: String(f.subject), error: (f.error as string) ?? null })),
    recent: recent.map((r) => ({ at: new Date(r.at as string).toISOString(), subject: String(r.subject), status: String(r.status), kind: String(r.kind) })),
  };
}

export async function setRecipients(list: string, actor: string): Promise<void> {
  const emails = list.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) throw new Error("Enter one or more email addresses, separated by commas.");
  await db!.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select reminder_email from nop.company where id = 1`))[0];
    await tx.execute(sql`update nop.company set reminder_email = ${emails.join(", ")}, updated_at = now() where id = 1`);
    await nopAudit(tx, actor, "update", "company", 1, before ?? null, { reminder_email: emails.join(", ") });
  });
}
