import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { todayCentral } from "./properties";

/** Insurance by property: every policy, its documents, and a red "No policy on file" for an owned property with no active cover. */

type Obj = Record<string, unknown>;
const ymd = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
export class InsuranceError extends Error {}

export type Policy = {
  id: number; insurer: string | null; agent: string | null; policy: string | null; startsOn: string | null; endsOn: string | null; premium: number | null;
  lenderNamed: boolean | null; status: string | null; details: Obj; state: "active" | "future" | "expired" | "placeholder";
};
export type PropertyInsurance = { code: string; address: string; owned: boolean; active: Policy | null; policies: Policy[]; documents: { id: number; title: string }[] };

export async function insuranceByProperty(): Promise<PropertyInsurance[]> {
  if (!db) return [];
  const today = todayCentral();
  const props = rowsOf<Obj>(await db.execute(sql`select id, code, address, status from nop.property where status <> 'prospect' order by id`));
  const out: PropertyInsurance[] = [];
  for (const p of props) {
    const pol = rowsOf<Obj>(await db.execute(sql`select * from nop.insurance_policy where property_id = ${Number(p.id)} order by starts_on desc nulls last, id desc`)).map((x): Policy => {
      const s = ymd(x.starts_on), e = ymd(x.ends_on);
      const state = !x.policy_number && !s ? "placeholder" : s && s > today ? "future" : e && e < today ? "expired" : "active";
      return { id: Number(x.id), insurer: (x.insurer as string) ?? null, agent: (x.agent as string) ?? null, policy: (x.policy_number as string) ?? null, startsOn: s, endsOn: e,
        premium: x.premium == null ? null : Math.round(Number(x.premium) * 100), lenderNamed: x.lender_named == null ? null : !!x.lender_named, status: (x.status as string) ?? null, details: (x.details ?? {}) as Obj, state };
    });
    const real = pol.filter((x) => x.state !== "placeholder");
    const docs = rowsOf<Obj>(await db.execute(sql`select id, title from nop.document where property_id = ${Number(p.id)} and category = 'Insurance' and deleted_at is null and upload_state = 'ready' order by uploaded_at desc`));
    out.push({ code: String(p.code), address: String(p.address), owned: p.status === "owned", active: real.find((x) => x.state === "active") ?? null, policies: real.length ? real : pol.filter(() => false), documents: docs.map((d) => ({ id: Number(d.id), title: String(d.title) })) });
  }
  return out;
}

export type PolicyInput = { id?: number | null; propertyCode: string; insurer: string; agent: string; policy: string; startsOn: string; endsOn: string; premium: string; limits: string; deductible: string; liability: string; lenderNamed: "yes" | "no" | "unknown"; lender: string; notes: string };

export async function savePolicy(i: PolicyInput, actor: string): Promise<void> {
  if (!db) throw new InsuranceError("No database.");
  if (i.insurer.trim().length < 2) throw new InsuranceError("Enter the insurer.");
  if (i.policy.trim().length < 2) throw new InsuranceError("Enter the policy number.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(i.endsOn)) throw new InsuranceError("Enter the policy's start and end dates.");
  if (i.endsOn <= i.startsOn) throw new InsuranceError("The end date must be after the start date.");
  const premium = i.premium.trim() ? Number(i.premium.replace(/[$,\s]/g, "")) : null;
  if (premium != null && !Number.isFinite(premium)) throw new InsuranceError("The premium must be a number.");
  await db.transaction(async (tx) => {
    const p = rowsOf<Obj>(await tx.execute(sql`select id from nop.property where code = ${i.propertyCode}`))[0];
    if (!p) throw new InsuranceError("Choose the property.");
    const details: Obj = {};
    if (i.limits.trim()) details.building_limits_text = i.limits.trim();
    if (i.deductible.trim()) details.deductible = i.deductible.trim();
    if (i.liability.trim()) details.liability = i.liability.trim();
    if (i.lender.trim()) details.lender = i.lender.trim();
    if (i.notes.trim()) details.notes = i.notes.trim();
    const lender = i.lenderNamed === "unknown" ? null : i.lenderNamed === "yes";
    if (i.id) {
      const before = rowsOf<Obj>(await tx.execute(sql`select * from nop.insurance_policy where id = ${i.id}`))[0];
      if (!before) throw new InsuranceError("Unknown policy.");
      await tx.execute(sql`update nop.insurance_policy set property_id = ${Number(p.id)}, insurer = ${i.insurer.trim()}, agent = ${i.agent.trim() || null}, policy_number = ${i.policy.trim()}, starts_on = ${i.startsOn}, ends_on = ${i.endsOn},
        premium = ${premium == null ? null : premium.toFixed(2)}, lender_named = ${lender}, status = 'active', details = details || ${JSON.stringify(details)}::jsonb where id = ${i.id}`);
      await nopAudit(tx, actor, "update", "insurance_policy", i.id, before, { ...i, premium });
    } else {
      const r = rowsOf<Obj>(await tx.execute(sql`insert into nop.insurance_policy (property_id, insurer, agent, policy_number, starts_on, ends_on, premium, lender_named, status, details)
        values (${Number(p.id)}, ${i.insurer.trim()}, ${i.agent.trim() || null}, ${i.policy.trim()}, ${i.startsOn}, ${i.endsOn}, ${premium == null ? null : premium.toFixed(2)}, ${lender}, 'active', ${JSON.stringify(details)}::jsonb)
        on conflict (coalesce(property_id, 0), coalesce(policy_number, ''), coalesce(starts_on, '1900-01-01')) do nothing returning id`))[0];
      if (!r) throw new InsuranceError("That policy, with that start date, is already on file.");
      await nopAudit(tx, actor, "create", "insurance_policy", Number(r.id), null, { ...i, premium });
    }
  });
}
