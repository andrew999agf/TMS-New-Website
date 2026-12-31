import "server-only";
import { sql, type SQL } from "drizzle-orm";

/** Anything that can run a SQL statement: the database, or a transaction. */
export type Runner = { execute: (q: SQL) => Promise<unknown> };

/**
 * NOP's own audit log: who changed what, when, with the before and after
 * values. Never pass a full tax ID or account number here; mask first.
 */
export async function nopAudit(run: Runner, actor: string, action: string, entity: string, entityId: string | number | null, before: unknown, after: unknown): Promise<void> {
  await run.execute(sql`insert into nop.audit_log (actor, action, entity, entity_id, before, after)
    values (${actor}, ${action}, ${entity}, ${entityId == null ? null : String(entityId)}, ${before == null ? null : JSON.stringify(before)}::jsonb, ${after == null ? null : JSON.stringify(after)}::jsonb)`);
}

/** Rows from db.execute(), whatever shape the driver returns. */
export function rowsOf<T = Record<string, unknown>>(r: unknown): T[] {
  if (Array.isArray(r)) return r as T[];
  const rows = (r as { rows?: T[] })?.rows;
  return Array.isArray(rows) ? rows : [];
}
