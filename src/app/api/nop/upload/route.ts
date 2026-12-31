import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { CHUNK_BYTES, DOCUMENT_CATEGORIES, MAX_FILE_BYTES, findDuplicate, finishUpload, putChunk, startUpload } from "@/lib/nop/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Private document upload, in three steps:
 *   ?step=start   JSON describing the file  → { id } (or a duplicate warning)
 *   ?step=chunk&id=&no=   the raw bytes of one piece (≤ 3 MB)
 *   ?step=finish&id=      checks size and fingerprint, then marks it ready
 * Only a NOP owner gets past the first line; everyone else sees "not found".
 */
export async function POST(req: Request) {
  const actor = await nopOwnerOrNull();
  if (!actor) return notFoundResponse();
  const url = new URL(req.url);
  const step = url.searchParams.get("step");
  const bad = (error: string, status = 400) => Response.json({ error }, { status });
  try {
    if (step === "start") {
      const b = (await req.json()) as Record<string, unknown>;
      const title = String(b.title ?? "").trim().slice(0, 300);
      const category = String(b.category ?? "");
      const bytes = Number(b.bytes);
      const sha256 = String(b.sha256 ?? "");
      if (!title) return bad("Give the document a title.");
      if (!(DOCUMENT_CATEGORIES as readonly string[]).includes(category)) return bad("Choose a category.");
      if (!Number.isInteger(bytes) || bytes <= 0 || bytes > MAX_FILE_BYTES) return bad("That file is empty or larger than 200 MB.");
      if (!/^[0-9a-f]{64}$/.test(sha256)) return bad("The file's fingerprint is missing.");
      const dupe = await findDuplicate(sha256);
      if (dupe && b.allowDuplicate !== true) return Response.json({ duplicate: dupe });
      const taxYear = b.taxYear == null || b.taxYear === "" ? null : Number(b.taxYear);
      const id = await startUpload({
        title, originalName: String(b.originalName ?? title).slice(0, 300), category, bytes, sha256, mime: String(b.mime ?? "").slice(0, 120),
        taxYear: Number.isInteger(taxYear) ? taxYear : null, propertyCode: b.propertyCode ? String(b.propertyCode) : null,
        highlyConfidential: b.highlyConfidential === true, notes: b.notes ? String(b.notes).slice(0, 2000) : null,
      }, actor.email);
      return Response.json({ id, chunkBytes: CHUNK_BYTES });
    }
    const id = Number(url.searchParams.get("id"));
    if (!Number.isInteger(id)) return bad("Missing upload id.");
    if (step === "chunk") {
      const no = Number(url.searchParams.get("no"));
      if (!Number.isInteger(no) || no < 0) return bad("Missing piece number.");
      await putChunk(id, no, Buffer.from(await req.arrayBuffer()));
      return Response.json({ ok: true });
    }
    if (step === "finish") {
      await finishUpload(id, actor.email);
      return Response.json({ ok: true, id });
    }
    return bad("Unknown step.");
  } catch (e) {
    return bad((e as Error).message || "The upload failed.", 500);
  }
}
