import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { saveFile } from "./files";
import { todayCentral } from "./properties";
import { TEMPLATES, TemplateError, fillTemplate, formatValue, leaseLimitProblems, templateFields, templateFile, labelFor, type TemplateKey } from "./templates";

/**
 * Making a lease, sublease or consent from a template: the form's starting
 * values, a preview, and saving a version. Saving a lease template creates
 * (or updates) a draft lease; it becomes active only when the signed copy is
 * uploaded and confirmed.
 */

type Obj = Record<string, unknown>;
const ymd = (d: unknown) => (d == null ? "" : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const money = (v: unknown) => (v == null || v === "" ? "" : String(Number(v)));
const isoOf = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : "");

export type TemplateForm = {
  key: TemplateKey; name: string; note: string; makes: "lease" | "document";
  templateTitle: string | null; fields: { key: string; label: string; kind: string; help?: string; optional?: boolean }[];
  values: Record<string, string>; properties: { code: string; address: string }[]; propertyCode: string; leaseCode: string | null; loanCode: string | null;
  related: boolean; limits: string[];
};

/** The form for a template, filled in from the property, its loan, and the lease or loan it is for. */
export async function templateForm(key: TemplateKey, opts: { propertyCode?: string; leaseCode?: string; loanCode?: string }): Promise<TemplateForm> {
  if (!db) throw new TemplateError("No database.");
  const t = TEMPLATES.find((x) => x.key === key);
  if (!t) throw new TemplateError("Unknown template.");
  const file = await templateFile(key);
  const fields = file ? await templateFields(file.bytes) : [];
  const properties = rowsOf<{ code: string; address: string }>(await db.execute(sql`select code, address from nop.property where status <> 'prospect' order by id`));
  const lease = opts.leaseCode ? rowsOf<Obj>(await db.execute(sql`select l.*, ct.name as party from nop.lease l left join nop.contact ct on ct.id = l.counterparty_id where l.code = ${opts.leaseCode}`))[0] : undefined;
  const loanRow = opts.loanCode ? rowsOf<Obj>(await db.execute(sql`select * from nop.loan where code = ${opts.loanCode}`))[0] : undefined;
  const propCode = opts.propertyCode
    || (lease ? String(rowsOf<Obj>(await db.execute(sql`select code from nop.property where id = ${Number(lease.property_id)}`))[0]?.code ?? "") : "")
    || (loanRow?.property_id ? String(rowsOf<Obj>(await db.execute(sql`select code from nop.property where id = ${Number(loanRow.property_id)}`))[0]?.code ?? "") : "");
  const prop = propCode ? rowsOf<Obj>(await db.execute(sql`select * from nop.property where code = ${propCode}`))[0] : undefined;
  const loan = loanRow ?? (prop ? rowsOf<Obj>(await db.execute(sql`select * from nop.loan where property_id = ${Number(prop.id)} and direction = 'nop_paying' order by id desc limit 1`))[0] : undefined);
  const ld = (lease?.details ?? {}) as Obj;
  const saved = (ld.values ?? {}) as Record<string, string>;
  const party = String(lease?.party ?? ld.tenant ?? ld.landlord ?? "");
  const v: Record<string, string> = {
    "property.address": String(prop?.address ?? ""),
    "company.signer_name": "Thomas Maxwell Smith", "company.signer_title": "Member", "consent.signer_name": "Thomas Maxwell Smith",
    "lease.start_date": ymd(lease?.starts_on), "lease.end_date": ymd(lease?.ends_on),
    "lease.monthly_rent": money(lease?.base_rent), "lease.base_rent": money(lease?.base_rent), "lease.nnn_estimate": lease && Number(lease.nnn_estimate) ? money(lease.nnn_estimate) : "",
    "lease.nnn_year": lease?.starts_on ? ymd(lease.starts_on).slice(0, 4) : "", "lease.security_deposit": lease ? money(lease.deposit) : "",
    "lease.tenant_share": ld.tenant_share ? String(ld.tenant_share) : key === "NOP-03" ? "100" : "",
    "tenant.legal_name": party.replace(/\s*\(.*\)$/, ""), "owner.legal_name": key === "NOP-04" ? party : "",
    "lease.market_rent_support": Array.isArray(lease?.market_support) ? (lease!.market_support as { note: string }[]).map((m) => m.note).join("\n") : "",
    "loan.lender": String(loan?.original_party ?? ""), "loan.note_date": ymd(loan?.note_date),
    "premises.square_feet": prop?.details && (prop.details as Obj).building_sqft ? String((prop.details as Obj).building_sqft) : "",
  };
  if (key === "NOP-06") {
    const subject = lease ? `Lease of ${String(prop?.address ?? "")} to ${party.replace(/\s*\(.*\)$/, "")}` : loanRow ? `Loan ${loanRow.direction === "nop_paying" ? "from" : "to"} ${String(loanRow.original_party ?? "")}` : "";
    v["consent.transaction"] = subject;
    v["consent.other_party"] = lease ? party.replace(/\s*\(.*\)$/, "") : String(loanRow?.original_party ?? "");
    v["consent.key_terms"] = lease
      ? [`Rent ${formatValue("lease.monthly_rent", money(lease.base_rent))} a month`, Number(lease.nnn_estimate) ? `plus about ${formatValue("lease.monthly_rent", money(lease.nnn_estimate))} for taxes and insurance` : "", lease.starts_on ? `from ${formatValue("lease.start_date", ymd(lease.starts_on))}` : "", lease.ends_on ? `to ${formatValue("lease.end_date", ymd(lease.ends_on))}` : ""].filter(Boolean).join(", ")
      : loanRow ? `${formatValue("lease.monthly_rent", money(loanRow.principal))} at ${(Number(loanRow.annual_rate) * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}% a year, ${formatValue("lease.monthly_rent", money(loanRow.payment))} a month, due ${formatValue("lease.end_date", ymd(loanRow.maturity))}` : "";
    v["consent.support"] = v["lease.market_rent_support"];
    v["consent.effective_date"] = ymd(lease?.starts_on) || todayCentral();
  }
  const values: Record<string, string> = {};
  for (const f of fields) values[f] = saved[f] ?? v[f] ?? "";
  const flags = (prop?.flags as string[] | undefined) ?? [];
  return {
    key, name: t.name, note: t.note, makes: t.makes, templateTitle: file?.title ?? null,
    fields: fields.map((f) => ({ key: f, label: labelFor(f).label, kind: labelFor(f).kind ?? "text", help: labelFor(f).help, optional: labelFor(f).optional })),
    values, properties, propertyCode: propCode, leaseCode: lease ? String(lease.code) : null, loanCode: loanRow ? String(loanRow.code) : null,
    related: lease ? !!lease.related_party : !!t.related,
    limits: flags.filter((f) => /LEASES_MAX_3_YEARS/.test(f)).map(() => "Leases here are limited to three years and may not include a purchase option (the deed of trust)."),
  };
}

async function build(key: TemplateKey, values: Record<string, string>, propertyCode: string): Promise<Buffer> {
  const file = await templateFile(key);
  if (!file) throw new TemplateError(`Upload template ${key.slice(4)} in Documents (category Templates) first.`);
  const prop = propertyCode ? rowsOf<Obj>(await db!.execute(sql`select flags from nop.property where code = ${propertyCode}`))[0] : undefined;
  const problems = leaseLimitProblems((prop?.flags as string[]) ?? [], isoOf(values["lease.start_date"]), isoOf(values["lease.end_date"]), values);
  if (problems.length) throw new TemplateError(problems.join(" "));
  const s = isoOf(values["lease.start_date"]), e = isoOf(values["lease.end_date"]);
  if (s && e && e < s) throw new TemplateError("The end date is before the start date.");
  return fillTemplate(file.bytes, values);
}

export async function previewDocx(key: TemplateKey, values: Record<string, string>, propertyCode: string): Promise<Buffer> {
  return build(key, values, propertyCode);
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/** Save a version: the Word file and its PDF, and (for lease templates) the draft lease itself. */
export async function saveVersion(input: { key: TemplateKey; values: Record<string, string>; propertyCode: string; leaseCode: string | null; loanCode: string | null; related: boolean; pdf: (docx: Buffer) => Promise<Buffer> }, actor: string): Promise<{ leaseCode: string | null; docxId: number; pdfId: number }> {
  if (!db) throw new TemplateError("No database.");
  const t = TEMPLATES.find((x) => x.key === input.key)!;
  if (t.makes === "lease" && !input.propertyCode) throw new TemplateError("Choose the property.");
  const docx = await build(input.key, input.values, input.propertyCode);
  const pdf = await input.pdf(docx);
  const v = input.values;
  const start = isoOf(v["lease.start_date"]) || null, end = isoOf(v["lease.end_date"]) || null;
  const num = (k: string) => { const n = Number(String(v[k] ?? "").replace(/[$,%\s]/g, "")); return Number.isFinite(n) ? n : 0; };
  const rent = num(input.key === "NOP-03" ? "lease.base_rent" : "lease.monthly_rent");
  const party = (v["tenant.legal_name"] || v["tenant.names"] || v["owner.legal_name"] || v["subtenant.legal_name"] || v["consent.other_party"] || "").trim();
  const prop = input.propertyCode ? rowsOf<Obj>(await db.execute(sql`select id, address from nop.property where code = ${input.propertyCode}`))[0] : undefined;
  let leaseCode = input.leaseCode;
  let leaseId: number | null = null;
  const loanId = input.loanCode ? Number(rowsOf<Obj>(await db.execute(sql`select id from nop.loan where code = ${input.loanCode}`))[0]?.id ?? 0) || null : null;

  if (t.makes === "lease") {
    if (!rent) throw new TemplateError("Enter the rent.");
    await db.transaction(async (tx) => {
      let contactId: number | null = null;
      if (party) contactId = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.contact (name, role) values (${party}, ${t.direction === "nop_paying" ? "landlord" : "tenant"}) on conflict (name) do update set name = excluded.name returning id`))[0].id);
      const lateFee = input.key === "NOP-01" && num("lease.late_fee_initial") ? { amount: num("lease.late_fee_initial"), after_days: 2 } : input.key === "NOP-02" ? { percent: 5, after_days: 9 } : null;
      const details = { template: input.key, values: v, ...(lateFee ? { late_fee: lateFee } : {}), ...(input.key === "NOP-03" ? { tenant_share: num("lease.tenant_share") || 100 } : {}) };
      if (leaseCode) {
        const old = rowsOf<Obj>(await tx.execute(sql`select id, status, base_rent, nnn_estimate, starts_on, ends_on from nop.lease where code = ${leaseCode} for update`))[0];
        if (!old) throw new TemplateError("Unknown lease.");
        if (old.status !== "draft") throw new TemplateError("This lease is signed and active. Make a new lease (or an amendment) instead of changing it.");
        await tx.execute(sql`update nop.lease set counterparty_id = coalesce(${contactId}, counterparty_id), base_rent = ${rent.toFixed(2)}, nnn_estimate = ${num("lease.nnn_estimate").toFixed(2)},
          deposit = ${num("lease.security_deposit").toFixed(2)}, starts_on = ${start}, ends_on = ${end}, related_party = ${input.related}, details = details || ${JSON.stringify(details)}::jsonb where id = ${Number(old.id)}`);
        leaseId = Number(old.id);
        await nopAudit(tx, actor, "update_draft", "lease", leaseCode, old, { base_rent: rent, starts_on: start, ends_on: end });
      } else {
        const street = String(prop!.address).split(",")[0].replace(/^\d+\s+/, "").split(/\s+/).filter((w) => !/^[NSEW]\.?$/i.test(w))[0] ?? "LEASE";
        const base = `LEASE-${slug(street).toUpperCase()}-${slug(party.split(/[ ,]/)[0] || "TENANT").toUpperCase()}`;
        const n = Number(rowsOf<Obj>(await tx.execute(sql`select count(*)::int n from nop.lease where code like ${base + "%"}`))[0]?.n ?? 0);
        leaseCode = n ? `${base}-${n + 1}` : base;
        leaseId = Number(rowsOf<Obj>(await tx.execute(sql`insert into nop.lease (code, direction, property_id, counterparty_id, status, rent_type, base_rent, nnn_estimate, due_day, starts_on, ends_on, deposit, related_party, details)
          values (${leaseCode}, ${t.direction!}, ${Number(prop!.id)}, ${contactId}, 'draft', ${t.rentType!}, ${rent.toFixed(2)}, ${num("lease.nnn_estimate").toFixed(2)}, 1, ${start}, ${end}, ${num("lease.security_deposit").toFixed(2)}, ${input.related}, ${JSON.stringify(details)}::jsonb) returning id`))[0].id);
        await nopAudit(tx, actor, "create_draft", "lease", leaseCode, null, { template: input.key, base_rent: rent, starts_on: start, ends_on: end, party });
      }
    });
  } else if (leaseCode) {
    leaseId = Number(rowsOf<Obj>(await db.execute(sql`select id from nop.lease where code = ${leaseCode}`))[0]?.id ?? 0) || null;
  }

  const stamp = todayCentral();
  const what = input.key === "NOP-06" ? "Company consent" : t.makes === "lease" ? "Lease" : "Sublease";
  const title = `${what}, ${String(prop?.address ?? "").split(",")[0] || party}${party && t.makes === "lease" ? `, ${party}` : ""} (unsigned, ${stamp})`;
  const fileBase = `${input.key}-${slug(String(prop?.address ?? "").split(",")[0] || party)}-${stamp}`;
  const category = input.key === "NOP-06" ? "Company records" : "Leases";
  const docxId = await saveFile(docx, { title, originalName: `${fileBase}.docx`, category, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", propertyCode: input.propertyCode || null, leaseId, loanId, notes: `Made from template ${input.key}` }, actor);
  const pdfId = await saveFile(pdf, { title: `${title}, PDF`, originalName: `${fileBase}.pdf`, category, mime: "application/pdf", propertyCode: input.propertyCode || null, leaseId, loanId, notes: `Made from template ${input.key}` }, actor);
  const version = { template: input.key, at: new Date().toISOString(), by: actor, docx: docxId, pdf: pdfId };
  if (leaseId) {
    const key = input.key === "NOP-06" ? "consents" : "versions";
    await db.execute(sql`update nop.lease set details = jsonb_set(details, ${`{${key}}`}::text[], coalesce(details->${key}, '[]'::jsonb) || ${JSON.stringify([version])}::jsonb) where id = ${leaseId}`);
  }
  if (loanId && input.key === "NOP-06") await db.execute(sql`update nop.loan set details = jsonb_set(details, '{consents}', coalesce(details->'consents', '[]'::jsonb) || ${JSON.stringify([version])}::jsonb) where id = ${loanId}`);
  return { leaseCode, docxId, pdfId };
}
