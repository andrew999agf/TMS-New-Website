import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rowsOf } from "./audit";
import { readChunks } from "./files";

/**
 * Lease, sublease and consent templates. The .docx templates live in
 * Documents (category Templates), never in code: the newest file whose name
 * starts with the template's number is used. Fields look like
 * {{lease.start_date}}; every field in the template must be filled before a
 * document is made.
 */

export type FieldKind = "text" | "long" | "date" | "money" | "number" | "percent";
export type FieldDef = { label: string; kind?: FieldKind; help?: string; optional?: boolean };

export type TemplateKey = "NOP-01" | "NOP-02" | "NOP-03" | "NOP-04" | "NOP-05" | "NOP-06";
export const TEMPLATES: { key: TemplateKey; name: string; makes: "lease" | "document"; direction?: "nop_collecting" | "nop_paying"; rentType?: string; related?: boolean; note: string }[] = [
  { key: "NOP-01", name: "Residential lease, outside tenant", makes: "lease", direction: "nop_collecting", rentType: "gross", note: "A home rented to someone unrelated to the owners." },
  { key: "NOP-02", name: "Residential lease, related company or owner", makes: "lease", direction: "nop_collecting", rentType: "gross", related: true, note: "A home rented to TMS Law, another owner company, or an owner." },
  { key: "NOP-03", name: "Commercial lease, triple net", makes: "lease", direction: "nop_collecting", rentType: "triple_net", note: "Office or commercial space; the tenant pays its share of taxes and insurance." },
  { key: "NOP-04", name: "Master lease, NOP as tenant", makes: "lease", direction: "nop_paying", rentType: "gross", related: true, note: "NOP leases a home from an owner (like 6454 Ridglea Crest)." },
  { key: "NOP-05", name: "Office sublease", makes: "document", note: "An office, desk or conference room inside a building a company leases from NOP. NOP is not a party, so no NOP lease is created." },
  { key: "NOP-06", name: "Company consent, related-party lease or loan", makes: "document", note: "The members' written consent for a lease or loan with an owner or an owner's company." },
];

/** Labels and kinds for known fields; a field not listed here is still asked for, labeled from its name. */
export const FIELDS: Record<string, FieldDef> = {
  "property.address": { label: "Property address" },
  "company.signer_name": { label: "Signs for NOP" },
  "company.signer_title": { label: "Signer's title" },
  "company.email": { label: "NOP's email for notices" },
  "tenant.legal_name": { label: "Tenant's legal name" },
  "tenant.entity_type": { label: "Tenant's entity type", help: "For example: a Texas professional limited liability company" },
  "tenant.signer_name": { label: "Signs for the tenant" },
  "tenant.signer_title": { label: "Tenant signer's title" },
  "tenant.names": { label: "All tenants' names" },
  "tenant.1.name": { label: "Tenant 1" }, "tenant.2.name": { label: "Tenant 2", optional: true }, "tenant.3.name": { label: "Tenant 3", optional: true }, "tenant.4.name": { label: "Tenant 4", optional: true },
  "lease.start_date": { label: "Start date", kind: "date" },
  "lease.end_date": { label: "End date", kind: "date" },
  "lease.move_in_date": { label: "Move-in date", kind: "date" },
  "lease.monthly_rent": { label: "Monthly rent", kind: "money" },
  "lease.base_rent": { label: "Base rent a month", kind: "money" },
  "lease.nnn_estimate": { label: "Taxes and insurance estimate a month", kind: "money" },
  "lease.nnn_year": { label: "Year of the estimate", kind: "number" },
  "lease.tenant_share": { label: "Tenant's share of taxes and insurance", kind: "percent", help: "100% if the tenant pays for the whole building" },
  "lease.security_deposit": { label: "Security deposit", kind: "money" },
  "lease.prorated_rent": { label: "Prorated first month's rent", kind: "money" },
  "lease.late_fee": { label: "Late charge", help: "For example: $50, or 5% of the unpaid rent" },
  "lease.late_fee_initial": { label: "First late fee", kind: "money" },
  "lease.late_fee_daily": { label: "Daily late fee", kind: "money" },
  "lease.returned_payment_fee": { label: "Returned payment fee", kind: "money" },
  "lease.animal_deposit": { label: "Animal deposit", kind: "money" },
  "lease.animal_fee": { label: "Monthly animal fee", kind: "money" },
  "animal.description": { label: "Animals allowed", help: "Write \"None\" if no animals" },
  "lease.liability_coverage": { label: "Liability insurance the tenant carries", kind: "money" },
  "lease.minor_repair_limit": { label: "Tenant pays repairs under", kind: "money" },
  "lease.alteration_limit": { label: "Alterations allowed without consent up to", kind: "money" },
  "lease.market_rent_support": { label: "Fair rent support", kind: "long", help: "What shows the rent is what an unrelated tenant would pay (listings, a broker's opinion)" },
  "lease.relationship": { label: "Relationship to NOP" },
  "lease.business_purpose": { label: "Business reason for the lease", kind: "long" },
  "lease.permitted_occupants": { label: "Who will stay there", kind: "long" },
  "lease.permitted_use": { label: "Permitted use" },
  "lease.sublease_rule": { label: "Subleasing rule", kind: "long" },
  "lease.other_occupants": { label: "Other occupants" },
  "lease.guest_days": { label: "Guest days allowed", kind: "number" },
  "lease.vehicles_allowed": { label: "Vehicles allowed", kind: "number" },
  "lease.renters_insurance_rule": { label: "Renter's insurance rule" },
  "lease.month_to_month_increase": { label: "Month-to-month rent increase" },
  "lease.utilities_payer": { label: "Who pays utilities" },
  "lease.yard_cleaning_payer": { label: "Who pays yard care and cleaning" },
  "lease.conference_terms": { label: "Conference room terms" },
  "lease.included_services": { label: "Services included in rent" },
  "premises.description": { label: "Premises" },
  "premises.square_feet": { label: "Square feet", kind: "number" },
  "premises.reserved_rights": { label: "Rights of others in the building", kind: "long" },
  "premises.shared_space": { label: "Shared space" },
  "premises.space_letter_and_name": { label: "Private space (letter and name)" },
  "loan.lender": { label: "Lender" },
  "loan.note_date": { label: "Note date", kind: "date" },
  "loan.lease_limits": { label: "Limits the loan puts on leases", kind: "long" },
  "main_lease.date": { label: "Date of the main lease", kind: "date" },
  "sublandlord.legal_name": { label: "Sublandlord" }, "sublandlord.entity_type": { label: "Sublandlord's entity type" },
  "sublandlord.signer_name": { label: "Signs for the sublandlord" }, "sublandlord.signer_title": { label: "Sublandlord signer's title" },
  "subtenant.legal_name": { label: "Subtenant" }, "subtenant.signer_name": { label: "Signs for the subtenant" }, "subtenant.signer_title": { label: "Subtenant signer's title" },
  "owner.legal_name": { label: "Owner (landlord)" }, "owner.signer_name": { label: "Signs for the owner" },
  "lease.payee": { label: "Rent is paid to" }, "lease.payee_account_last4": { label: "Payee account, last 4 digits" },
  "lease.mortgage_payer": { label: "Who pays the mortgage" }, "lease.property_tax_payer": { label: "Who pays property tax" }, "lease.insurance_payer": { label: "Who pays insurance" },
  "lease.hoa_payer": { label: "Who pays HOA dues" }, "lease.service_payer": { label: "Who pays services" }, "lease.major_repair_payer": { label: "Who pays major repairs" },
  "lease.early_end_notice": { label: "Notice to end early" }, "lease.sublease_types": { label: "Subleases allowed" },
  "consent.transaction": { label: "Transaction" }, "consent.other_party": { label: "Other party" }, "consent.interested_members": { label: "Interested members" },
  "consent.key_terms": { label: "Key terms", kind: "long" }, "consent.support": { label: "Support for the terms", kind: "long" },
  "consent.effective_date": { label: "Effective date", kind: "date" }, "consent.signer_name": { label: "Signs for NOP" },
};

export class TemplateError extends Error {}

export function labelFor(key: string): FieldDef {
  return FIELDS[key] ?? { label: key.split(".").slice(1).join(" ").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) || key };
}

const XML_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (xml: string) => xml.replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** The template file (newest upload in Templates whose name starts with the key). */
export async function templateFile(key: TemplateKey): Promise<{ id: number; title: string; bytes: Buffer } | null> {
  if (!db) return null;
  const num = key.slice(4);
  const r = rowsOf<{ id: number; title: string }>(await db.execute(sql`
    select id, title from nop.document where category = 'Templates' and deleted_at is null and upload_state = 'ready'
      and (original_name ~* ${`^NOP[-_ ]?${num}[-_ ]`} or title ~* ${`^NOP[-_ ]?${num}[-_ ]`}) and original_name ~* '\\.docx$'
    order by uploaded_at desc limit 1`))[0];
  if (!r) return null;
  const parts: Buffer[] = [];
  for await (const c of readChunks(Number(r.id))) parts.push(c);
  return { id: Number(r.id), title: r.title, bytes: Buffer.concat(parts) };
}

/** Every {{field}} in the template, in order of first appearance. */
export async function templateFields(docx: Buffer): Promise<string[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(docx);
  const seen: string[] = [];
  for (const name of Object.keys(zip.files).filter((n) => XML_PARTS.test(n)).sort((a, b) => (a === "word/document.xml" ? -1 : b === "word/document.xml" ? 1 : a.localeCompare(b)))) {
    const text = plain(await zip.file(name)!.async("string"));
    for (const m of text.matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)) if (!seen.includes(m[1])) seen.push(m[1]);
  }
  return seen;
}

/** Write a value the way the lease reads it. */
export function formatValue(key: string, raw: string): string {
  const v = raw.trim();
  const kind = labelFor(key).kind ?? "text";
  if (!v) return "";
  if (kind === "money") {
    const n = Number(v.replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? n.toLocaleString("en-US", { style: "currency", currency: "USD" }) : v;
  }
  if (kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (kind === "percent") return /%$/.test(v) ? v : `${v}%`;
  return v;
}

/** Fill the template. Every field must have a value (blank optional fields print as nothing). */
export async function fillTemplate(docx: Buffer, values: Record<string, string>): Promise<Buffer> {
  const fields = await templateFields(docx);
  const missing = fields.filter((f) => !labelFor(f).optional && !(values[f] ?? "").trim());
  if (missing.length) throw new TemplateError(`Fill in: ${missing.map((m) => labelFor(m).label).join(", ")}.`);
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(docx);
  const val = (k: string) => esc(formatValue(k, values[k] ?? "")).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">');
  for (const name of Object.keys(zip.files).filter((n) => XML_PARTS.test(n))) {
    let xml = await zip.file(name)!.async("string");
    // The templates mark blanks in gold on a pale fill; a filled lease prints as plain text.
    xml = xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => (/\{\{[^}]*\}\}/.test(plain(p)) ? p.replace(/<w:shd [^>]*w:fill="FBF3DF"[^>]*\/>/gi, "").replace(/<w:color w:val="8A5A00"\/>/gi, "") : p));
    // Fields typed in one piece.
    xml = xml.replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_m, k: string) => val(k));
    // A field Word split across several runs: put the paragraph's text in its first run.
    xml = xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => {
      if (!/\{\{[^}]*\}\}/.test(plain(p))) return p;
      const texts = [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g)];
      if (!texts.length) return p;
      const joined = texts.map((t) => t[1]).join("").replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_m, k: string) => val(k));
      let i = 0;
      return p.replace(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g, () => (i++ === 0 ? `<w:t xml:space="preserve">${joined}</w:t>` : "<w:t></w:t>"));
    });
    zip.file(name, xml);
  }
  return Buffer.from(await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
}

/** Rules a property's loan puts on leases (115 W. River: three years at most, no purchase option). */
export function leaseLimitProblems(flags: string[], startIso: string, endIso: string, values: Record<string, string>): string[] {
  const out: string[] = [];
  if (flags.some((f) => /LEASES_MAX_3_YEARS/.test(f))) {
    if (startIso && endIso) {
      const s = new Date(`${startIso}T12:00:00Z`); s.setUTCFullYear(s.getUTCFullYear() + 3); s.setUTCDate(s.getUTCDate() - 1);
      if (endIso > s.toISOString().slice(0, 10)) out.push(`The deed of trust on this property allows leases of three years or less. End the lease by ${s.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} or earlier.`);
    }
    const text = Object.values(values).join(" \n ");
    if (/option to (buy|purchase)|purchase option|right of first (refusal|offer)|option to acquire/i.test(text)) out.push("The deed of trust on this property does not allow a purchase option or a right of first refusal in a lease. Take that wording out.");
  }
  return out;
}
