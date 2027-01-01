import "server-only";
import { createHash, randomBytes } from "node:crypto";
import JSZip from "jszip";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { computeReports, type Reports } from "./reports";
import { ALL_KEYS, statementSheets, statementsCsv, statementsDocument } from "./statement-render";
import { reportRows } from "./report-render";
import { buildXlsx, type XCell } from "./xlsx";
import { htmlToPdf, logoDataUrl } from "./pdf";
import { readChunks, saveFile } from "./files";
import { loanDetail } from "./loans";
import { inventory } from "./properties";
import { money, propertyShortName } from "./statements";

/**
 * The accountant package: one zip with the year's reports, ledger, loan
 * schedules, asset list, mileage, 1099 review, chosen documents and a cover
 * page of open questions. Each build is saved as a document that never
 * changes. The accountant gets a read-only link that expires and opens only
 * that one package; only a hash of the link is stored.
 */

type Obj = Record<string, unknown>;
export class PackageError extends Error {}
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d == null ? null : String(d).slice(0, 10));
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmtLong = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const safe = (s: string) => s.replace(/[^\w.\- ()&,]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const KEY_DOC_CATEGORIES = ["Company records", "Deeds and closings", "Loans", "Leases", "Insurance", "Property tax", "Tax returns", "Bank statements"];
const NEVER_CATEGORIES = ["Templates", "Photos", "Prospects"];
export const LINK_DAYS = [7, 14, 30] as const;

/* ---------- checklist ---------- */

export type CheckItem = { key: string; label: string; ok: boolean; detail: string; href?: string };

export async function packageChecklist(year: number, r?: Reports): Promise<CheckItem[]> {
  if (!db) return [];
  const rep = r ?? (await computeReports(db, `${year}-01-01`, `${year}-12-31`, { only: ["vendors"] }));
  const locked = Number(rowsOf<Obj>(await db.execute(sql`select count(*) n from nop.period where status = 'locked' and extract(year from month) = ${year}`))[0]?.n ?? 0);
  const first = ymd(rowsOf<Obj>(await db.execute(sql`select min(entry_date) d from nop.journal_entry where status = 'posted'`))[0]?.d);
  const firstMonth = first && first.startsWith(String(year)) ? Number(first.slice(5, 7)) : 1;
  const months = 13 - firstMonth;
  const ask = Number(rowsOf<Obj>(await db.execute(sql`select count(*) n from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id where e.status = 'posted' and l.coding_status = 'ask' and extract(year from e.entry_date) = ${year}`))[0]?.n ?? 0);
  const uncoded = rep.pl.uncoded.reduce((t, l) => t + Math.abs(l.amount), 0);
  const questions = Number(rowsOf<Obj>(await db.execute(sql`select count(*) n from nop.open_item where status = 'open' and priority = 'accountant'`))[0]?.n ?? 0);
  const company = rowsOf<Obj>(await db.execute(sql`select federal_filing_type from nop.company where id = 1`))[0];
  const unconfirmedLoans = rowsOf<Obj>(await db.execute(sql`select code from nop.loan where coalesce(rate_status, '') !~* '^confirmed'`)).length;
  const needW9 = rep.extras.vendors.rows.filter((v) => v.mayNeed.startsWith("Form") && v.w9 !== "on file" && v.w9 !== "received");
  return [
    { key: "months", label: `Every month of ${year} closed`, ok: locked >= months, detail: `${locked} of ${months} month${months === 1 ? "" : "s"} closed${firstMonth > 1 ? ` (the books start in ${fmtLong(first!).split(" ")[0]})` : ""}. Until then the package is marked Draft.`, href: "/admin/nop/bookkeeping?v=close" },
    { key: "coded", label: "Every bank line coded", ok: ask === 0 && uncoded === 0, detail: ask || uncoded ? `${ask} line${ask === 1 ? "" : "s"} marked Ask${uncoded ? `; ${money(uncoded)} uncoded` : ""}.` : "Nothing left to code.", href: "/admin/nop/bookkeeping?v=review" },
    { key: "balances", label: "Balance sheet balances", ok: rep.balance.balanced, detail: rep.balance.balanced ? "Assets equal liabilities and equity." : `Off by ${money(rep.balance.difference)}.`, href: "/admin/nop/reports?s=balance" },
    { key: "filing", label: "Federal filing type confirmed", ok: !!company && company.federal_filing_type !== "unconfirmed", detail: company?.federal_filing_type === "unconfirmed" || !company ? "Not confirmed yet: one of the accountant's questions." : String(company.federal_filing_type) },
    { key: "loans", label: "Loan terms confirmed", ok: unconfirmedLoans === 0, detail: unconfirmedLoans ? `${unconfirmedLoans} loan${unconfirmedLoans === 1 ? "" : "s"} with terms not confirmed.` : "All confirmed.", href: "/admin/nop/loans" },
    { key: "w9", label: "W-9 on file for each payee who may need a 1099", ok: needW9.length === 0, detail: needW9.length ? needW9.map((v) => v.payee).join(", ") : "None missing.", href: "/admin/nop/taxes?v=1099" },
    { key: "questions", label: "Questions for the accountant", ok: questions === 0, detail: questions ? `${questions} open for the accountant; every open question is listed on the cover page.` : "None open." },
  ];
}

/* ---------- documents to include ---------- */

export type DocChoice = { id: number; title: string; category: string; property: string | null; taxYear: number | null; bytes: number; suggested: boolean };

export async function documentChoices(year: number): Promise<DocChoice[]> {
  if (!db) return [];
  const rows = rowsOf<Obj>(await db.execute(sql`
    select d.id, d.title, d.category, p.address, d.tax_year, d.bytes from nop.document d left join nop.property p on p.id = d.property_id
    where d.deleted_at is null and d.upload_state = 'ready' and not d.highly_confidential
      and d.category not in (${sql.join(NEVER_CATEGORIES.map((c) => sql`${c}`), sql`, `)})
      and not exists (select 1 from nop.accountant_package a where a.document_id = d.id)
    order by d.category, d.title`));
  return rows.map((r) => {
    const ty = r.tax_year == null ? null : Number(r.tax_year);
    const cat = String(r.category);
    return { id: Number(r.id), title: String(r.title), category: cat, property: r.address ? propertyShortName(String(r.address)) : null, taxYear: ty, bytes: Number(r.bytes),
      suggested: KEY_DOC_CATEGORIES.includes(cat) && (ty == null || ty === year || ty === year - 1) };
  });
}

/* ---------- building ---------- */

async function pdfOrHtml(html: string, base: string): Promise<{ name: string; data: Buffer }> {
  try { return { name: `${base}.pdf`, data: await htmlToPdf(html) }; }
  catch { return { name: `${base}.html`, data: Buffer.from(html) }; }
}

function coverHtml(year: number, r: Reports, checks: CheckItem[], questions: { item: string; priority: string | null }[], contents: { name: string; bytes: number }[], company: Obj | undefined, logo: string, builtBy: string): string {
  const draft = r.draft;
  const t = (cents: number) => money(cents, false);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Accountant package ${year}</title><style>
    @page { size: Letter; margin: 0.7in; } body { font-family: Georgia, 'Times New Roman', serif; color: #1d2421; font-size: 12px; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #034333; padding-bottom: 8px; }
    header img { height: 46px; } h1 { font-size: 20px; color: #034333; margin: 16px 0 4px; } h2 { font-size: 14px; color: #034333; margin: 18px 0 6px; }
    .stamp { border: 2px solid #a32d2d; color: #a32d2d; padding: 2px 8px; font-weight: bold; letter-spacing: .05em; }
    table { border-collapse: collapse; width: 100%; } td, th { padding: 3px 6px; border-bottom: 1px solid #e4e1d8; text-align: left; vertical-align: top; } td.num { text-align: right; }
    .ok { color: #2f6b3a; } .no { color: #a32d2d; } ol li { margin-bottom: 3px; } .mut { color: #6b7671; }
  </style></head><body>
  <header><img src="${logo}" alt="New Orleans Properties, LLC">${draft ? '<span class="stamp">DRAFT</span>' : ""}</header>
  <h1>Accountant package, tax year ${year}</h1>
  <p>New Orleans Properties, LLC. Built ${esc(fmtLong(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" })))} by ${esc(builtBy)}. Cash basis, from the company's books.${draft ? " <strong>Draft:</strong> some months of the year are still open, so amounts can change." : ""}</p>
  <p>Federal filing type: <strong>${esc(company?.federal_filing_type === "unconfirmed" || !company ? "not confirmed (see the questions below)" : company.federal_filing_type)}</strong>. Depreciation and the tax return are for the accountant; nothing here is tax advice.</p>
  <h2>Totals for ${year}</h2>
  <table><tbody>
    <tr><td>Income</td><td class="num">${t(r.pl.income.total)}</td></tr><tr><td>Expenses (before depreciation)</td><td class="num">${t(r.pl.expenses.total)}</td></tr>
    <tr><td><strong>Net income (loss)</strong></td><td class="num"><strong>${t(r.pl.net)}</strong></td></tr>
    <tr><td>Cash at December 31</td><td class="num">${t(r.cash.closing)}</td></tr><tr><td>Total assets</td><td class="num">${t(r.balance.assets.total)}</td></tr>
    <tr><td>Total liabilities</td><td class="num">${t(r.balance.liabilities.total)}</td></tr><tr><td>Members' equity (deficit)</td><td class="num">${t(r.balance.equity.total)}</td></tr>
    ${r.pl.uncoded.length ? `<tr><td class="no">Uncoded amounts, not in income</td><td class="num no">${t(r.pl.uncoded.reduce((s, l) => s + l.amount, 0))}</td></tr>` : ""}
  </tbody></table>
  <h2>Checklist</h2>
  <table><tbody>${checks.map((c) => `<tr><td class="${c.ok ? "ok" : "no"}">${c.ok ? "✓" : "✗"}</td><td>${esc(c.label)}<div class="mut">${esc(c.detail)}</div></td></tr>`).join("")}</tbody></table>
  <h2>Open questions (${questions.length})</h2>
  ${questions.length ? `<ol>${questions.map((q) => `<li>${esc(q.item)}${q.priority && q.priority !== "accountant" ? ` <span class="mut">(${esc(q.priority)})</span>` : ""}</li>`).join("")}</ol>` : "<p>None.</p>"}
  <h2>What is in this package</h2>
  <table><tbody>${contents.map((c) => `<tr><td>${esc(c.name)}</td><td class="num mut">${c.bytes >= 1048576 ? `${(c.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(c.bytes / 1024))} KB`}</td></tr>`).join("")}</tbody></table>
  </body></html>`;
}

export type PackageRow = { id: number; year: number; builtAt: string; builtBy: string | null; draft: boolean; documentId: number | null; bytes: number; sentOn: string | null; sentTo: string | null; sentBy: string | null; totals: Obj; contents: { name: string; bytes: number }[];
  links: { id: number; createdAt: string; createdBy: string; expiresAt: string; revokedAt: string | null; lastOpenedAt: string | null; openedCount: number; live: boolean }[] };

export async function buildPackage(year: number, documentIds: number[], actor: string): Promise<{ id: number; documentId: number }> {
  if (!db) throw new PackageError("The database is not configured.");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new PackageError("Choose a tax year.");
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const r = await computeReports(db, from, to);
  const checks = await packageChecklist(year, r);
  const zip = new JSZip();
  const contents: { name: string; bytes: number }[] = [];
  // Text is compressed; PDFs, spreadsheets, images and other already-compressed files are stored as they are (faster, same size).
  const packed = (name: string) => !/\.(csv|txt|html?|json|xml|md)$/i.test(name);
  const add = (name: string, data: Buffer | string) => { const b = typeof data === "string" ? Buffer.from(data) : data; zip.file(name, b, packed(name) ? { compression: "STORE" } : {}); contents.push({ name, bytes: b.length }); };
  const logo = await logoDataUrl();

  // Reports
  const reportsPdf = await pdfOrHtml(statementsDocument(r, ALL_KEYS, logo, { title: `Reports ${year}` }), `01 Reports ${year}`);
  add(reportsPdf.name, reportsPdf.data);
  add(`02 Reports ${year}.xlsx`, await buildXlsx(statementSheets(r, ALL_KEYS)));
  add(`03 General Ledger ${year}.csv`, statementsCsv(r, ["ledger"]));

  // Loan schedules: one sheet per loan, with what the books show was paid.
  const loans = rowsOf<Obj>(await db.execute(sql`select code from nop.loan order by direction desc, id`));
  const loanSheets: { name: string; rows: XCell[][] }[] = [];
  for (const { code } of loans) {
    const d = await loanDetail(String(code));
    if (!d) continue;
    const L = d.loan;
    loanSheets.push({ name: `${L.holder ?? L.party}`.slice(0, 24) + (L.address ? ` ${propertyShortName(L.address)}`.slice(0, 7) : ""), rows: [
      [`${L.direction === "nop_paying" ? "NOP pays" : "NOP made"}: ${L.holder ?? L.party}${L.address ? `, ${L.address}` : ""}`],
      ["Rate", `${(L.rate * 100).toFixed(3)}%`, "Terms confirmed", L.confirmed ? "Yes" : "No"],
      ["Original principal", L.principal / 100, "Note date", L.noteDate, "Maturity", L.maturity],
      [],
      ["No.", "Due", "Payment", "Interest", "Principal", "Balance after", "Paid on", "Status"],
      ...d.schedule.map((s) => [s.no, s.due, s.payment / 100, s.interest / 100, s.principal / 100, s.balance / 100, s.paid?.date ?? null, s.status] as XCell[]),
    ] });
  }
  if (loanSheets.length) add(`04 Loan Schedules.xlsx`, await buildXlsx(loanSheets));

  // Asset list: buildings and land at cost, then the inventory.
  const props = rowsOf<Obj>(await db.execute(sql`select code, address, type, status, acquired_on, purchase_price, land_basis, building_basis from nop.property where status in ('owned', 'sold') order by id`));
  const items = await inventory();
  add(`05 Asset List.xlsx`, await buildXlsx([
    { name: "Real property", rows: [["Real property owned by the company (cost; depreciation is for the accountant)"], ["Property", "Type", "Status", "Acquired", "Price", "Land", "Building"],
      ...props.map((p) => [String(p.address), String(p.type), String(p.status), ymd(p.acquired_on), p.purchase_price == null ? null : Number(p.purchase_price), p.land_basis == null ? null : Number(p.land_basis), p.building_basis == null ? null : Number(p.building_basis)] as XCell[])] },
    { name: "Inventory", rows: [["Inventory of furniture, equipment and other items"], ["Location", "Room", "Item", "Category", "Serial", "Acquired", "Cost", "Condition", "Owner", "Gone on", "Notes"],
      ...items.map((i) => [i.location, i.room, i.name, i.category, i.serial, i.acquiredOn, i.cost == null ? null : i.cost / 100, i.condition, i.owner, i.disposedOn, i.notes] as XCell[])] },
  ]));

  add(`06 Night Log - 4121 Middlebrook.txt`, `New Orleans Properties, LLC - tax year ${year}\r\n\r\nNight log for 4121 Middlebrook: the owners did not keep a night log for this property.\r\nThe accountant decides the tax treatment of the owners' use (see the open questions on the cover page).\r\n`);

  const trips = rowsOf<Obj>(await db.execute(sql`select trip_date, miles, place, purpose, company, vehicle, notes from nop.mileage where extract(year from trip_date) = ${year} order by trip_date, id`));
  const q = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const byCo = new Map<string, number>();
  for (const t of trips) byCo.set(String(t.company), (byCo.get(String(t.company)) ?? 0) + Number(t.miles));
  add(`07 Mileage Log ${year}.csv`, "\uFEFF" + [["Date", "Miles", "Place", "Purpose", "For", "Vehicle", "Notes"], ...trips.map((t) => [ymd(t.trip_date), Number(t.miles).toFixed(1), t.place, t.purpose, t.company, t.vehicle, t.notes]), [], ...[...byCo].map(([k, v]) => [`Total ${k}`, v.toFixed(1)])].map((row) => row.map(q).join(",")).join("\r\n"));

  add(`08 1099 Review ${year}.xlsx`, await buildXlsx([{ name: "1099 Review", rows: [[`Payments by vendor, ${year} - for the accountant to review`], [], ...reportRows(r, "vendors")] }]));

  // Chosen documents, read straight from storage.
  const chosen = documentIds.length ? rowsOf<Obj>(await db.execute(sql`select id, title, original_name, category, highly_confidential from nop.document where id in (${sql.join(documentIds.map((i) => sql`${i}`), sql`, `)}) and deleted_at is null and upload_state = 'ready'`)) : [];
  if (chosen.some((d) => d.highly_confidential)) throw new PackageError("A highly confidential document cannot go in the package. Untick it.");
  const used = new Set<string>();
  for (const d of chosen) {
    const parts: Buffer[] = [];
    for await (const c of readChunks(Number(d.id))) parts.push(c);
    const orig = String(d.original_name || d.title);
    const ext = /\.[A-Za-z0-9]{1,5}$/.test(orig) ? orig.slice(orig.lastIndexOf(".")) : "";
    let name = `09 Documents/${safe(String(d.category))}/${safe(String(d.title).replace(/\.[A-Za-z0-9]{1,5}$/, ""))}${ext}`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = name.replace(/( \(\d+\))?(\.[^.]*)?$/, (_m, _n, e) => ` (${i})${e ?? ""}`);
    used.add(name.toLowerCase());
    add(name, Buffer.concat(parts));
  }

  const questions = rowsOf<{ item: string; priority: string | null }>(await db.execute(sql`select item, priority from nop.open_item where status = 'open' order by (priority = 'accountant') desc, id`));
  const company = rowsOf<Obj>(await db.execute(sql`select federal_filing_type from nop.company where id = 1`))[0];
  const coverList = [{ name: "00 Cover and open questions.pdf", bytes: 0 }, ...contents];
  const cover = await pdfOrHtml(coverHtml(year, r, checks, questions, coverList.slice(1), company, logo, actor), "00 Cover and open questions");
  zip.file(cover.name, cover.data, { compression: "STORE" });
  contents.unshift({ name: cover.name, bytes: cover.data.length });

  const data = Buffer.from(await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } }));
  const stamp = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const docId = await saveFile(data, { title: `Accountant package ${year}${r.draft ? " (draft)" : ""}, built ${stamp}`, originalName: `NOP-Accountant-Package-${year}.zip`, category: "Tax returns", mime: "application/zip", taxYear: year, notes: "Accountant package. Kept exactly as built; it cannot be changed or moved to the trash." }, actor);
  const totals = { income: r.pl.income.total, expenses: r.pl.expenses.total, net: r.pl.net, cash: r.cash.closing, assets: r.balance.assets.total, liabilities: r.balance.liabilities.total, equity: r.balance.equity.total, balanced: r.balance.balanced, uncoded: r.pl.uncoded.reduce((s, l) => s + l.amount, 0), openQuestions: questions.length };
  const id = await db.transaction(async (tx) => {
    const row = rowsOf<Obj>(await tx.execute(sql`insert into nop.accountant_package (tax_year, storage_key, totals, document_id, built_by, draft, contents)
      values (${year}, ${`document:${docId}`}, ${JSON.stringify(totals)}::jsonb, ${docId}, ${actor}, ${r.draft}, ${JSON.stringify(contents)}::jsonb) returning id`))[0];
    await nopAudit(tx, actor, "build", "accountant_package", Number(row.id), null, { year, documentId: docId, draft: r.draft, totals, files: contents.length });
    return Number(row.id);
  });
  return { id, documentId: docId };
}

/* ---------- reading, sending, links ---------- */

export async function packages(year?: number): Promise<PackageRow[]> {
  if (!db) return [];
  const rows = rowsOf<Obj>(await db.execute(sql`select a.*, d.bytes from nop.accountant_package a left join nop.document d on d.id = a.document_id ${year ? sql`where a.tax_year = ${year}` : sql``} order by a.built_at desc`));
  const links = rowsOf<Obj>(await db.execute(sql`select * from nop.package_link order by created_at desc`));
  const now = Date.now();
  return rows.map((a) => ({
    id: Number(a.id), year: Number(a.tax_year), builtAt: new Date(a.built_at as string).toISOString(), builtBy: (a.built_by as string) ?? null, draft: !!a.draft, documentId: a.document_id == null ? null : Number(a.document_id), bytes: Number(a.bytes ?? 0),
    sentOn: ymd(a.sent_on), sentTo: (a.sent_to as string) ?? null, sentBy: (a.sent_by as string) ?? null, totals: (a.totals as Obj) ?? {}, contents: (a.contents as { name: string; bytes: number }[]) ?? [],
    links: links.filter((l) => Number(l.package_id) === Number(a.id)).map((l) => {
      const exp = new Date(l.expires_at as string).getTime();
      return { id: Number(l.id), createdAt: new Date(l.created_at as string).toISOString(), createdBy: String(l.created_by), expiresAt: new Date(exp).toISOString(), revokedAt: l.revoked_at ? new Date(l.revoked_at as string).toISOString() : null,
        lastOpenedAt: l.last_opened_at ? new Date(l.last_opened_at as string).toISOString() : null, openedCount: Number(l.opened_count), live: !l.revoked_at && exp > now };
    }),
  }));
}

export async function markSent(packageId: number, sentOn: string, sentTo: string, actor: string): Promise<void> {
  if (!db) throw new PackageError("The database is not configured.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sentOn)) throw new PackageError("Enter the date it was sent.");
  if (!sentTo.trim()) throw new PackageError("Enter who it was sent to.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Obj>(await tx.execute(sql`select sent_on, sent_to from nop.accountant_package where id = ${packageId}`))[0];
    if (!before) throw new PackageError("That package is not on the list.");
    await tx.execute(sql`update nop.accountant_package set sent_on = ${sentOn}::date, sent_to = ${sentTo.trim()}, sent_by = ${actor} where id = ${packageId}`);
    await nopAudit(tx, actor, "mark_sent", "accountant_package", packageId, before, { sent_on: sentOn, sent_to: sentTo.trim() });
  });
}

/** A new link for one package. Every other live link is ended, so only one package is open to the accountant at a time. Returns the token once; only its hash is kept. */
export async function createLink(packageId: number, days: number, actor: string): Promise<{ token: string; expiresAt: string }> {
  if (!db) throw new PackageError("The database is not configured.");
  if (!(LINK_DAYS as readonly number[]).includes(days)) throw new PackageError("Choose 7, 14 or 30 days.");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
  await db.transaction(async (tx) => {
    const p = rowsOf<Obj>(await tx.execute(sql`select id from nop.accountant_package where id = ${packageId}`))[0];
    if (!p) throw new PackageError("That package is not on the list.");
    const ended = rowsOf<Obj>(await tx.execute(sql`update nop.package_link set revoked_at = now(), revoked_by = ${actor} where revoked_at is null and expires_at > now() returning id, package_id`));
    const row = rowsOf<Obj>(await tx.execute(sql`insert into nop.package_link (package_id, token_hash, expires_at, created_by) values (${packageId}, ${hashToken(token)}, ${expiresAt}::timestamptz, ${actor}) returning id`))[0];
    await nopAudit(tx, actor, "create_link", "accountant_package", packageId, ended.length ? { ended: ended.map((e) => Number(e.id)) } : null, { linkId: Number(row.id), days, expiresAt });
  });
  return { token, expiresAt };
}

export async function revokeLink(linkId: number, actor: string): Promise<void> {
  if (!db) throw new PackageError("The database is not configured.");
  await db.transaction(async (tx) => {
    const l = rowsOf<Obj>(await tx.execute(sql`update nop.package_link set revoked_at = now(), revoked_by = ${actor} where id = ${linkId} and revoked_at is null returning package_id`))[0];
    if (!l) throw new PackageError("That link has already ended.");
    await nopAudit(tx, actor, "revoke_link", "accountant_package", Number(l.package_id), { linkId }, { revoked: true });
  });
}

/** What the accountant's link opens, or null if the link is unknown, ended or expired. Counts the visit and logs it. */
export async function openLink(token: string, opts: { download?: boolean; count?: boolean } = {}): Promise<{ year: number; builtAt: string; draft: boolean; sentOn: string | null; contents: { name: string; bytes: number }[]; documentId: number; bytes: number; expiresAt: string } | null> {
  if (!db || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const l = rowsOf<Obj>(await db.execute(sql`select l.id, l.expires_at, a.id package_id, a.tax_year, a.built_at, a.draft, a.sent_on, a.contents, a.document_id, d.bytes
    from nop.package_link l join nop.accountant_package a on a.id = l.package_id join nop.document d on d.id = a.document_id and d.deleted_at is null
    where l.token_hash = ${hashToken(token)} and l.revoked_at is null and l.expires_at > now()`))[0];
  if (!l) return null;
  if (opts.count !== false) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`update nop.package_link set opened_count = opened_count + 1, last_opened_at = now() where id = ${l.id as number}`);
      await nopAudit(tx, "accountant link", opts.download ? "download" : "open", "accountant_package", Number(l.package_id), null, { linkId: Number(l.id) });
    });
  }
  return { year: Number(l.tax_year), builtAt: new Date(l.built_at as string).toISOString(), draft: !!l.draft, sentOn: ymd(l.sent_on), contents: (l.contents as { name: string; bytes: number }[]) ?? [], documentId: Number(l.document_id), bytes: Number(l.bytes), expiresAt: new Date(l.expires_at as string).toISOString() };
}

/** Package documents never change and never go to the trash. */
export async function isPackageDocument(run: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }, documentId: number): Promise<boolean> {
  return rowsOf(await run.execute(sql`select 1 from nop.accountant_package where document_id = ${documentId}`)).length > 0;
}
