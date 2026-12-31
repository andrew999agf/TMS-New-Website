import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopAudit, rowsOf } from "./audit";
import { signFileLink } from "./crypto";

/**
 * Private document storage for NOP.
 *
 * File bytes are kept in the database's nop schema (nop.file_chunk), never in
 * the website's public file storage or a public folder. A browser uploads a
 * file in pieces of at most CHUNK_BYTES (the hosting limit on one request is
 * about 4.5 MB); the last step checks the size and the SHA-256 fingerprint
 * of the whole file before it is marked ready.
 *
 * Files are opened only through /api/nop/file/<id>, with a link that expires
 * in LINK_SECONDS and works only for the owner it was made for.
 */
export const CHUNK_BYTES = 3 * 1024 * 1024;
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
export const LINK_SECONDS = 5 * 60;

export const DOCUMENT_CATEGORIES = [
  "Company records", "Deeds and closings", "Loans", "Leases", "Insurance", "Property tax", "Tax returns",
  "Bank statements", "Receipts", "Bills", "Surveys and plans", "Templates", "Photos", "Prospects",
] as const;

export type DocumentRow = {
  id: number; title: string; originalName: string | null; category: string; bytes: number; mime: string; taxYear: number | null;
  propertyCode: string | null; highlyConfidential: boolean; uploadedBy: string; uploadedAt: string; deletedAt: string | null;
};

export async function findDuplicate(sha256: string): Promise<{ id: number; title: string; category: string } | null> {
  if (!db) return null;
  const r = rowsOf<{ id: number; title: string; category: string }>(await db.execute(sql`
    select id, title, category from nop.document where sha256 = ${sha256} and upload_state = 'ready' and deleted_at is null order by id limit 1`))[0];
  return r ? { id: Number(r.id), title: r.title, category: r.category } : null;
}

export async function startUpload(input: {
  title: string; originalName: string; category: string; bytes: number; mime: string; sha256: string;
  taxYear?: number | null; propertyCode?: string | null; highlyConfidential?: boolean; notes?: string | null;
}, actor: string): Promise<number> {
  if (!db) throw new Error("The database is not configured.");
  const propertyId = input.propertyCode
    ? rowsOf<{ id: number }>(await db.execute(sql`select id from nop.property where code = ${input.propertyCode}`))[0]?.id ?? null
    : null;
  const id = rowsOf<{ id: number }>(await db.execute(sql`
    insert into nop.document (title, original_name, category, storage_key, sha256, bytes, mime, tax_year, property_id, highly_confidential, notes, uploaded_by)
    values (${input.title}, ${input.originalName}, ${input.category}, 'db', ${input.sha256}, ${input.bytes}, ${input.mime || "application/octet-stream"},
      ${input.taxYear ?? null}, ${propertyId}, ${!!input.highlyConfidential}, ${input.notes ?? null}, ${actor})
    returning id`))[0].id;
  await db.execute(sql`update nop.document set storage_key = ${`db:${id}`} where id = ${id}`);
  return Number(id);
}

export async function putChunk(documentId: number, no: number, data: Buffer): Promise<void> {
  if (!db) throw new Error("The database is not configured.");
  if (data.length === 0 || data.length > CHUNK_BYTES) throw new Error("A piece of the file was the wrong size.");
  const state = rowsOf<{ upload_state: string }>(await db.execute(sql`select upload_state from nop.document where id = ${documentId}`))[0]?.upload_state;
  if (state !== "uploading") throw new Error("This upload is already finished.");
  await db.execute(sql`insert into nop.file_chunk (document_id, no, data) values (${documentId}, ${no}, ${data})
    on conflict (document_id, no) do update set data = excluded.data`);
}

/** Check the stored pieces add up to the promised size and fingerprint, then mark the file ready. */
export async function finishUpload(documentId: number, actor: string): Promise<void> {
  if (!db) throw new Error("The database is not configured.");
  const doc = rowsOf<{ sha256: string; bytes: string; title: string; category: string }>(await db.execute(sql`select sha256, bytes::text, title, category from nop.document where id = ${documentId} and upload_state = 'uploading'`))[0];
  if (!doc) throw new Error("Upload not found.");
  const hash = createHash("sha256");
  let size = 0;
  for await (const piece of readChunks(documentId)) { hash.update(piece); size += piece.length; }
  if (size !== Number(doc.bytes) || hash.digest("hex") !== doc.sha256) {
    await db.execute(sql`delete from nop.document where id = ${documentId}`);
    throw new Error("The file did not arrive intact. Please upload it again.");
  }
  await db.execute(sql`update nop.document set upload_state = 'ready' where id = ${documentId}`);
  await nopAudit(db, actor, "upload", "document", documentId, null, { title: doc.title, category: doc.category, bytes: size });
}

export async function* readChunks(documentId: number): AsyncGenerator<Buffer> {
  if (!db) return;
  const nums = rowsOf<{ no: number }>(await db.execute(sql`select no from nop.file_chunk where document_id = ${documentId} order by no`));
  for (const { no } of nums) {
    const r = rowsOf<{ data: Buffer | Uint8Array }>(await db.execute(sql`select data from nop.file_chunk where document_id = ${documentId} and no = ${no}`))[0];
    if (r) yield Buffer.from(r.data);
  }
}

export async function listDocuments(opts: { trash?: boolean } = {}): Promise<DocumentRow[]> {
  if (!db) return [];
  const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`
    select d.id, d.title, d.original_name, d.category, d.bytes, d.mime, d.tax_year, p.code as property_code, d.highly_confidential, d.uploaded_by, d.uploaded_at, d.deleted_at
    from nop.document d left join nop.property p on p.id = d.property_id
    where d.upload_state = 'ready' and ${opts.trash ? sql`d.deleted_at is not null` : sql`d.deleted_at is null`}
    order by d.uploaded_at desc limit 1000`));
  return rows.map((r) => ({
    id: Number(r.id), title: String(r.title), originalName: (r.original_name as string) ?? null, category: String(r.category), bytes: Number(r.bytes), mime: String(r.mime),
    taxYear: r.tax_year == null ? null : Number(r.tax_year), propertyCode: (r.property_code as string) ?? null, highlyConfidential: !!r.highly_confidential,
    uploadedBy: String(r.uploaded_by), uploadedAt: new Date(r.uploaded_at as string).toISOString(), deletedAt: r.deleted_at ? new Date(r.deleted_at as string).toISOString() : null,
  }));
}

export function fileLink(documentId: number, actorId: number): string {
  const exp = Date.now() + LINK_SECONDS * 1000;
  return `/api/nop/file/${documentId}?exp=${exp}&sig=${signFileLink(documentId, actorId, exp)}`;
}

export const TRASH_DAYS = 30;

/** Move a document to the trash (kept 30 days, then removed for good). */
export async function trashDocument(id: number, actor: string): Promise<void> {
  if (!db) throw new Error("No database.");
  await db.transaction(async (tx) => {
    const before = rowsOf<Record<string, unknown>>(await tx.execute(sql`select id, title, category from nop.document where id = ${id} and deleted_at is null`))[0];
    if (!before) throw new Error("That document is not on the list.");
    if (rowsOf(await tx.execute(sql`select 1 from nop.accountant_package where document_id = ${id}`)).length) throw new Error("An accountant package is kept exactly as built, so it cannot go to the trash.");
    await tx.execute(sql`update nop.document set deleted_at = now(), deleted_by = ${actor} where id = ${id}`);
    await nopAudit(tx, actor, "trash", "document", id, before, { deleted: true });
  });
}

export async function restoreDocument(id: number, actor: string): Promise<void> {
  if (!db) throw new Error("No database.");
  await db.transaction(async (tx) => {
    const r = rowsOf<Record<string, unknown>>(await tx.execute(sql`update nop.document set deleted_at = null, deleted_by = null where id = ${id} and deleted_at is not null returning id, title`))[0];
    if (!r) throw new Error("That document is not in the trash.");
    await nopAudit(tx, actor, "restore", "document", id, { deleted: true }, r);
  });
}

/** Remove documents that have been in the trash for more than 30 days. Returns how many. */
export async function purgeTrash(actor: string): Promise<number> {
  if (!db) return 0;
  return db.transaction(async (tx) => {
    const old = rowsOf<{ id: number; title: string }>(await tx.execute(sql`
      select id, title from nop.document where deleted_at < now() - make_interval(days => ${TRASH_DAYS})`));
    if (old.length === 0) return 0;
    const ids = old.map((o) => Number(o.id));
    const list = sql.join(ids.map((i) => sql`${i}`), sql`, `);
    await tx.execute(sql`update nop.property set photo_document_id = null where photo_document_id in (${list})`);
    await tx.execute(sql`update nop.asset set photo_document_id = null where photo_document_id in (${list})`);
    await tx.execute(sql`update nop.task set proof_document_id = null where proof_document_id in (${list})`);
    await tx.execute(sql`delete from nop.document where id in (${list})`);
    for (const o of old) await nopAudit(tx, actor, "purge", "document", Number(o.id), { title: o.title }, null);
    return old.length;
  });
}

/** Change how a document is filed (title, category, property, year, highly confidential). */
export async function refileDocument(id: number, input: { title: string; category: string; propertyCode: string | null; taxYear: number | null; highlyConfidential: boolean }, actor: string): Promise<void> {
  if (!db) throw new Error("No database.");
  const title = input.title.trim();
  if (!title) throw new Error("Give the document a title.");
  if (!(DOCUMENT_CATEGORIES as readonly string[]).includes(input.category)) throw new Error("Choose a category.");
  if (input.taxYear != null && (input.taxYear < 1990 || input.taxYear > 2100)) throw new Error("The year looks wrong.");
  await db.transaction(async (tx) => {
    if (rowsOf(await tx.execute(sql`select 1 from nop.accountant_package where document_id = ${id}`)).length) throw new Error("An accountant package is kept exactly as built, so its filing cannot change.");
    const before = rowsOf<Record<string, unknown>>(await tx.execute(sql`
      select d.title, d.category, p.code as property, d.tax_year, d.highly_confidential from nop.document d left join nop.property p on p.id = d.property_id where d.id = ${id} and d.deleted_at is null`))[0];
    if (!before) throw new Error("That document is not on the list.");
    let propertyId: number | null = null;
    if (input.propertyCode) {
      const p = rowsOf<{ id: number }>(await tx.execute(sql`select id from nop.property where code = ${input.propertyCode}`))[0];
      if (!p) throw new Error("Unknown property.");
      propertyId = Number(p.id);
    }
    await tx.execute(sql`update nop.document set title = ${title}, category = ${input.category}, property_id = ${propertyId}, tax_year = ${input.taxYear},
      highly_confidential = ${input.highlyConfidential} where id = ${id}`);
    await nopAudit(tx, actor, "refile", "document", id, before, { title, category: input.category, property: input.propertyCode, tax_year: input.taxYear, highly_confidential: input.highlyConfidential });
  });
}

/** Words that point a file at a property, for automatic filing: street number and name, appraisal account, insurer. */
export async function filingHints(): Promise<{ code: string; address: string; words: string[] }[]> {
  if (!db) return [];
  const props = rowsOf<{ id: number; code: string; address: string; status: string; county: string | null; details: Record<string, unknown> | null }>(await db.execute(sql`select id, code, address, status, county, details from nop.property where status <> 'prospect' order by id`));
  const owned = props.filter((p) => p.status === "owned");
  // A county or town points at a property only when one owned property is there.
  const place = (p: { address: string; county: string | null }) => [p.county?.toLowerCase() ?? "", (p.address.split(",")[1] ?? "").trim().toLowerCase()].filter(Boolean);
  const unique = (w: string) => owned.filter((o) => place(o).includes(w)).length === 1;
  const insurers = rowsOf<{ property_id: number; insurer: string | null; policy_number: string | null }>(await db.execute(sql`select property_id, insurer, policy_number from nop.insurance_policy`));
  return props.map((p) => {
    const words = new Set<string>();
    const m = /^(\d+)\s+(?:[NSEW]\.?\s+)?([A-Za-z]+)/.exec(p.address);
    if (m) { words.add(m[1]); words.add(m[2].toLowerCase()); words.add(`${m[1]} ${m[2].toLowerCase()}`); }
    for (const part of String(p.code).toLowerCase().split("-")) if (part.length > 3 && !/^\d+$/.test(part)) words.add(part);
    const acct = p.details?.cad_account; if (acct) words.add(String(acct).toLowerCase());
    if (p.status === "owned") for (const w of place(p)) if (unique(w)) words.add(w);
    for (const i of insurers.filter((x) => Number(x.property_id) === Number(p.id))) {
      const via = /through\s+(\w+)/i.exec(i.insurer ?? "")?.[1] ?? (i.insurer ?? "").split(/[\s(,]/)[0];
      if (via && via.length > 3) words.add(via.toLowerCase());
      if (/amtrust/i.test(i.insurer ?? "")) words.add("amtrust");
      if (i.policy_number) words.add(i.policy_number.toLowerCase().replace(/\s+\d+$/, ""));
    }
    return { code: p.code, address: p.address, words: [...words] };
  });
}

/** Save a file made on the server (a filled lease, a letter) into private storage. */
export async function saveFile(data: Buffer, meta: { title: string; originalName: string; category: string; mime: string; propertyCode?: string | null; notes?: string | null; leaseId?: number | null; loanId?: number | null; taxYear?: number | null }, actor: string): Promise<number> {
  if (!db) throw new Error("The database is not configured.");
  const sha = createHash("sha256").update(data).digest("hex");
  const id = await startUpload({ title: meta.title, originalName: meta.originalName, category: meta.category, bytes: data.length, mime: meta.mime, sha256: sha, propertyCode: meta.propertyCode ?? null, notes: meta.notes ?? null, taxYear: meta.taxYear ?? null }, actor);
  for (let i = 0, n = 0; i < data.length; i += CHUNK_BYTES, n++) await putChunk(id, n, data.subarray(i, i + CHUNK_BYTES));
  await finishUpload(id, actor);
  if (meta.leaseId || meta.loanId) await db.execute(sql`update nop.document set lease_id = ${meta.leaseId ?? null}, loan_id = ${meta.loanId ?? null} where id = ${id}`);
  return id;
}
