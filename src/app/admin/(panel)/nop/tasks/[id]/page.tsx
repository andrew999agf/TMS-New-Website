import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { rowsOf } from "@/lib/nop/audit";
import { fileLink } from "@/lib/nop/files";
import { todayCentral } from "@/lib/nop/properties";
import { conditionLabel, daysBetween, task, templates } from "@/lib/nop/tasks";
import { NopEmpty } from "@/components/nop/NopEmpty";
import { TaskActions } from "@/components/nop/NopTasks";

export const dynamic = "force-dynamic";

/**
 * One task: what to do, when, the steps and the official source. This is
 * where the email's "Open task" and "Mark done" links land. Opening it never
 * changes anything; only pressing a button does (and only a signed-in owner
 * can reach this page).
 */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireNopOwner();
  const { id } = await params;
  const sp = await searchParams;
  if (!(await nopTablesReady())) return (<><h1 className="nop-title">Task</h1><NopEmpty title="NOP is not set up yet" action={{ href: "/admin/nop/settings", label: "Open Settings" }}>Set up NOP first.</NopEmpty></>);
  const t = /^\d+$/.test(id) ? await task(Number(id)) : null;
  if (!t) notFound();
  const tpl = (await templates()).find((x) => x.code === t.code) ?? null;
  const today = todayCentral();
  const d = daysBetween(today, t.due);
  const docs = rowsOf<{ id: number; title: string; category: string }>(await db!.execute(sql`select id, title, category from nop.document where deleted_at is null and upload_state = 'ready' and category not in ('Templates', 'Prospects') order by uploaded_at desc limit 200`)).map((x) => ({ ...x, id: Number(x.id) }));
  const long = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" });
  return (
    <>
      <Link href="/admin/nop/taxes?v=year" className="nop-back">← Taxes, this year</Link>
      <h1 className="nop-title" data-testid="nop-task-title">{t.title}</h1>
      <p className="nop-sub" data-testid="nop-task-when">
        Due <strong>{long(t.due)}</strong>.{" "}
        {t.status === "done" ? <span className="nop-ok-text">Done{t.doneAt ? ` ${new Date(t.doneAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" })}` : ""}{t.doneBy ? ` by ${t.doneBy}` : ""}.</span>
          : t.status === "skipped" ? <span>Skipped: {t.skippedReason}.</span>
          : d < 0 ? <span className="nop-bad-text">{-d} day{d === -1 ? "" : "s"} overdue.</span> : d === 0 ? <strong>Due today.</strong> : <span>In {d} day{d === 1 ? "" : "s"}.</span>}
        {t.status === "open" && t.snoozedUntil && t.snoozedUntil > today && <> Snoozed until {long(t.snoozedUntil)}.</>}
        {tpl && !tpl.active && <> Its reminders are paused.</>}
      </p>
      <section className="nop-section">
        <h2>What to do</h2>
        <div className="nop-pad">
          {t.note && <p style={{ marginTop: 0 }}>{t.note}</p>}
          {t.code === "CONFIRM_FILING_TYPE" && <p style={{ marginTop: 0 }}>If the LLC files a partnership return (Form 1065), that return is due March 15. Set the filing type in <Link href="/admin/nop/settings">Settings</Link>.</p>}
          {t.steps.length ? <ol style={{ margin: 0, paddingLeft: "1.3rem", lineHeight: 1.6, listStyle: "decimal" }} data-testid="nop-task-steps">{t.steps.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className="nop-muted" style={{ margin: 0 }}>No steps listed.</p>}
          {t.source && <p style={{ marginBottom: 0 }}><a href={t.source} target="_blank" rel="noreferrer">Official source</a></p>}
          {tpl && <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.85rem" }}>Reminders {tpl.lead.map((l) => (l === 0 ? "on the day" : `${l} day${l === 1 ? "" : "s"} before`)).join(", ")}; then every {tpl.overdueEvery} days while overdue. {tpl.appliesIf !== "always" ? `${conditionLabel(tpl.appliesIf)}.` : ""}</p>}
          {t.proofDocumentId && <p style={{ marginBottom: 0 }}>Proof: <a href={fileLink(t.proofDocumentId, actor.id)} target="_blank" rel="noreferrer">{t.proofTitle}</a></p>}
          {t.notes && <p className="nop-muted" style={{ marginBottom: 0 }}>Note: {t.notes}</p>}
        </div>
      </section>
      <section className="nop-section" id="done">
        <h2>{t.status === "open" ? "Mark it done" : "Status"}</h2>
        <div className="nop-pad">
          <TaskActions id={t.id} status={t.status} docs={docs} highlightDone={sp.done === "1" && t.status === "open"} />
          {t.status === "open" && <p className="nop-muted" style={{ marginBottom: 0, fontSize: "0.85rem" }}>Need to add the proof first? Upload it under <Link href="/admin/nop/documents">Documents</Link>, then come back.</p>}
        </div>
      </section>
    </>
  );
}
