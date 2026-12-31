"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopAudit } from "@/lib/nop/audit";
import {
  BooksError, acceptLines, addTrip, commitBankImport, deleteTrip, lockMonth, previewBankImport, reclassLine, recodeLines, splitEntry, unlockMonth,
  type ImportSummary, type PreviewRow, type SplitPart, type Trip,
} from "@/lib/nop/books";
import { vendorKey } from "@/lib/nop/bank";

type Done = { ok: true; message: string } | { ok: false; error: string };
const fail = (e: unknown, fallback: string): { ok: false; error: string } => {
  if (e instanceof BooksError) return { ok: false, error: e.message };
  const m = (e as Error)?.message ?? "";
  if (/locked/i.test(m)) return { ok: false, error: "That month is closed. Unlock it first, or fix it with a reversing entry." };
  if (/does not balance/i.test(m)) return { ok: false, error: "That would leave the entry out of balance, so nothing was saved." };
  console.error("[nop] bookkeeping:", m);
  return { ok: false, error: fallback };
};
const done = (message: string): Done => { revalidatePath("/admin/nop", "layout"); return { ok: true, message }; };

export async function previewBank(text: string): Promise<{ ok: true; rows: PreviewRow[]; errors: string[] } | { ok: false; error: string }> {
  await requireNopOwner();
  try { const r = await previewBankImport(String(text ?? "").slice(0, 5_000_000)); return { ok: true, ...r }; } catch (e) { return fail(e, "The file could not be read."); }
}
export async function importBank(text: string, fileName: string, includePossible: number[]): Promise<{ ok: true; summary: ImportSummary } | { ok: false; error: string }> {
  const a = await requireNopOwner();
  try { const s = await commitBankImport(String(text ?? "").slice(0, 5_000_000), String(fileName ?? "bank.csv"), (includePossible ?? []).map(Number), a.email); revalidatePath("/admin/nop", "layout"); return { ok: true, summary: s }; }
  catch (e) { return fail(e, "The import failed and nothing was saved."); }
}
export async function recode(lineIds: number[], account: string, propertyCode: string | null, makeRule: boolean, description: string): Promise<Done> {
  const a = await requireNopOwner();
  try {
    const n = await recodeLines(lineIds.map(Number), String(account), propertyCode || null, a.email, makeRule ? vendorKey(description) : undefined);
    return done(`${n} line${n === 1 ? "" : "s"} coded.${makeRule ? " Future lines like this will be suggested the same way." : ""}`);
  } catch (e) { return fail(e, "That did not save."); }
}
export async function accept(lineIds: number[]): Promise<Done> {
  const a = await requireNopOwner();
  try { const r = await acceptLines(lineIds.map(Number), a.email); return done(`${r.accepted} accepted.${r.skipped ? ` ${r.skipped} left: lines marked Ask need an account.` : ""}`); }
  catch (e) { return fail(e, "That did not save."); }
}
export async function split(entryId: number, parts: SplitPart[]): Promise<Done> {
  const a = await requireNopOwner();
  try { await splitEntry(Number(entryId), parts, a.email); return done("Split saved."); } catch (e) { return fail(e, "The split did not save."); }
}
export async function lock(month: string): Promise<Done> {
  const a = await requireNopOwner();
  try { await lockMonth(month, a.email); return done("Month closed."); } catch (e) { return fail(e, "The month was not closed."); }
}
export async function unlock(month: string, reason: string): Promise<Done> {
  const a = await requireNopOwner();
  try { await unlockMonth(month, reason, a.email); return done("Month reopened."); } catch (e) { return fail(e, "The month was not reopened."); }
}
export async function correctClosed(lineId: number, account: string, propertyCode: string | null, date: string): Promise<Done> {
  const a = await requireNopOwner();
  try { const id = await reclassLine(Number(lineId), String(account), propertyCode || null, String(date), a.email); return done(`Correcting entry ${id} added on ${date}. The closed month is unchanged.`); }
  catch (e) { return fail(e, "The correction was not saved."); }
}
export async function addMileage(t: Omit<Trip, "id">): Promise<Done> {
  const a = await requireNopOwner();
  try { await addTrip({ ...t, miles: Number(t.miles) }, a.email); return done("Trip added."); } catch (e) { return fail(e, "The trip was not added."); }
}
export async function removeMileage(id: number): Promise<Done> {
  const a = await requireNopOwner();
  try { await deleteTrip(Number(id), a.email); return done("Trip removed."); } catch (e) { return fail(e, "The trip was not removed."); }
}
export async function removeRule(id: number): Promise<Done> {
  const a = await requireNopOwner();
  if (!db) return { ok: false, error: "The database is not configured." };
  await db.execute(sql`delete from nop.coding_rule where id = ${Number(id)}`);
  await nopAudit(db, a.email, "delete", "coding_rule", id, null, null);
  return done("Rule removed.");
}
