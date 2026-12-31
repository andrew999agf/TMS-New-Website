import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";

/**
 * Update files: facts that arrive after the portal package (an appraisal
 * record, a new insurance policy) loaded the same way the package is, through
 * Settings, so private details never go into the website's code.
 *
 * {
 *   "format": "nop-update-1",
 *   "note": "what this file is",
 *   "properties": [{ "code": "...", "set": { "cad_account": "...", ... }, "values": [{ "year": 2026, "land": 1, "improvements": 1,
 *                    "appraised": 1, "cap_loss": 0, "assessed": 1, "notice": 1, "source": "..." }], "remove_flags": ["CODE"] }],
 *   "answered": [{ "item": "exact wording of an open question", "answer": "..." }],
 *   "insurance": [{ "property": "...", "insurer": "...", "agent": "...", "policy": "...", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD",
 *                   "premium": 1, "status": "active", "lender_named": false, "details": { } }]
 * }
 *
 * Everything is applied in one transaction, and running the same file twice
 * changes nothing the second time.
 */
export class UpdateFileError extends Error {}
export type UpdateResult = { note: string; propertiesChanged: number; valuesSaved: number; flagsRemoved: number; policiesSaved: number; questionsClosed: number };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const ymd = (v: unknown, what: string) => {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new UpdateFileError(`${what} must be a date like 2026-11-24.`);
  return v;
};
const money = (v: unknown, what: string) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UpdateFileError(`${what} must be a number.`);
  return n.toFixed(2);
};
const text = (v: unknown, max = 500) => (v == null || v === "" ? null : String(v).slice(0, max));

export function parseUpdateFile(raw: string): Obj {
  let f: unknown;
  try { f = JSON.parse(raw); } catch { throw new UpdateFileError("That is not an update file (it is not valid JSON)."); }
  if (!isObj(f) || f.format !== "nop-update-1") throw new UpdateFileError("That is not an NOP update file.");
  if (f.properties != null && !Array.isArray(f.properties)) throw new UpdateFileError("\"properties\" must be a list.");
  if (f.insurance != null && !Array.isArray(f.insurance)) throw new UpdateFileError("\"insurance\" must be a list.");
  if (f.answered != null && !Array.isArray(f.answered)) throw new UpdateFileError("\"answered\" must be a list.");
  return f;
}

export async function applyUpdateFile(raw: string, fileName: string, actor: string): Promise<UpdateResult> {
  if (!db) throw new UpdateFileError("The database is not configured.");
  const f = parseUpdateFile(raw);
  const res: UpdateResult = { note: text(f.note, 300) ?? "", propertiesChanged: 0, valuesSaved: 0, flagsRemoved: 0, policiesSaved: 0, questionsClosed: 0 };
  await db.transaction(async (tx) => {
    const propId = async (code: unknown) => {
      const r = rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${String(code ?? "")}`))[0];
      if (!r) throw new UpdateFileError(`No property with the code "${String(code)}".`);
      return Number(r.id);
    };
    for (const p of (f.properties as unknown[] | undefined) ?? []) {
      if (!isObj(p)) throw new UpdateFileError("Each property entry must be an object.");
      const id = await propId(p.code);
      const before = rowsOf<{ details: Obj; flags: string[] }>(await tx.execute(sql`select details, flags from nop.property where id = ${id}`))[0];
      if (p.set != null) {
        if (!isObj(p.set)) throw new UpdateFileError("\"set\" must be an object.");
        const next: Obj = { ...(before.details ?? {}) };
        for (const [k, v] of Object.entries(p.set)) { if (v === null) delete next[k]; else next[k] = v; }
        if (JSON.stringify(next) !== JSON.stringify(before.details ?? {})) {
          await tx.execute(sql`update nop.property set details = ${JSON.stringify(next)}::jsonb where id = ${id}`);
          await nopAudit(tx, actor, "update", "property", id, { details: before.details }, { details: next });
          res.propertiesChanged++;
        }
      }
      for (const v of (p.values as unknown[] | undefined) ?? []) {
        if (!isObj(v)) throw new UpdateFileError("Each value entry must be an object.");
        const year = Number(v.year);
        if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new UpdateFileError("Each value needs a year.");
        const row = {
          land: money(v.land, "land"), improvements: money(v.improvements, "improvements"), appraised: money(v.appraised, "appraised"),
          cap_loss: money(v.cap_loss, "cap_loss"), assessed: money(v.assessed, "assessed"), notice: money(v.notice, "notice"), source: text(v.source, 300),
        };
        const old = rowsOf<Obj>(await tx.execute(sql`select final_land, final_improvements, final_total, cap_loss, assessed, notice_value, source from nop.property_value where property_id = ${id} and tax_year = ${year}`))[0];
        await tx.execute(sql`insert into nop.property_value (property_id, tax_year, notice_value, final_total, final_land, final_improvements, assessed, cap_loss, source)
          values (${id}, ${year}, ${row.notice}, ${row.appraised}, ${row.land}, ${row.improvements}, ${row.assessed}, ${row.cap_loss}, ${row.source})
          on conflict (property_id, tax_year) do update set
            notice_value = coalesce(excluded.notice_value, nop.property_value.notice_value),
            final_total = coalesce(excluded.final_total, nop.property_value.final_total),
            final_land = coalesce(excluded.final_land, nop.property_value.final_land),
            final_improvements = coalesce(excluded.final_improvements, nop.property_value.final_improvements),
            assessed = coalesce(excluded.assessed, nop.property_value.assessed),
            cap_loss = coalesce(excluded.cap_loss, nop.property_value.cap_loss),
            source = coalesce(excluded.source, nop.property_value.source)`);
        const now = rowsOf<Obj>(await tx.execute(sql`select final_land, final_improvements, final_total, cap_loss, assessed, notice_value, source from nop.property_value where property_id = ${id} and tax_year = ${year}`))[0];
        if (JSON.stringify(old ?? null) !== JSON.stringify(now)) {
          await nopAudit(tx, actor, old ? "update" : "create", "property_value", `${id}:${year}`, old ?? null, now);
          res.valuesSaved++;
        }
      }
      const remove = ((p.remove_flags as unknown[] | undefined) ?? []).map(String);
      if (remove.length) {
        const kept = (before.flags ?? []).filter((fl) => !remove.includes(fl.split(":")[0].trim()));
        if (kept.length !== (before.flags ?? []).length) {
          await tx.execute(sql`update nop.property set flags = array(select jsonb_array_elements_text(${JSON.stringify(kept)}::jsonb))::text[] where id = ${id}`);
          await nopAudit(tx, actor, "update", "property", id, { flags: before.flags }, { flags: kept });
          res.flagsRemoved += (before.flags ?? []).length - kept.length;
        }
      }
    }
    for (const i of (f.insurance as unknown[] | undefined) ?? []) {
      if (!isObj(i)) throw new UpdateFileError("Each insurance entry must be an object.");
      const id = await propId(i.property);
      const policy = text(i.policy, 120);
      const start = ymd(i.start, "start"), end = ymd(i.end, "end");
      if (!policy || !start) throw new UpdateFileError("Each policy needs a policy number and a start date.");
      const details = isObj(i.details) ? i.details : {};
      const old = rowsOf<Obj>(await tx.execute(sql`select insurer, agent, ends_on, premium, status, lender_named, details from nop.insurance_policy
        where coalesce(property_id, 0) = ${id} and coalesce(policy_number, '') = ${policy} and coalesce(starts_on, '1900-01-01') = ${start}::date`))[0];
      await tx.execute(sql`insert into nop.insurance_policy (property_id, insurer, agent, policy_number, starts_on, ends_on, premium, lender_named, status, details)
        values (${id}, ${text(i.insurer, 200)}, ${text(i.agent, 200)}, ${policy}, ${start}::date, ${end}::date, ${money(i.premium, "premium")},
          ${typeof i.lender_named === "boolean" ? i.lender_named : null}, ${text(i.status, 200)}, ${JSON.stringify(details)}::jsonb)
        on conflict (coalesce(property_id, 0), coalesce(policy_number, ''), coalesce(starts_on, '1900-01-01')) do update set
          insurer = excluded.insurer, agent = excluded.agent, ends_on = excluded.ends_on, premium = excluded.premium,
          lender_named = excluded.lender_named, status = excluded.status, details = excluded.details`);
      const now = rowsOf<Obj>(await tx.execute(sql`select insurer, agent, ends_on, premium, status, lender_named, details from nop.insurance_policy
        where coalesce(property_id, 0) = ${id} and coalesce(policy_number, '') = ${policy} and coalesce(starts_on, '1900-01-01') = ${start}::date`))[0];
      if (JSON.stringify(old ?? null) !== JSON.stringify(now)) {
        await nopAudit(tx, actor, old ? "update" : "create", "insurance_policy", `${id}:${policy}`, old ?? null, now);
        res.policiesSaved++;
      }
    }
    // Open questions this file answers: [{ "item": "exact wording", "answer": "..." }]. An item not on the list is an error.
    for (const a of (f.answered as unknown[] | undefined) ?? []) {
      if (!isObj(a) || typeof a.item !== "string") throw new UpdateFileError("Each answered entry needs the question's exact wording as \"item\".");
      const answer = text(a.answer, 2000);
      const old = rowsOf<Record<string, unknown>>(await tx.execute(sql`select id, status, answer from nop.open_item where item = ${a.item}`))[0];
      if (!old) throw new UpdateFileError(`No open question reads "${a.item.slice(0, 80)}".`);
      if (old.status === "closed" && old.answer === answer) continue;
      await tx.execute(sql`update nop.open_item set status = 'closed', answer = ${answer}, closed_at = now() where id = ${Number(old.id)}`);
      await nopAudit(tx, actor, "close", "open_item", Number(old.id), { status: old.status, answer: old.answer }, { status: "closed", answer });
      res.questionsClosed++;
    }
    await tx.execute(sql`insert into nop.update_run (actor, file_name, result) values (${actor}, ${fileName.slice(0, 200)}, ${JSON.stringify(res)}::jsonb)`);
  });
  return res;
}
