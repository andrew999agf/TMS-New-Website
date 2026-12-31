"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireNopOwner } from "@/lib/nop/guard";
import { createNopTables, nopTablesReady } from "@/lib/nop/setup";
import { ImportMismatch, importSeeds, recordFailedImport, validateSeeds, type SeedSet } from "@/lib/nop/import";
import type { Check } from "@/lib/nop/totals";
import { canEncrypt, encryptText, maskEin, normalizeEin } from "@/lib/nop/crypto";
import { nopAudit, rowsOf } from "@/lib/nop/audit";
import { fileLink, refileDocument, restoreDocument, trashDocument } from "@/lib/nop/files";
import { UpdateFileError, applyUpdateFile } from "@/lib/nop/update";
import { completeTask } from "@/lib/nop/overview";

type Done = { ok: true; message: string } | { ok: false; error: string };

/**
 * Create the NOP tables. Only adds: a new `nop` section of the database, with
 * "create … if not exists" throughout; nothing existing is changed or removed.
 * Safe to press again.
 */
export async function setupNop(): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    await createNopTables(actor.email);
    revalidatePath("/admin/nop", "layout");
    return { ok: true, message: "The NOP tables are ready." };
  } catch (e) {
    console.error("[nop] setup failed:", (e as Error).message);
    return { ok: false, error: "Setting up the tables failed. Nothing was changed." };
  }
}

export type ImportOutcome =
  | { ok: true; inserted: Record<string, number>; checks: Check[] }
  | { ok: false; error: string; checks?: Check[] };

/** Load seed 01–13 (read from the portal package in the browser). All or nothing; every control total must match. */
export async function importNop(files: Record<string, unknown>): Promise<ImportOutcome> {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) return { ok: false, error: "Set up the NOP tables first (step 1 above)." };
  const problems = validateSeeds(files);
  if (problems.length) return { ok: false, error: problems.join(". ") };
  try {
    const r = await importSeeds(files as SeedSet, actor.email);
    revalidatePath("/admin/nop", "layout");
    return { ok: true, inserted: r.inserted, checks: r.checks };
  } catch (e) {
    if (e instanceof ImportMismatch) {
      await recordFailedImport(actor.email, "a control total did not match", e.checks);
      return { ok: false, error: "The numbers did not match the control totals, so nothing was imported.", checks: e.checks };
    }
    console.error("[nop] import failed:", (e as Error).message);
    await recordFailedImport(actor.email, (e as Error).message.slice(0, 200), []);
    return { ok: false, error: "The import failed and was undone. Nothing was changed." };
  }
}

/** Store the company's EIN, encrypted. Only the last four digits are ever shown again. */
export async function saveEin(input: string): Promise<Done> {
  const actor = await requireNopOwner();
  if (!db) return { ok: false, error: "The database is not configured." };
  if (!canEncrypt()) return { ok: false, error: "The encryption key (NOP_DATA_KEY) is not set yet, so the EIN cannot be stored safely." };
  const ein = normalizeEin(input);
  if (!ein) return { ok: false, error: "An EIN has nine digits, like 12-3456789." };
  const before = rowsOf<{ ein_last4: string | null }>(await db.execute(sql`select ein_last4 from nop.company where id = 1`))[0];
  if (!before) return { ok: false, error: "Import the company's data first." };
  const last4 = ein.slice(-4);
  await db.execute(sql`update nop.company set ein_encrypted = ${encryptText(ein)}, ein_last4 = ${last4}, updated_at = now() where id = 1`);
  await nopAudit(db, actor.email, "update", "company.ein", 1, { ein: maskEin(before.ein_last4) }, { ein: maskEin(last4) });
  revalidatePath("/admin/nop/settings");
  return { ok: true, message: `Saved. It shows as ${maskEin(last4)}.` };
}

/** A link to one private document that works for five minutes, for this owner only. */
export async function documentLink(id: number, download = false): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const actor = await requireNopOwner();
  if (!Number.isInteger(id)) return { ok: false, error: "Unknown document." };
  return { ok: true, url: fileLink(id, actor.id) + (download ? "&download=1" : "") };
}

/** The notes page of the financial statements for one year (plain text; blank lines start new paragraphs). */
export async function saveStatementNotes(year: number, body: string): Promise<Done> {
  const actor = await requireNopOwner();
  if (!db) return { ok: false, error: "The database is not configured." };
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { ok: false, error: "Unknown year." };
  const text = String(body ?? "").slice(0, 20000);
  const before = rowsOf<{ body: string }>(await db.execute(sql`select body from nop.statement_note where year = ${year}`))[0]?.body ?? null;
  await db.execute(sql`insert into nop.statement_note (year, body, updated_by) values (${year}, ${text}, ${actor.email})
    on conflict (year) do update set body = excluded.body, updated_by = excluded.updated_by, updated_at = now()`);
  await nopAudit(db, actor.email, "update", "statement_notes", year, before == null ? null : { chars: before.length }, { chars: text.length });
  revalidatePath("/admin/nop/reports");
  return { ok: true, message: "Notes saved." };
}

/** Load an update file (a later appraisal record, a new policy). Same file twice changes nothing. */
export async function importUpdateFile(text: string, fileName: string): Promise<Done> {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) return { ok: false, error: "Run \"Set up NOP\" first." };
  try {
    const r = await applyUpdateFile(String(text ?? "").slice(0, 2_000_000), String(fileName ?? "update.json"), actor.email);
    revalidatePath("/admin/nop", "layout");
    const parts = [`${r.propertiesChanged} propert${r.propertiesChanged === 1 ? "y" : "ies"} updated`, `${r.valuesSaved} yearly value${r.valuesSaved === 1 ? "" : "s"} saved`, `${r.policiesSaved} insurance polic${r.policiesSaved === 1 ? "y" : "ies"} saved`, `${r.flagsRemoved} warning${r.flagsRemoved === 1 ? "" : "s"} cleared`, ...(r.questionsClosed ? [`${r.questionsClosed} open question${r.questionsClosed === 1 ? "" : "s"} closed`] : [])];
    const nothing = !r.propertiesChanged && !r.valuesSaved && !r.policiesSaved && !r.flagsRemoved && !r.questionsClosed;
    return { ok: true, message: nothing ? "Already loaded: nothing changed." : `Loaded${r.note ? ` (${r.note})` : ""}: ${parts.join(", ")}.` };
  } catch (e) {
    if (e instanceof UpdateFileError) return { ok: false, error: e.message };
    console.error("[nop] update file:", (e as Error).message);
    return { ok: false, error: "The update file could not be loaded; nothing was changed." };
  }
}

/** Documents: move to the trash, bring back, or change how one is filed. */
export async function trashDoc(id: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await trashDocument(id, actor.email); revalidatePath("/admin/nop/documents"); return { ok: true, message: "Moved to the trash. It can be restored for 30 days." }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}
export async function restoreDoc(id: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await restoreDocument(id, actor.email); revalidatePath("/admin/nop/documents"); return { ok: true, message: "Restored." }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}
export async function refileDoc(id: number, input: { title: string; category: string; propertyCode: string | null; taxYear: number | null; highlyConfidential: boolean }): Promise<Done> {
  const actor = await requireNopOwner();
  try { await refileDocument(id, input, actor.email); revalidatePath("/admin/nop/documents"); return { ok: true, message: "Saved." }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Overview: mark a due item done. */
export async function markTaskDone(id: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await completeTask(id, actor.email); revalidatePath("/admin/nop"); return { ok: true, message: "Done." }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}
