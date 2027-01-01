import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";

/**
 * Properties NOP may buy: a simple list with figures, files and a monthly
 * cash-flow calculator. "Turn into property" adds it to Properties after
 * closing and moves its files over. Nothing here touches the books.
 */

type Obj = Record<string, unknown>;
export class ProspectError extends Error {}

export const STATUSES = [
  { value: "watching", label: "Watching" },
  { value: "researching", label: "Researching" },
  { value: "offer_made", label: "Offer made" },
  { value: "under_contract", label: "Under contract" },
  { value: "closed", label: "Closed" },
  { value: "passed", label: "Passed" },
  { value: "archived_review", label: "Reviewed earlier" },
] as const;
export const statusLabel = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s;
const ACTIVE = ["watching", "researching", "offer_made", "under_contract"];

/** Dollar figures (whole cents) and the calculator's inputs, kept in prospect.figures. */
export type Figures = {
  asking: number | null; appraisal: number | null; repairs: number | null; offer: number | null; rent: number | null;
  downPct: number; ratePct: number; years: number; taxRatePct: number; insuranceYear: number | null; repairsPct: number; vacancyPct: number;
};
export const DEFAULTS = { downPct: 20, ratePct: 7.5, years: 30, taxRatePct: 2.0, repairsPct: 8, vacancyPct: 5 };

export type Prospect = { id: number; group: string | null; address: string; status: string; cad: string | null; notes: string | null; propertyCode: string | null; figures: Figures; files: ProspectFile[] };
export type ProspectFile = { id: number; title: string; name: string; mime: string; bytes: number; how: "linked" | "matched" };
export type Group = { name: string; prospects: Prospect[]; files: ProspectFile[] };

const dollars = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const num = (v: unknown, d: number) => (v == null || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

function toFigures(f: Obj): Figures {
  return {
    asking: dollars(f.asking_price ?? f.asking), appraisal: dollars(f.cad_value ?? f.appraisal), repairs: dollars(f.rehab_estimate ?? f.repairs),
    offer: dollars(f.proposed_offer ?? f.offer), rent: dollars(f.suggested_rent ?? f.rent),
    downPct: num(f.down_pct, DEFAULTS.downPct), ratePct: num(f.rate_pct, DEFAULTS.ratePct), years: num(f.years, DEFAULTS.years), taxRatePct: num(f.tax_rate_pct, DEFAULTS.taxRatePct),
    insuranceYear: dollars(f.insurance_year), repairsPct: num(f.repairs_pct, DEFAULTS.repairsPct), vacancyPct: num(f.vacancy_pct, DEFAULTS.vacancyPct),
  };
}

/** Monthly cash flow: rent less vacancy, the loan payment, property tax, insurance and repairs. All in cents. */
export function cashFlow(f: Figures) {
  const price = f.offer ?? f.asking ?? 0;
  const rent = f.rent ?? 0;
  const loan = Math.round(price * (1 - f.downPct / 100));
  const r = f.ratePct / 100 / 12, n = Math.round(f.years * 12);
  const payment = loan <= 0 || n <= 0 ? 0 : r === 0 ? Math.round(loan / n) : Math.round((loan * r) / (1 - Math.pow(1 + r, -n)));
  const basis = f.appraisal ?? price;
  const tax = Math.round((basis * f.taxRatePct) / 100 / 12);
  const insurance = f.insuranceYear != null ? Math.round(f.insuranceYear / 12) : Math.round((price * 0.006) / 12);
  const repairs = Math.round((rent * f.repairsPct) / 100);
  const vacancy = Math.round((rent * f.vacancyPct) / 100);
  const cash = rent - vacancy - payment - tax - insurance - repairs;
  const cashIn = Math.round(price * (f.downPct / 100)) + (f.repairs ?? 0);
  return { price, loan, payment, tax, insurance, insuranceEstimated: f.insuranceYear == null, repairs, vacancy, rent, cash, cashIn, yearlyReturnPct: cashIn > 0 ? (cash * 12 * 100) / cashIn : null };
}

/* ---------- matching the imported files to prospects ---------- */

const norm = (s: string) => s.toLowerCase().replace(/\b(street|st|road|rd|highway|hwy|east|e|north|n|west|w|south|s|blvd|boulevard)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
/** "604 E Hwy 22" → "604 22"; "620 Live Oak St" → "620 live oak"; "FM 1991" → "fm 1991". */
const addrKey = (a: string) => norm(a.replace(/,.*$/, ""));
const folderOf = (notes: string | null) => (notes?.match(/From the folder Prospects \/ (.+)$/)?.[1] ?? "").split(" / ")[0];
const yearOf = (s: string) => s.match(/(20\d\d)/)?.[1] ?? null;

function matchProspect(file: { name: string; title: string }, ps: Prospect[]): Prospect | null {
  const hay = ` ${norm(`${file.name} ${file.title}`)} `;
  const raw = `${file.name} ${file.title}`;
  const byCad = ps.filter((p) => p.cad && new RegExp(`\\b${p.cad}\\b`, "i").test(raw));
  if (byCad.length === 1) return byCad[0];
  const byAddr = ps.filter((p) => { const k = addrKey(p.address); return k.length > 3 && hay.includes(` ${k} `); });
  return byAddr.length === 1 ? byAddr[0] : null;
}
function matchGroup(folder: string, groups: string[], ps: Prospect[]): string | null {
  if (!folder) return null;
  const f = norm(folder);
  const byAddr = ps.filter((p) => p.group && f.includes(addrKey(p.address)) && addrKey(p.address).length > 3);
  if (byAddr.length && new Set(byAddr.map((p) => p.group)).size === 1) return byAddr[0].group;
  const y = yearOf(folder);
  const cands = groups.filter((g) => yearOf(g) === y && norm(g).split(" ").some((w) => w.length > 4 && f.includes(w)));
  return cands.length === 1 ? cands[0] : null;
}

export async function prospects(): Promise<{ groups: Group[]; loose: ProspectFile[] }> {
  if (!db) return { groups: [], loose: [] };
  const rows = rowsOf<Obj>(await db.execute(sql`select p.*, pr.code as property_code from nop.prospect p left join nop.property pr on pr.id = p.property_id order by p.id`));
  const ps: Prospect[] = rows.map((r) => ({ id: Number(r.id), group: (r.group_name as string) ?? null, address: String(r.address), status: String(r.status), cad: (r.cad as string) ?? null,
    notes: (r.notes as string) ?? null, propertyCode: (r.property_code as string) ?? null, figures: toFigures((r.figures as Obj) ?? {}), files: [] }));
  const docs = rowsOf<Obj>(await db.execute(sql`select id, title, original_name, mime, bytes, notes, prospect_id from nop.document
    where deleted_at is null and upload_state = 'ready' and (category = 'Prospects' or prospect_id is not null) order by original_name`));
  const groupNames = [...new Set(ps.map((p) => p.group ?? "Other"))];
  const groupFiles = new Map<string, ProspectFile[]>();
  const loose: ProspectFile[] = [];
  for (const d of docs) {
    const f: ProspectFile = { id: Number(d.id), title: String(d.title), name: String(d.original_name ?? d.title), mime: String(d.mime ?? ""), bytes: Number(d.bytes ?? 0), how: "linked" };
    const linked = d.prospect_id != null ? ps.find((p) => p.id === Number(d.prospect_id)) : null;
    if (linked) { linked.files.push(f); continue; }
    const m = matchProspect(f, ps);
    if (m) { m.files.push({ ...f, how: "matched" }); continue; }
    const g = matchGroup(folderOf((d.notes as string) ?? null), groupNames, ps);
    if (g) { groupFiles.set(g, [...(groupFiles.get(g) ?? []), f]); continue; }
    loose.push(f);
  }
  const order = (g: Group) => (g.prospects.some((p) => ACTIVE.includes(p.status)) ? 0 : 1);
  const groups: Group[] = groupNames.map((name) => ({ name, prospects: ps.filter((p) => (p.group ?? "Other") === name), files: groupFiles.get(name) ?? [] }));
  groups.sort((a, b) => order(a) - order(b) || (yearOf(b.name) ?? "").localeCompare(yearOf(a.name) ?? ""));
  return { groups, loose };
}

export async function prospect(id: number): Promise<{ p: Prospect; groupFiles: ProspectFile[] } | null> {
  const { groups } = await prospects();
  for (const g of groups) { const p = g.prospects.find((x) => x.id === id); if (p) return { p, groupFiles: g.files }; }
  return null;
}

/* ---------- changes ---------- */

export type ProspectInput = { id: number | null; group: string | null; address: string; status: string; cad: string | null; notes: string | null;
  asking: number | null; appraisal: number | null; repairs: number | null; offer: number | null; rent: number | null };

export async function saveProspect(i: ProspectInput, actor: string): Promise<number> {
  if (!db) throw new ProspectError("No database.");
  const address = i.address.trim();
  if (address.length < 3) throw new ProspectError("Enter the address.");
  if (!STATUSES.some((s) => s.value === i.status)) throw new ProspectError("Choose a status.");
  for (const [k, v] of Object.entries({ "Asking price": i.asking, "Appraisal value": i.appraisal, "Repair estimate": i.repairs, Offer: i.offer, "Expected rent": i.rent }))
    if (v != null && (!Number.isFinite(v) || v < 0)) throw new ProspectError(`${k} must be a dollar amount.`);
  const d = (c: number | null) => (c == null ? null : c / 100);
  return db.transaction(async (tx) => {
    const dupe = rowsOf<Obj>(await tx.execute(sql`select id from nop.prospect where lower(address) = lower(${address}) and id <> ${i.id ?? 0}`))[0];
    if (dupe) throw new ProspectError("That address is already on the list.");
    if (i.id == null) {
      const figures = { asking_price: d(i.asking), cad_value: d(i.appraisal), rehab_estimate: d(i.repairs), proposed_offer: d(i.offer), suggested_rent: d(i.rent) };
      const r = rowsOf<Obj>(await tx.execute(sql`insert into nop.prospect (group_name, address, status, cad, figures, notes) values (${i.group?.trim() || null}, ${address}, ${i.status}, ${i.cad?.trim() || null}, ${JSON.stringify(figures)}::jsonb, ${i.notes?.trim() || null}) returning id`))[0];
      await nopAudit(tx, actor, "create", "prospect", Number(r.id), null, { address, status: i.status, figures });
      return Number(r.id);
    }
    const before = rowsOf<Obj>(await tx.execute(sql`select group_name, address, status, cad, figures, notes, property_id from nop.prospect where id = ${i.id}`))[0];
    if (!before) throw new ProspectError("That prospect is not on the list.");
    if (before.property_id && i.status !== "closed") throw new ProspectError("This one is already a property; its status stays Closed.");
    const figures = { ...((before.figures as Obj) ?? {}), asking_price: d(i.asking), cad_value: d(i.appraisal), rehab_estimate: d(i.repairs), proposed_offer: d(i.offer), suggested_rent: d(i.rent) };
    await tx.execute(sql`update nop.prospect set group_name = ${i.group?.trim() || null}, address = ${address}, status = ${i.status}, cad = ${i.cad?.trim() || null}, figures = ${JSON.stringify(figures)}::jsonb, notes = ${i.notes?.trim() || null} where id = ${i.id}`);
    await nopAudit(tx, actor, "update", "prospect", i.id, before, { group: i.group, address, status: i.status, cad: i.cad, figures, notes: i.notes });
    return i.id;
  });
}

export type CalcInput = { downPct: number; ratePct: number; years: number; taxRatePct: number; insuranceYear: number | null; repairsPct: number; vacancyPct: number };
export async function saveCalculator(id: number, c: CalcInput, actor: string): Promise<void> {
  const bad = (v: number, lo: number, hi: number) => !Number.isFinite(v) || v < lo || v > hi;
  if (bad(c.downPct, 0, 100) || bad(c.ratePct, 0, 30) || bad(c.years, 1, 40) || bad(c.taxRatePct, 0, 10) || bad(c.repairsPct, 0, 100) || bad(c.vacancyPct, 0, 100) || (c.insuranceYear != null && bad(c.insuranceYear, 0, 1e9)))
    throw new ProspectError("Check the calculator numbers: percents from 0 to 100, a rate up to 30%, and 1 to 40 years.");
  await db!.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select figures from nop.prospect where id = ${id}`))[0];
    if (!before) throw new ProspectError("That prospect is not on the list.");
    const figures = { ...((before.figures as Obj) ?? {}), down_pct: c.downPct, rate_pct: c.ratePct, years: c.years, tax_rate_pct: c.taxRatePct, insurance_year: c.insuranceYear == null ? null : c.insuranceYear / 100, repairs_pct: c.repairsPct, vacancy_pct: c.vacancyPct };
    await tx.execute(sql`update nop.prospect set figures = ${JSON.stringify(figures)}::jsonb where id = ${id}`);
    await nopAudit(tx, actor, "update", "prospect_calculator", id, before.figures, figures);
  });
}

/** Keep a matched file with this prospect for good, or file an uploaded one under it. */
export async function linkFile(documentId: number, prospectId: number | null, actor: string): Promise<void> {
  await db!.transaction(async (tx) => {
    const d = rowsOf<Obj>(await tx.execute(sql`select prospect_id from nop.document where id = ${documentId} and deleted_at is null`))[0];
    if (!d) throw new ProspectError("That file is not on the list.");
    await tx.execute(sql`update nop.document set prospect_id = ${prospectId} where id = ${documentId}`);
    await nopAudit(tx, actor, "link", "document", documentId, { prospect_id: d.prospect_id ?? null }, { prospect_id: prospectId });
  });
}

export type TurnInput = { id: number; code: string; county: string; type: string; acquiredOn: string; price: number | null };
export const PROPERTY_TYPES = [
  { value: "single_family", label: "House" }, { value: "multi_family", label: "Duplex or apartments" }, { value: "office", label: "Office" },
  { value: "retail", label: "Retail" }, { value: "mobile_home", label: "Mobile home" }, { value: "land", label: "Land" }, { value: "other", label: "Other" },
];
export const suggestCode = (address: string) => address.replace(/,.*$/, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/**
 * After closing: add the prospect to Properties (status owned), give it a cost
 * account, move its files to the property, and mark the prospect Closed.
 * The purchase itself is recorded in Bookkeeping when the bank line arrives.
 */
export async function turnIntoProperty(i: TurnInput, actor: string): Promise<{ code: string; account: string }> {
  if (!db) throw new ProspectError("No database.");
  const code = i.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code)) throw new ProspectError("The short code uses letters, numbers and dashes, like 526-BROADWAY.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.acquiredOn)) throw new ProspectError("Enter the closing date.");
  if (!PROPERTY_TYPES.some((t) => t.value === i.type)) throw new ProspectError("Choose the kind of property.");
  if (!i.county.trim()) throw new ProspectError("Enter the county.");
  if (i.price != null && (!Number.isFinite(i.price) || i.price <= 0)) throw new ProspectError("The purchase price must be a dollar amount.");
  const full = await prospect(i.id);
  if (!full) throw new ProspectError("That prospect is not on the list.");
  return db.transaction(async (tx) => {
    const p = rowsOf<Obj>(await tx.execute(sql`select * from nop.prospect where id = ${i.id} for update`))[0];
    if (p.property_id) throw new ProspectError("This prospect is already a property.");
    if (rowsOf(await tx.execute(sql`select 1 from nop.property where code = ${code}`)).length) throw new ProspectError("A property already uses that short code.");
    const county = i.county.trim().replace(/\s+county$/i, "");
    const details = { from_prospect: Number(p.id), cad_id: p.cad ?? null, prospect_figures: p.figures ?? {} };
    const prop = rowsOf<Obj>(await tx.execute(sql`insert into nop.property (code, address, county, type, status, acquired_on, purchase_price, details)
      values (${code}, ${String(p.address)}, ${county}, ${i.type}, 'owned', ${i.acquiredOn}::date, ${i.price == null ? null : (i.price / 100).toFixed(2)}, ${JSON.stringify(details)}::jsonb) returning id`))[0];
    const used = rowsOf<Obj>(await tx.execute(sql`select number from nop.account where number ~ '^15[0-9]0$'`)).map((r) => Number(r.number));
    let n = 1540; while (used.includes(n)) n += 10;
    if (n > 1590) throw new ProspectError("No property cost account number is free between 1500 and 1590; add one in Settings → Chart of accounts first.");
    const short = String(p.address).replace(/,.*$/, "").replace(/\b(Street|Road)\b/g, (m) => (m === "Street" ? "St" : "Rd"));
    await tx.execute(sql`insert into nop.account (number, name, type, use) values (${String(n)}, ${`Cost of ${short}`}, 'Asset', 'Purchase price, closing costs and improvements')`);
    const fileIds = full.p.files.map((f) => f.id);
    if (fileIds.length) await tx.execute(sql`update nop.document set property_id = ${prop.id as number}, prospect_id = ${i.id} where id in ${sql.raw(`(${fileIds.map(Number).join(",")})`)}`);
    await tx.execute(sql`update nop.prospect set status = 'closed', property_id = ${prop.id as number} where id = ${i.id}`);
    await nopAudit(tx, actor, "turn_into_property", "prospect", i.id, { status: p.status }, { property: code, account: String(n), files: fileIds.length });
    return { code, account: String(n) };
  });
}
