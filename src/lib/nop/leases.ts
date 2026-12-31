import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { isOwnerTransfer } from "./bank";
import { todayCentral } from "./properties";

/**
 * Leases: monthly charges, payments applied oldest charge first, balance due,
 * the yearly triple-net true-up, and late fees that are only suggested.
 * Rent paid lines come from the books (account 4000 for rent NOP collects,
 * 6550 for rent NOP pays), so nothing is entered twice.
 */

type Obj = Record<string, unknown>;
const ymd = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const OWNER_ACCOUNTS = ["0394"];
export class LeaseError extends Error {}

export type LeaseRow = {
  id: number; code: string; direction: string; status: string; rentType: string; propertyCode: string; address: string; propertyType: string;
  party: string | null; relatedParty: boolean; base: number; nnn: number; deposit: number; dueDay: number; startsOn: string | null; endsOn: string | null;
  details: Obj; marketSupport: { note: string; on: string; documentId?: number | null }[]; signedDocumentId: number | null; balance: number;
};

const SELECT = sql`select l.*, p.code as property_code, p.address, p.type as property_type, p.flags, ct.name as contact_name from nop.lease l
  join nop.property p on p.id = l.property_id left join nop.contact ct on ct.id = l.counterparty_id`;

function toLease(r: Obj, balance = 0): LeaseRow {
  const d = (r.details ?? {}) as Obj;
  return {
    id: Number(r.id), code: String(r.code), direction: String(r.direction), status: String(r.status), rentType: String(r.rent_type),
    propertyCode: String(r.property_code), address: String(r.address), propertyType: String(r.property_type),
    party: (r.contact_name as string) ?? (d.tenant as string) ?? (d.landlord as string) ?? null, relatedParty: !!r.related_party,
    base: c(r.base_rent), nnn: c(r.nnn_estimate), deposit: c(r.deposit), dueDay: Number(r.due_day ?? 1), startsOn: ymd(r.starts_on), endsOn: ymd(r.ends_on),
    details: d, marketSupport: Array.isArray(r.market_support) ? (r.market_support as LeaseRow["marketSupport"]) : [],
    signedDocumentId: d.signed_document_id ? Number(d.signed_document_id) : null, balance,
  };
}

/** The month charges start: the lease's start, or the first month of the books when the lease has no start date. */
async function chargeStart(r: Obj): Promise<string> {
  const s = ymd(r.starts_on);
  if (s) return s;
  const first = rowsOf<Obj>(await db!.execute(sql`select min(entry_date) d from nop.journal_entry`))[0]?.d;
  return `${(ymd(first) ?? todayCentral()).slice(0, 7)}-01`;
}

/** Create monthly charges for active leases through the current month (idempotent). */
export async function syncCharges(): Promise<void> {
  if (!db) return;
  const today = todayCentral();
  const leases = rowsOf<Obj>(await db.execute(sql`select * from nop.lease where status in ('active','month_to_month') and direction in ('nop_collecting','nop_paying')`));
  for (const l of leases) {
    const start = await chargeStart(l);
    const end = ymd(l.ends_on) && l.status !== "month_to_month" ? (ymd(l.ends_on) as string) : today;
    const stop = end < today ? end : today;
    let y = Number(start.slice(0, 4)), m = Number(start.slice(5, 7));
    while (`${y}-${String(m).padStart(2, "0")}` <= stop.slice(0, 7)) {
      const due = `${y}-${String(m).padStart(2, "0")}-${String(Math.min(Number(l.due_day ?? 1), lastDay(y, m))).padStart(2, "0")}`;
      if (due >= start.slice(0, 7) + "-01") {
        await db.execute(sql`insert into nop.rent_charge (lease_id, due, kind, amount) values (${Number(l.id)}, ${due}, 'base', ${l.base_rent as string}) on conflict do nothing`);
        if (c(l.nnn_estimate) > 0) await db.execute(sql`insert into nop.rent_charge (lease_id, due, kind, amount) values (${Number(l.id)}, ${due}, 'nnn', ${l.nnn_estimate as string}) on conflict do nothing`);
      }
      if (m === 12) { y++; m = 1; } else m++;
    }
  }
}

/** Rent lines in the books that belong to a lease (its own lines, or its property's when it is the only lease of its kind there). */
type Run = Pick<NonNullable<typeof db>, "execute">;
async function paymentLines(lease: Obj, run: Run = db!): Promise<Obj[]> {
  const collecting = lease.direction === "nop_collecting";
  const account = collecting ? "4000" : "6550";
  const others = Number(rowsOf<Obj>(await run.execute(sql`select count(*)::int n from nop.lease where property_id = ${Number(lease.property_id)} and direction = ${lease.direction as string} and id <> ${Number(lease.id)} and status in ('active','month_to_month','ended')`))[0]?.n ?? 0);
  return rowsOf<Obj>(await run.execute(sql`
    select jl.id, e.entry_date, ${collecting ? sql`jl.credit - jl.debit` : sql`jl.debit - jl.credit`} as amount, jl.vendor, jl.note, b.description as bank_description,
      (select coalesce(sum(rp.amount), 0) from nop.rent_payment rp where rp.journal_line_id = jl.id) as applied
    from nop.journal_line jl join nop.journal_entry e on e.id = jl.entry_id left join nop.bank_txn b on b.id = e.bank_txn_id
    where jl.account_number = ${account} and (jl.lease_id = ${Number(lease.id)} or (jl.lease_id is null and ${others === 0} and jl.property_id = ${Number(lease.property_id)}))
    order by e.entry_date, jl.id`));
}

/** Apply payments to the oldest unpaid charges. A payment may cover several charges, or part of one. */
export async function applyPayments(leaseId: number): Promise<void> {
  if (!db) return;
  await db.transaction(async (tx) => {
    const lease = rowsOf<Obj>(await tx.execute(sql`select * from nop.lease where id = ${leaseId} for update`))[0];
    if (!lease) return;
    const lines = (await paymentLines(lease, tx)).filter((p) => c(p.amount) - c(p.applied) > 0);
    if (!lines.length) return;
    const charges = rowsOf<Obj>(await tx.execute(sql`
      select ch.id, ch.amount, (select coalesce(sum(rp.amount), 0) from nop.rent_payment rp where rp.charge_id = ch.id) as paid
      from nop.rent_charge ch where ch.lease_id = ${leaseId} and ch.waived_reason is null and ch.amount > 0 order by ch.due, case ch.kind when 'base' then 0 when 'nnn' then 1 else 2 end, ch.id`));
    let ci = 0;
    for (const p of lines) {
      let left = c(p.amount) - c(p.applied);
      while (left > 0 && ci < charges.length) {
        const open = c(charges[ci].amount) - c(charges[ci].paid);
        if (open <= 0) { ci++; continue; }
        const use = Math.min(open, left);
        await tx.execute(sql`insert into nop.rent_payment (charge_id, journal_line_id, amount) values (${Number(charges[ci].id)}, ${Number(p.id)}, ${(use / 100).toFixed(2)})`);
        charges[ci].paid = (c(charges[ci].paid) + use) / 100;
        left -= use;
      }
    }
  });
}

export type ChargeRow = { id: number; due: string; kind: string; amount: number; paid: number; waived: string | null; lateDays: number };
export type PaymentRow = { lineId: number; date: string; amount: number; applied: number; from: string; personal: boolean };

export async function leases(direction?: string): Promise<LeaseRow[]> {
  if (!db) return [];
  await syncCharges();
  const rows = rowsOf<Obj>(await db.execute(sql`${SELECT} ${direction ? sql`where l.direction = ${direction}` : sql``} order by l.id`));
  const out: LeaseRow[] = [];
  for (const r of rows) {
    await applyPayments(Number(r.id));
    out.push(toLease(r, await balanceDue(Number(r.id))));
  }
  return out;
}

async function balanceDue(leaseId: number): Promise<number> {
  const today = todayCentral();
  const r = rowsOf<Obj>(await db!.execute(sql`
    select coalesce(sum(ch.amount), 0) - coalesce((select sum(rp.amount) from nop.rent_payment rp join nop.rent_charge c2 on c2.id = rp.charge_id where c2.lease_id = ${leaseId}), 0) v
    from nop.rent_charge ch where ch.lease_id = ${leaseId} and ch.waived_reason is null and ch.due <= ${today}`))[0];
  return c(r?.v);
}

export type LeaseDetail = { lease: LeaseRow; flags: string[]; charges: ChargeRow[]; payments: PaymentRow[]; credit: number; lateFees: LateSuggestion[]; documents: { id: number; title: string; category: string }[] };

export async function leaseDetail(code: string): Promise<LeaseDetail | null> {
  if (!db) return null;
  await syncCharges();
  const r = rowsOf<Obj>(await db.execute(sql`${SELECT} where l.code = ${code}`))[0];
  if (!r) return null;
  await applyPayments(Number(r.id));
  const today = todayCentral();
  const charges = rowsOf<Obj>(await db.execute(sql`
    select ch.id, ch.due, ch.kind, ch.amount, ch.waived_reason, (select coalesce(sum(rp.amount), 0) from nop.rent_payment rp where rp.charge_id = ch.id) as paid
    from nop.rent_charge ch where ch.lease_id = ${Number(r.id)} order by ch.due desc, ch.kind`)).map((x): ChargeRow => {
      const due = ymd(x.due) as string;
      const open = c(x.amount) - c(x.paid);
      const lateDays = open > 0 && !x.waived_reason && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 86400000) : 0;
      return { id: Number(x.id), due, kind: String(x.kind), amount: c(x.amount), paid: c(x.paid), waived: (x.waived_reason as string) ?? null, lateDays };
    });
  const related = !!r.related_party;
  const payments = (await paymentLines(r)).map((p): PaymentRow => {
    const from = String(p.bank_description ?? p.vendor ?? "");
    return { lineId: Number(p.id), date: ymd(p.entry_date) as string, amount: c(p.amount), applied: c(p.applied), from, personal: related && r.direction === "nop_collecting" && isOwnerTransfer(from, OWNER_ACCOUNTS) };
  });
  const lease = toLease(r, await balanceDue(Number(r.id)));
  const docs = rowsOf<Obj>(await db.execute(sql`select id, title, category from nop.document where lease_id = ${Number(r.id)} and deleted_at is null and upload_state = 'ready' order by uploaded_at desc`));
  return {
    lease, flags: (r.flags as string[]) ?? [], charges, payments,
    credit: payments.reduce((t, p) => t + (p.amount - p.applied), 0),
    lateFees: await lateFeeSuggestions(r, charges),
    documents: docs.map((d) => ({ id: Number(d.id), title: String(d.title), category: String(d.category) })),
  };
}

/* ---------- late fees: suggested only, never more than the rule allows ---------- */

export type LateSuggestion = { chargeId: number; due: string; rent: number; amount: number; basis: string };

/** The current limit from the approved (or loaded) tax and law rules: percent of rent and full days late. */
async function lateFeeLimit(): Promise<{ percent: number; afterDays: number; source: string } | null> {
  const r = rowsOf<Obj>(await db!.execute(sql`select payload from nop.tax_rule_set where status <> 'retired' order by (status = 'approved') desc, tax_year desc, version desc limit 1`))[0];
  const rule = ((r?.payload as Obj)?.rules as Obj[] | undefined)?.find((x) => x.key === "tx_residential_late_fee_safe_harbor");
  if (!rule) return null;
  const text = String(rule.value ?? "");
  const pct = /(\d+(?:\.\d+)?)\s*%/.exec(text), days = /(\d+)\s*full days/.exec(text);
  return pct ? { percent: Number(pct[1]), afterDays: days ? Number(days[1]) : 2, source: String(rule.source ?? "") } : null;
}

async function lateFeeSuggestions(lease: Obj, charges: ChargeRow[]): Promise<LateSuggestion[]> {
  if (lease.direction !== "nop_collecting" || lease.property_type !== "single_family") return [];
  const terms = (lease.details as Obj)?.late_fee as { percent?: number; amount?: number; after_days?: number } | undefined;
  if (!terms) return [];
  const limit = await lateFeeLimit();
  const dismissed = new Set(((lease.details as Obj)?.late_fee_dismissed as number[] | undefined) ?? []);
  const hasLate = new Set(charges.filter((x) => x.kind === "late").map((x) => x.due));
  const rent = c(lease.base_rent);
  const out: LateSuggestion[] = [];
  for (const ch of charges.filter((x) => x.kind === "base" && x.amount - x.paid > 0 && !x.waived)) {
    const after = Math.max(terms.after_days ?? 0, limit?.afterDays ?? 2);
    if (ch.lateDays <= after || dismissed.has(ch.id) || hasLate.has(ch.due)) continue;
    let fee = terms.amount != null ? Math.round(terms.amount * 100) : Math.round(((terms.percent ?? 0) / 100) * (ch.amount - ch.paid));
    let basis = terms.amount != null ? "the lease's late fee" : `${terms.percent}% of the unpaid rent, per the lease`;
    if (limit) {
      const cap = Math.floor((limit.percent / 100) * rent);
      if (fee > cap) { fee = cap; basis = `capped at ${limit.percent}% of the monthly rent, the current limit in the tax and law rules`; }
    }
    if (fee > 0) out.push({ chargeId: ch.id, due: ch.due, rent: ch.amount, amount: fee, basis });
  }
  return out;
}

export async function approveLateFee(code: string, chargeId: number, actor: string): Promise<void> {
  const d = await leaseDetail(code);
  const s = d?.lateFees.find((x) => x.chargeId === chargeId);
  if (!d || !s) throw new LeaseError("That late fee is no longer suggested.");
  await db!.transaction(async (tx) => {
    const id = rowsOf<Obj>(await tx.execute(sql`insert into nop.rent_charge (lease_id, due, kind, amount) values (${d.lease.id}, ${s.due}, 'late', ${(s.amount / 100).toFixed(2)}) returning id`))[0]?.id;
    await nopAudit(tx, actor, "approve_late_fee", "rent_charge", Number(id), null, { lease: code, due: s.due, amount: s.amount / 100, basis: s.basis });
  });
}

export async function dismissLateFee(code: string, chargeId: number, actor: string): Promise<void> {
  await db!.transaction(async (tx) => {
    await tx.execute(sql`update nop.lease set details = jsonb_set(details, '{late_fee_dismissed}', coalesce(details->'late_fee_dismissed', '[]'::jsonb) || ${JSON.stringify([chargeId])}::jsonb) where code = ${code}`);
    await nopAudit(tx, actor, "dismiss_late_fee", "lease", code, null, { charge: chargeId });
  });
}

export async function waiveCharge(chargeId: number, reason: string, actor: string): Promise<void> {
  if (reason.trim().length < 5) throw new LeaseError("Say why the charge is waived.");
  await db!.transaction(async (tx) => {
    const paid = c(rowsOf<Obj>(await tx.execute(sql`select coalesce(sum(amount), 0) v from nop.rent_payment where charge_id = ${chargeId}`))[0]?.v);
    if (paid > 0) throw new LeaseError("Part of this charge is already paid, so it cannot be waived.");
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.rent_charge set waived_reason = ${reason.trim()} where id = ${chargeId} and waived_reason is null returning id, due, kind, amount`))[0];
    if (!r) throw new LeaseError("That charge is not open.");
    await nopAudit(tx, actor, "waive", "rent_charge", chargeId, { waived: false }, { waived_reason: reason.trim(), due: ymd(r.due), kind: r.kind, amount: r.amount });
  });
}

/* ---------- triple-net true-up ---------- */

export type TrueUp = { year: number; share: number; estimateBilled: number; taxes: number; insurance: number; actualShare: number; difference: number; existingCharge: number | null };

export async function trueUp(code: string, year: number): Promise<TrueUp | null> {
  if (!db) return null;
  const l = rowsOf<Obj>(await db.execute(sql`select * from nop.lease where code = ${code}`))[0];
  if (!l || l.rent_type !== "triple_net") return null;
  const share = Number(((l.details as Obj)?.tenant_share as number | undefined) ?? 100);
  const billed = c(rowsOf<Obj>(await db.execute(sql`select coalesce(sum(amount), 0) v from nop.rent_charge where lease_id = ${Number(l.id)} and kind = 'nnn' and waived_reason is null and extract(year from due) = ${year}`))[0]?.v);
  const exp = rowsOf<Obj>(await db.execute(sql`
    select coalesce(sum(case when jl.account_number = '6500' then jl.debit - jl.credit end), 0) taxes, coalesce(sum(case when jl.account_number = '6250' then jl.debit - jl.credit end), 0) insurance
    from nop.journal_line jl join nop.journal_entry e on e.id = jl.entry_id
    where jl.property_id = ${Number(l.property_id)} and e.entry_date >= greatest(${`${year}-01-01`}::date, coalesce(${ymd(l.starts_on)}::date, ${`${year}-01-01`}::date))
      and e.entry_date <= least(${`${year}-12-31`}::date, coalesce(${ymd(l.ends_on)}::date, ${`${year}-12-31`}::date))`))[0] ?? {};
  const taxes = c(exp.taxes), insurance = c(exp.insurance);
  const actualShare = Math.round(((taxes + insurance) * share) / 100);
  const ex = rowsOf<Obj>(await db.execute(sql`select amount from nop.rent_charge where lease_id = ${Number(l.id)} and kind = 'true_up' and due between ${`${year + 1}-01-01`} and ${`${year + 1}-12-31`} limit 1`))[0];
  return { year, share, estimateBilled: billed, taxes, insurance, actualShare, difference: actualShare - billed, existingCharge: ex ? c(ex.amount) : null };
}

/** Record the true-up: a charge for a shortfall, or a credit (negative charge) for an overpayment. */
export async function recordTrueUp(code: string, year: number, due: string, actor: string): Promise<void> {
  const t = await trueUp(code, year);
  if (!t) throw new LeaseError("True-ups are for triple net leases.");
  if (t.existingCharge != null) throw new LeaseError(`The ${year} true-up is already recorded.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new LeaseError("Choose the date the true-up is due.");
  if (t.difference === 0) throw new LeaseError("The estimate matched the actual bills; there is nothing to charge or credit.");
  await db!.transaction(async (tx) => {
    const id = rowsOf<Obj>(await tx.execute(sql`insert into nop.rent_charge (lease_id, due, kind, amount) select id, ${due}, 'true_up', ${(t.difference / 100).toFixed(2)} from nop.lease where code = ${code} returning id`))[0]?.id;
    await nopAudit(tx, actor, "true_up", "rent_charge", Number(id), null, { lease: code, ...t });
  });
}

/* ---------- fair rent support and activation ---------- */

export async function addMarketSupport(code: string, note: string, documentId: number | null, actor: string): Promise<void> {
  if (note.trim().length < 5) throw new LeaseError("Describe the support (a listing, a broker's opinion, a comparable lease).");
  const item = { note: note.trim().slice(0, 1000), on: todayCentral(), documentId };
  await db!.transaction(async (tx) => {
    const r = rowsOf<Obj>(await tx.execute(sql`update nop.lease set market_support = market_support || ${JSON.stringify([item])}::jsonb where code = ${code} returning id`))[0];
    if (!r) throw new LeaseError("Unknown lease.");
    await nopAudit(tx, actor, "market_support", "lease", code, null, item);
  });
}

/** A lease becomes active only once its signed copy is uploaded and the owner confirms it. */
export async function activateLease(code: string, signedDocumentId: number, confirmed: boolean, actor: string): Promise<void> {
  if (!confirmed) throw new LeaseError("Tick the box to confirm this is the signed lease.");
  await db!.transaction(async (tx) => {
    const l = rowsOf<Obj>(await tx.execute(sql`select id, status, details from nop.lease where code = ${code} for update`))[0];
    if (!l) throw new LeaseError("Unknown lease.");
    const doc = rowsOf<Obj>(await tx.execute(sql`select id from nop.document where id = ${signedDocumentId} and upload_state = 'ready' and deleted_at is null`))[0];
    if (!doc) throw new LeaseError("Upload the signed copy first.");
    await tx.execute(sql`update nop.document set lease_id = ${Number(l.id)}, category = 'Leases' where id = ${signedDocumentId}`);
    await tx.execute(sql`update nop.lease set status = 'active', details = details || ${JSON.stringify({ signed_document_id: signedDocumentId, signed_confirmed_by: actor, signed_confirmed_on: todayCentral() })}::jsonb where id = ${Number(l.id)}`);
    await nopAudit(tx, actor, "activate", "lease", code, { status: l.status }, { status: "active", signed_document_id: signedDocumentId });
  });
}

export async function endLease(code: string, endsOn: string, actor: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) throw new LeaseError("Choose the last day of the lease.");
  await db!.transaction(async (tx) => {
    const l = rowsOf<Obj>(await tx.execute(sql`select status, ends_on from nop.lease where code = ${code}`))[0];
    if (!l) throw new LeaseError("Unknown lease.");
    await tx.execute(sql`update nop.lease set status = 'ended', ends_on = ${endsOn} where code = ${code}`);
    await tx.execute(sql`delete from nop.rent_charge ch where ch.lease_id = (select id from nop.lease where code = ${code}) and ch.due > ${endsOn} and not exists (select 1 from nop.rent_payment rp where rp.charge_id = ch.id)`);
    await nopAudit(tx, actor, "end", "lease", code, { status: l.status, ends_on: ymd(l.ends_on) }, { status: "ended", ends_on: endsOn });
  });
}
