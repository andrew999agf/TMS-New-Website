import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { finishUpload, putChunk, startUpload, CHUNK_BYTES } from "./files";

/**
 * Properties: the card for each one, its page, the rooms at 115 W. River with
 * a rent estimate, values and property tax by year, and the inventory.
 * Money is returned in cents.
 */
export class PropertyError extends Error {}

type Obj = Record<string, unknown>;
const cents = (v: unknown) => (v == null ? null : Math.round(Number(v) * 100));
const ymd = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
export const todayCentral = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

/** Other places the owners keep things, besides NOP's own properties. */
export const OTHER_INVENTORY_LOCATIONS = ["526 Broadway, Meridian, TX"] as const;
export const INVENTORY_CATEGORIES = ["Furniture", "Appliance", "Equipment", "Electronics", "Vehicle", "Other"] as const;
export const INVENTORY_OWNERS = ["NOP", "TMS Law", "Personal"] as const;
export const INVENTORY_CONDITIONS = ["New", "Good", "Fair", "Poor"] as const;

/** The package's flags, in plain words. A flag is "CODE: details" or plain text. */
const FLAG_TITLES: Record<string, string> = {
  OWNER_USE: "Owners also use this property",
  LEAD_PAINT: "Built before 1978: lead paint rules apply",
  NICHOLS_LIFE_RIGHT: "Mr. Nichols's lifetime workspaces",
  OFFICE_USE_ONLY: "Office use only",
  LEASES_MAX_3_YEARS: "Leases of three years or less",
  INSURANCE_UNCONFIRMED: "Insurance not confirmed",
};
export type Flag = { code: string; title: string; text: string };
export function plainFlags(flags: string[]): Flag[] {
  return (flags ?? []).map((f) => {
    // "CODE: details", "CODE details" or plain words.
    const m = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z]{3,}(?=[:\s]|$))(?::\s*|\s+|$)(.*)$/.exec(f.trim());
    if (!m) return { code: "NOTE", title: f.trim().replace(/\.$/, ""), text: "" };
    const code = m[1];
    const rest = (m[2] ?? "").trim().replace(/^and\s+/i, "");
    let text = rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "";
    // The owners told us no night log was kept; say so rather than asking for one.
    if (code === "OWNER_USE") text = "No night log was kept. The accountant decides how the owners' own use is treated for tax.";
    if (code === "LEAD_PAINT") text = "Give tenants the lead paint disclosure and pamphlet before a lease is signed.";
    if (code === "OFFICE_USE_ONLY" && rest) text = `Office use only ${rest}.`;
    return { code, title: FLAG_TITLES[code] ?? code.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), text };
  });
}

export type PropertyCard = {
  code: string; address: string; county: string | null; type: string; status: string; use: string | null; acquiredOn: string | null;
  photoDocumentId: number | null;
  value: { year: number; cents: number; label: string } | null;
  loan: { balance: number; payment: number; lender: string | null } | null;
  rent: { monthly: number; note: string } | null;
  draftRent: { monthly: number; startsOn: string | null; note: string } | null;
  rentPaid: { monthly: number; note: string } | null;
  monthlyExpenses: number | null;
  insurance: { state: "active" | "expired" | "none"; insurer: string | null; endsOn: string | null };
  flags: Flag[];
};

async function propertyRows(code?: string) {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`
    select p.id, p.code, p.address, p.county, p.type, p.status, p.acquired_on, p.purchase_price, p.details, p.flags, p.photo_document_id
    from nop.property p where p.status <> 'prospect' ${code ? sql`and p.code = ${code}` : sql``} order by p.id`));
}

async function cardFor(p: Obj, today: string): Promise<PropertyCard> {
  const id = Number(p.id);
  const run = db!;
  const details = (p.details ?? {}) as Obj;
  const v = rowsOf<Obj>(await run.execute(sql`select tax_year, coalesce(final_total, notice_value) as v, final_total, notice_value from nop.property_value
    where property_id = ${id} and coalesce(final_total, notice_value) is not null order by tax_year desc limit 1`))[0];
  const loans = rowsOf<Obj>(await run.execute(sql`
    select l.id, l.payment, l.principal, l.original_party,
      (select s.balance from nop.loan_schedule s where s.loan_id = l.id and s.due <= ${today}::date order by s.due desc limit 1) as balance
    from nop.loan l where l.property_id = ${id} and l.direction = 'nop_paying'`));
  const leases = rowsOf<Obj>(await run.execute(sql`select direction, status, base_rent, nnn_estimate, rent_type, starts_on, ends_on, details from nop.lease where property_id = ${id}`));
  const exp = rowsOf<Obj>(await run.execute(sql`
    select coalesce(sum(l.debit - l.credit), 0) as total, min(e.entry_date) as first
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    where l.property_id = ${id} and a.type = 'Expense' and e.entry_date > (${today}::date - interval '12 months') and e.entry_date <= ${today}::date`))[0];
  const pol = rowsOf<Obj>(await run.execute(sql`select insurer, starts_on, ends_on from nop.insurance_policy where property_id = ${id} order by ends_on desc nulls last`));

  const fmt = (n: number) => `$${(n / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const active = (s: unknown) => s === "active" || s === "month_to_month";
  const collecting = leases.filter((l) => l.direction === "nop_collecting");
  const live = collecting.filter((l) => active(l.status));
  const draft = collecting.find((l) => l.status === "draft");
  const paying = leases.filter((l) => l.direction === "nop_paying");
  const rentOf = (l: Obj) => (cents(l.base_rent) ?? 0) + (cents(l.nnn_estimate) ?? 0);

  // Average monthly expenses over the last 12 months, or since it was bought if that is sooner.
  let monthlyExpenses: number | null = null;
  const total = cents(exp?.total) ?? 0;
  if (total > 0) {
    const acquired = ymd(p.acquired_on);
    const since = [acquired, ymd(exp?.first)].filter(Boolean).sort().pop() ?? today;
    const months = Math.max(1, Math.min(12, Math.round((Date.parse(today) - Date.parse(since)) / (30.44 * 86_400_000))));
    monthlyExpenses = Math.round(total / months);
  }
  const current = pol.find((x) => ymd(x.starts_on)! <= today && (!x.ends_on || ymd(x.ends_on)! >= today));
  const flags = plainFlags((p.flags as string[]) ?? []).filter((f) => !(f.code === "INSURANCE_UNCONFIRMED" && current));
  const loanBal = loans.reduce((t, l) => t + (cents(l.balance ?? l.principal) ?? 0), 0);
  return {
    code: String(p.code), address: String(p.address), county: (p.county as string) ?? null, type: String(p.type), status: String(p.status),
    use: (details.use as string) ?? null, acquiredOn: ymd(p.acquired_on), photoDocumentId: p.photo_document_id == null ? null : Number(p.photo_document_id),
    value: v ? { year: Number(v.tax_year), cents: cents(v.v)!, label: v.final_total != null ? `${v.tax_year} appraised` : `${v.tax_year} notice` } : null,
    loan: loans.length ? { balance: loanBal, payment: loans.reduce((t, l) => t + (cents(l.payment) ?? 0), 0), lender: loans.map((l) => l.original_party as string).filter(Boolean).join(", ") || null } : null,
    rent: live.length ? { monthly: live.reduce((t, l) => t + rentOf(l), 0), note: live.map((l) => (Number(l.nnn_estimate) ? `${fmt(cents(l.base_rent)!)} + ${fmt(cents(l.nnn_estimate)!)} NNN` : l.rent_type === "gross" ? "gross" : String(l.rent_type))).join("; ") } : null,
    draftRent: draft ? { monthly: rentOf(draft), startsOn: ymd(draft.starts_on), note: Number(draft.nnn_estimate) ? `${fmt(cents(draft.base_rent)!)} + about ${fmt(cents(draft.nnn_estimate)!)} for taxes and insurance` : "" } : null,
    rentPaid: paying.length ? { monthly: paying.reduce((t, l) => t + rentOf(l), 0), note: paying.map((l) => String(l.status)).join(", ") } : null,
    monthlyExpenses,
    insurance: current ? { state: "active", insurer: (current.insurer as string) ?? null, endsOn: ymd(current.ends_on) }
      : pol.length ? { state: "expired", insurer: (pol[0].insurer as string) ?? null, endsOn: ymd(pol[0].ends_on) } : { state: "none", insurer: null, endsOn: null },
    flags,
  };
}

export async function propertyCards(): Promise<PropertyCard[]> {
  const today = todayCentral();
  const out: PropertyCard[] = [];
  for (const p of await propertyRows()) out.push(await cardFor(p, today));
  return out;
}

export type Space = { letter: string; name: string; sqft: number | null; use: string | null; kind: "life-right" | "shared" | "let" | "tms" | "other";
  statedRent: number | null; statedNote: string | null; estimate: number | null };
export type YearRow = { year: number; notice: number | null; land: number | null; improvements: number | null; appraised: number | null; capLoss: number | null;
  assessed: number | null; source: string | null; taxPaid: number; protestFees: number; income: number; expenses: number };

export async function propertyDetail(code: string) {
  if (!db) return null;
  const p = (await propertyRows(code))[0];
  if (!p) return null;
  const today = todayCentral();
  const card = await cardFor(p, today);
  const id = Number(p.id);
  const details = (p.details ?? {}) as Obj;

  const leases = rowsOf<Obj>(await db.execute(sql`select l.code, l.direction, l.status, l.rent_type, l.base_rent, l.nnn_estimate, l.starts_on, l.ends_on, l.related_party, l.details, c.name as party
    from nop.lease l left join nop.contact c on c.id = l.counterparty_id where l.property_id = ${id} order by l.direction, l.starts_on nulls first`));
  const loans = rowsOf<Obj>(await db.execute(sql`select l.code, l.original_party, l.principal, l.annual_rate, l.rate_status, l.payment, l.note_date, l.maturity, l.related_party,
    (select s.balance from nop.loan_schedule s where s.loan_id = l.id and s.due <= ${today}::date order by s.due desc limit 1) as balance,
    (select s.due from nop.loan_schedule s where s.loan_id = l.id and s.due > ${today}::date order by s.due limit 1) as next_due
    from nop.loan l where l.property_id = ${id} order by l.note_date`));
  const policies = rowsOf<Obj>(await db.execute(sql`select insurer, agent, policy_number, starts_on, ends_on, premium, status, lender_named, details from nop.insurance_policy where property_id = ${id} order by starts_on desc nulls last`));

  // Rooms and a rent estimate at the building's lease rate per square foot.
  const spacesRaw = rowsOf<Obj>(await db.execute(sql`select letter, name, sqft, use, details from nop.property_space where property_id = ${id} order by letter`));
  const lease = leases.find((l) => l.direction === "nop_collecting");
  const bldg = Number(details.building_sqft) || null;
  const ratePerSqftYear = lease && bldg ? (Number(lease.base_rent) * 12) / bldg : null;
  const spaces: Space[] = spacesRaw.map((s) => {
    const use = (s.use as string) ?? "";
    const d = (s.details ?? {}) as Obj;
    const sub = (d.sublease ?? null) as Obj | null;
    const month = /\$([\d,]+(?:\.\d{2})?) a month/i.exec(use);
    const other = /\$([\d,]+(?:\.\d{2})?) per ([a-z ]+)/i.exec(use);
    const kind: Space["kind"] = /^nichols/i.test(use) ? "life-right" : /^shared/i.test(use) ? "shared" : /^tms law/i.test(use) ? "tms" : month || sub ? "let" : "other";
    const stated = sub?.rent != null ? cents(sub.rent) : month ? Math.round(Number(month[1].replace(/,/g, "")) * 100) : null;
    const sqft = s.sqft == null ? null : Number(s.sqft);
    return {
      letter: String(s.letter ?? ""), name: String(s.name), sqft, use: use || null, kind,
      statedRent: stated, statedNote: stated == null && other ? `$${other[1]} per ${other[2].trim()}` : null,
      estimate: kind === "life-right" || kind === "shared" || !sqft || !ratePerSqftYear ? null : Math.round((sqft * ratePerSqftYear * 100) / 12),
    };
  });

  // Values, property tax and money in and out, by year.
  const values = rowsOf<Obj>(await db.execute(sql`select tax_year, notice_value, final_land, final_improvements, final_total, cap_loss, assessed, source from nop.property_value where property_id = ${id}`));
  const money = rowsOf<Obj>(await db.execute(sql`
    select extract(year from e.entry_date)::int as year,
      coalesce(sum(case when l.account_number = '6500' then l.debit - l.credit end), 0) as tax,
      coalesce(sum(case when l.account_number = '6450' and (coalesce(l.vendor, '') ~* 'tax' or coalesce(l.note, '') ~* 'protest') then l.debit - l.credit end), 0) as protest,
      coalesce(sum(case when a.type = 'Income' then l.credit - l.debit end), 0) as income,
      coalesce(sum(case when a.type = 'Expense' then l.debit - l.credit end), 0) as expenses
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    where l.property_id = ${id} group by 1`));
  const taxLines = rowsOf<Obj>(await db.execute(sql`select e.entry_date, l.debit - l.credit as amount, l.vendor, l.note from nop.journal_line l
    join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' where l.property_id = ${id} and l.account_number = '6500' order by e.entry_date`));
  const years = new Set<number>([...values.map((v) => Number(v.tax_year)), ...money.map((m) => Number(m.year))]);
  const byYear: YearRow[] = [...years].sort((a, b) => b - a).map((y) => {
    const v = values.find((x) => Number(x.tax_year) === y);
    const m = money.find((x) => Number(x.year) === y);
    return {
      year: y, notice: cents(v?.notice_value), land: cents(v?.final_land), improvements: cents(v?.final_improvements), appraised: cents(v?.final_total),
      capLoss: cents(v?.cap_loss), assessed: cents(v?.assessed), source: (v?.source as string) ?? null,
      taxPaid: cents(m?.tax) ?? 0, protestFees: cents(m?.protest) ?? 0, income: cents(m?.income) ?? 0, expenses: cents(m?.expenses) ?? 0,
    };
  });
  const expenseByAccount = rowsOf<Obj>(await db.execute(sql`
    select a.name, extract(year from e.entry_date)::int as year, sum(l.debit - l.credit) as amount
    from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id and e.status = 'posted' join nop.account a on a.number = l.account_number
    where l.property_id = ${id} and a.type in ('Expense', 'Income') group by 1, 2 order by 2 desc, 3 desc`)).map((r) => ({ name: String(r.name), year: Number(r.year), cents: cents(r.amount)! }));
  const documents = rowsOf<Obj>(await db.execute(sql`select id, title, category, uploaded_at from nop.document where property_id = ${id} and deleted_at is null and upload_state = 'ready' order by uploaded_at desc limit 50`))
    .map((d) => ({ id: Number(d.id), title: String(d.title), category: String(d.category), uploadedAt: new Date(d.uploaded_at as string).toISOString() }));

  return {
    card, id, details,
    spaces, ratePerSqftYear,
    leases: leases.map((l) => ({ code: String(l.code), direction: String(l.direction), status: String(l.status), rentType: String(l.rent_type), base: cents(l.base_rent)!, nnn: cents(l.nnn_estimate) ?? 0,
      startsOn: ymd(l.starts_on), endsOn: ymd(l.ends_on), party: (l.party as string) ?? ((l.details as Obj)?.tenant as string) ?? ((l.details as Obj)?.landlord as string) ?? null, relatedParty: !!l.related_party, details: (l.details ?? {}) as Obj })),
    loans: loans.map((l) => ({ code: String(l.code), lender: (l.original_party as string) ?? null, principal: cents(l.principal)!, rate: Number(l.annual_rate), rateStatus: String(l.rate_status),
      payment: cents(l.payment)!, noteDate: ymd(l.note_date), maturity: ymd(l.maturity), balance: cents(l.balance ?? l.principal)!, nextDue: ymd(l.next_due), relatedParty: !!l.related_party })),
    // The package's placeholder for a missing policy is dropped once a real policy (with a number) is on file.
    policies: policies.filter((x, _i, all) => x.policy_number || !all.some((y) => y.policy_number)).map((x) => ({ insurer: (x.insurer as string) ?? null, agent: (x.agent as string) ?? null, policy: (x.policy_number as string) ?? null, startsOn: ymd(x.starts_on), endsOn: ymd(x.ends_on),
      premium: cents(x.premium), status: (x.status as string) ?? null, lenderNamed: x.lender_named as boolean | null, details: (x.details ?? {}) as Obj })),
    byYear, taxLines: taxLines.map((t) => ({ date: ymd(t.entry_date)!, cents: cents(t.amount)!, vendor: (t.vendor as string) ?? null, note: (t.note as string) ?? null })),
    expenseByAccount, documents,
  };
}
export type PropertyDetail = NonNullable<Awaited<ReturnType<typeof propertyDetail>>>;

/* ------------------------------ photos ------------------------------ */

async function storeBytes(data: Buffer, meta: { title: string; originalName: string; mime: string; propertyCode: string | null; notes?: string }, actor: string): Promise<number> {
  const sha = createHash("sha256").update(data).digest("hex");
  const id = await startUpload({ title: meta.title, originalName: meta.originalName, category: "Photos", bytes: data.length, mime: meta.mime, sha256: sha, propertyCode: meta.propertyCode, notes: meta.notes ?? null }, actor);
  for (let i = 0, n = 0; i < data.length; i += CHUNK_BYTES, n++) await putChunk(id, n, data.subarray(i, i + CHUNK_BYTES));
  await finishUpload(id, actor);
  return id;
}

/** Use an uploaded photo (a Photos document) as the property's card photo. */
export async function setPropertyPhoto(code: string, documentId: number, actor: string): Promise<void> {
  if (!db) throw new PropertyError("The database is not configured.");
  const doc = rowsOf<Obj>(await db.execute(sql`select mime from nop.document where id = ${documentId} and upload_state = 'ready' and deleted_at is null`))[0];
  if (!doc || !/^image\//.test(String(doc.mime))) throw new PropertyError("That file is not a photo.");
  const before = rowsOf<Obj>(await db.execute(sql`select id, photo_document_id from nop.property where code = ${code}`))[0];
  if (!before) throw new PropertyError("Unknown property.");
  await db.execute(sql`update nop.property set photo_document_id = ${documentId} where code = ${code}`);
  await nopAudit(db, actor, "update", "property", before.id as number, { photo_document_id: before.photo_document_id }, { photo_document_id: documentId });
}

export function streetViewReady(): boolean {
  return !!process.env.GOOGLE_MAPS_API_KEY;
}

/** Fetch the Google Street View picture of the address and use it as the card photo. Needs GOOGLE_MAPS_API_KEY. */
export async function streetViewPhoto(code: string, actor: string): Promise<void> {
  if (!db) throw new PropertyError("The database is not configured.");
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new PropertyError("Street View needs a Google Maps key in the site's settings (GOOGLE_MAPS_API_KEY).");
  const p = rowsOf<Obj>(await db.execute(sql`select address from nop.property where code = ${code} and status <> 'prospect'`))[0];
  if (!p) throw new PropertyError("Unknown property.");
  const address = String(p.address);
  const q = new URLSearchParams({ location: address, source: "outdoor", key });
  const meta = (await (await fetch(`https://maps.googleapis.com/maps/api/streetview/metadata?${q}`, { cache: "no-store" })).json().catch(() => ({}))) as Obj;
  if (meta.status !== "OK") throw new PropertyError(meta.status === "ZERO_RESULTS" ? "Google has no Street View picture of that address." : `Google refused the request (${String(meta.status ?? "no answer")}).`);
  const img = await fetch(`https://maps.googleapis.com/maps/api/streetview?${new URLSearchParams({ size: "640x400", fov: "80", location: address, source: "outdoor", key })}`, { cache: "no-store" });
  if (!img.ok || !/^image\//.test(img.headers.get("content-type") ?? "")) throw new PropertyError("Google did not send a picture.");
  const data = Buffer.from(await img.arrayBuffer());
  const taken = typeof meta.date === "string" ? ` (pictured ${meta.date})` : "";
  const docId = await storeBytes(data, { title: `Street View, ${address}`, originalName: `street-view-${code.toLowerCase()}.jpg`, mime: "image/jpeg", propertyCode: code, notes: `Google Street View${taken}. © Google.` }, actor);
  await setPropertyPhoto(code, docId, actor);
}

/* ------------------------------ inventory ------------------------------ */

export type Item = { id: number; location: string; propertyCode: string | null; room: string | null; name: string; category: string | null; serial: string | null;
  acquiredOn: string | null; cost: number | null; condition: string | null; owner: string; disposedOn: string | null; notes: string | null; photoDocumentId: number | null };

export async function inventoryLocations(): Promise<{ label: string; propertyCode: string | null }[]> {
  if (!db) return [];
  const props = rowsOf<Obj>(await db.execute(sql`select code, address from nop.property where status = 'owned' order by id`));
  const used = rowsOf<Obj>(await db.execute(sql`select distinct location from nop.asset where location is not null`)).map((r) => String(r.location));
  const out: { label: string; propertyCode: string | null }[] = props.map((p) => ({ label: String(p.address), propertyCode: String(p.code) }));
  for (const l of [...OTHER_INVENTORY_LOCATIONS, ...used]) if (!out.some((o) => o.label === l)) out.push({ label: l, propertyCode: null });
  return out;
}

export async function inventory(): Promise<Item[]> {
  if (!db) return [];
  return rowsOf<Obj>(await db.execute(sql`select a.id, coalesce(a.location, p.address) as location, p.code as property_code, a.room, a.name, a.category, a.serial_number,
      a.acquired_on, a.cost, a.condition, a.owner, a.disposed_on, a.notes, a.photo_document_id
    from nop.asset a left join nop.property p on p.id = a.property_id order by coalesce(a.location, p.address), a.room nulls last, a.name`))
    .map((r) => ({ id: Number(r.id), location: String(r.location ?? ""), propertyCode: (r.property_code as string) ?? null, room: (r.room as string) ?? null, name: String(r.name),
      category: (r.category as string) ?? null, serial: (r.serial_number as string) ?? null, acquiredOn: ymd(r.acquired_on), cost: cents(r.cost), condition: (r.condition as string) ?? null,
      owner: String(r.owner), disposedOn: ymd(r.disposed_on), notes: (r.notes as string) ?? null, photoDocumentId: r.photo_document_id == null ? null : Number(r.photo_document_id) }));
}

export type ItemInput = { location: string; room?: string | null; name: string; category?: string | null; serial?: string | null; acquiredOn?: string | null; cost?: number | null;
  condition?: string | null; owner: string; notes?: string | null; photoDocumentId?: number | null };

function checkItem(i: ItemInput) {
  if (!i.name?.trim()) throw new PropertyError("Say what the item is.");
  if (!i.location?.trim()) throw new PropertyError("Choose where it is.");
  if (!(INVENTORY_OWNERS as readonly string[]).includes(i.owner)) throw new PropertyError("Choose who owns it.");
  if (i.acquiredOn && !/^\d{4}-\d{2}-\d{2}$/.test(i.acquiredOn)) throw new PropertyError("The date bought is not a date.");
  if (i.cost != null && (!Number.isFinite(i.cost) || i.cost < 0 || i.cost > 10_000_000)) throw new PropertyError("The cost is not a number.");
}

export async function addItem(i: ItemInput, actor: string): Promise<number> {
  if (!db) throw new PropertyError("The database is not configured.");
  checkItem(i);
  const loc = i.location.trim().slice(0, 200);
  const prop = rowsOf<Obj>(await db.execute(sql`select id from nop.property where address = ${loc} and status = 'owned'`))[0];
  const id = Number(rowsOf<Obj>(await db.execute(sql`insert into nop.asset (property_id, location, room, name, category, serial_number, acquired_on, cost, condition, owner, notes, photo_document_id, created_by)
    values (${prop ? Number(prop.id) : null}, ${loc}, ${i.room?.trim() || null}, ${i.name.trim().slice(0, 200)}, ${i.category || null}, ${i.serial?.trim() || null}, ${i.acquiredOn || null}::date,
      ${i.cost == null ? null : i.cost.toFixed(2)}, ${i.condition || null}, ${i.owner}, ${i.notes?.trim() || null}, ${i.photoDocumentId ?? null}, ${actor}) returning id`))[0].id);
  await nopAudit(db, actor, "create", "asset", id, null, i);
  return id;
}

export async function disposeItem(id: number, date: string | null, actor: string): Promise<void> {
  if (!db) throw new PropertyError("The database is not configured.");
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PropertyError("Choose the date.");
  const before = rowsOf<Obj>(await db.execute(sql`select disposed_on from nop.asset where id = ${id}`))[0];
  if (!before) throw new PropertyError("That item no longer exists.");
  await db.execute(sql`update nop.asset set disposed_on = ${date}::date where id = ${id}`);
  await nopAudit(db, actor, "update", "asset", id, { disposed_on: ymd(before.disposed_on) }, { disposed_on: date });
}

export async function deleteItem(id: number, actor: string): Promise<void> {
  if (!db) throw new PropertyError("The database is not configured.");
  const before = rowsOf<Obj>(await db.execute(sql`select name, location, cost, owner from nop.asset where id = ${id}`))[0];
  await db.execute(sql`delete from nop.asset where id = ${id}`);
  await nopAudit(db, actor, "delete", "asset", id, before ?? null, null);
}
