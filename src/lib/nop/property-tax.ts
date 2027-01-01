import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { propertyShortName } from "./statements";

/** Property tax by property and year: notice, protest, final value, bill, date paid, receipt, and what the books show paid. */

type Obj = Record<string, unknown>;
export class PropertyTaxError extends Error {}
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));
const cents = (v: unknown) => (v == null ? null : Math.round(Number(v) * 100));
export const PROTEST_STATUSES = ["Not protested", "Filed", "Hearing set", "Settled", "Decided", "Withdrawn"] as const;

export type TaxYearRow = { year: number; notice: number | null; protest: string | null; final: number | null; billed: number | null; paidOn: string | null; paidInBooks: number; receipts: { id: number; title: string }[] };
export type PropertyTax = { code: string; name: string; county: string | null; status: string; years: TaxYearRow[] };

export async function propertyTax(): Promise<PropertyTax[]> {
  if (!db) return [];
  const props = rowsOf<Obj>(await db.execute(sql`select id, code, address, county, status from nop.property where status in ('owned', 'sold') order by id`));
  const vals = rowsOf<Obj>(await db.execute(sql`select * from nop.property_value`));
  const paid = rowsOf<Obj>(await db.execute(sql`select l.property_id, extract(year from e.entry_date)::int y, sum(l.debit - l.credit) v from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' where l.account_number = '6500' group by 1, 2`));
  const docs = rowsOf<Obj>(await db.execute(sql`select id, title, tax_year, property_id from nop.document where category = 'Property tax' and deleted_at is null and upload_state = 'ready' order by uploaded_at`));
  return props.map((p) => {
    const pid = Number(p.id);
    const years = new Set<number>([...vals.filter((v) => Number(v.property_id) === pid).map((v) => Number(v.tax_year)), ...paid.filter((x) => Number(x.property_id) === pid).map((x) => Number(x.y))]);
    return {
      code: String(p.code), name: propertyShortName(String(p.address)), county: (p.county as string) ?? null, status: String(p.status),
      years: [...years].sort((a, b) => b - a).map((y) => {
        const v = vals.find((x) => Number(x.property_id) === pid && Number(x.tax_year) === y);
        // Tax for a year is paid by January 31 of the next year, so count payments made in either year.
        const inBooks = paid.filter((x) => Number(x.property_id) === pid && (Number(x.y) === y || Number(x.y) === y + 1)).reduce((t, x) => t + (cents(x.v) ?? 0), 0);
        return { year: y, notice: cents(v?.notice_value), protest: (v?.protest_status as string) ?? null, final: cents(v?.final_total), billed: cents(v?.tax_billed), paidOn: ymd(v?.tax_paid_on), paidInBooks: inBooks,
          receipts: docs.filter((d) => Number(d.property_id) === pid && Number(d.tax_year) === y).map((d) => ({ id: Number(d.id), title: String(d.title) })) };
      }),
    };
  });
}

export type TaxYearInput = { code: string; year: number; notice: number | null; protest: string | null; final: number | null; billed: number | null; paidOn: string | null };

export async function saveTaxYear(i: TaxYearInput, actor: string): Promise<void> {
  if (!db) throw new PropertyTaxError("No database.");
  if (!Number.isInteger(i.year) || i.year < 2000 || i.year > 2100) throw new PropertyTaxError("Enter the tax year.");
  for (const [label, v] of [["Notice value", i.notice], ["Final value", i.final], ["Tax bill", i.billed]] as const) if (v != null && (!Number.isFinite(v) || v < 0)) throw new PropertyTaxError(`${label} must be a dollar amount.`);
  if (i.paidOn && !/^\d{4}-\d{2}-\d{2}$/.test(i.paidOn)) throw new PropertyTaxError("The date paid is not a date.");
  if (i.protest && !(PROTEST_STATUSES as readonly string[]).includes(i.protest)) throw new PropertyTaxError("Choose a protest status.");
  const d = (c: number | null) => (c == null ? null : (c / 100).toFixed(2));
  await db.transaction(async (tx) => {
    const p = rowsOf<Obj>(await tx.execute(sql`select id from nop.property where code = ${i.code}`))[0];
    if (!p) throw new PropertyTaxError("Unknown property.");
    const before = rowsOf<Obj>(await tx.execute(sql`select notice_value, protest_status, final_total, tax_billed, tax_paid_on from nop.property_value where property_id = ${p.id as number} and tax_year = ${i.year}`))[0] ?? null;
    await tx.execute(sql`insert into nop.property_value (property_id, tax_year, notice_value, protest_status, final_total, tax_billed, tax_paid_on)
      values (${p.id as number}, ${i.year}, ${d(i.notice)}, ${i.protest}, ${d(i.final)}, ${d(i.billed)}, ${i.paidOn}::date)
      on conflict (property_id, tax_year) do update set notice_value = excluded.notice_value, protest_status = excluded.protest_status, final_total = excluded.final_total, tax_billed = excluded.tax_billed, tax_paid_on = excluded.tax_paid_on`);
    await nopAudit(tx, actor, before ? "update" : "create", "property_tax", `${i.code}:${i.year}`, before, { notice: d(i.notice), protest: i.protest, final: d(i.final), billed: d(i.billed), paidOn: i.paidOn });
  });
}
