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
  "Bank statements", "Receipts", "Bills", "Surveys and plans", "Templates", "Photos",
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
