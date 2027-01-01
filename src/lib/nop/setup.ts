import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { NOP_DDL } from "./ddl";
import { nopAudit, rowsOf } from "./audit";

/** Have the NOP tables been created in this database yet? */
export async function nopTablesReady(): Promise<boolean> {
  if (!db) return false;
  try {
    const r = rowsOf<{ ok: boolean }>(await db.execute(sql`select to_regclass('nop.import_run') is not null and to_regclass('nop.file_chunk') is not null and to_regclass('nop.audit_log') is not null and to_regclass('nop.statement_note') is not null and to_regclass('nop.bank_import') is not null and to_regclass('nop.update_run') is not null
      and exists (select 1 from information_schema.columns where table_schema = 'nop' and table_name = 'asset' and column_name = 'location')
      and to_regclass('nop.package_link') is not null and to_regclass('nop.reminder_run') is not null
      and exists (select 1 from information_schema.columns where table_schema = 'nop' and table_name = 'email_log' and column_name = 'kind')
      and exists (select 1 from information_schema.columns where table_schema = 'nop' and table_name = 'document' and column_name = 'prospect_id') as ok`));
    return !!r[0]?.ok;
  } catch {
    return false;
  }
}

/** Create (or bring up to date) every NOP table, in one transaction. Safe to run again. */
export async function createNopTables(actor: string): Promise<void> {
  if (!db) throw new Error("The database is not configured.");
  await db.transaction(async (tx) => {
    // "already exists, skipping" notices are expected when this runs again; keep them out of the server log.
    await tx.execute(sql.raw("set local client_min_messages = warning"));
    for (const stmt of NOP_DDL) await tx.execute(sql.raw(stmt));
    await nopAudit(tx, actor, "setup", "database", null, null, { statements: NOP_DDL.length });
  });
}

export type NopStatus = { ready: boolean; seeded: boolean; lastImport: { at: string; result: string; actor: string } | null };
export async function nopStatus(): Promise<NopStatus> {
  const ready = await nopTablesReady();
  if (!ready || !db) return { ready, seeded: false, lastImport: null };
  const seeded = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from nop.journal_entry where source = 'seed-2026'`))[0]?.n > 0;
  const last = rowsOf<{ at: Date; result: string; actor: string }>(await db.execute(sql`select at, result, actor from nop.import_run order by id desc limit 1`))[0];
  return { ready, seeded, lastImport: last ? { at: new Date(last.at).toISOString(), result: last.result, actor: last.actor } : null };
}
