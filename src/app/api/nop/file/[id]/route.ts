import { sql } from "drizzle-orm";
import { db } from "@/db";
import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { verifyFileLink } from "@/lib/nop/crypto";
import { readChunks } from "@/lib/nop/files";
import { rowsOf } from "@/lib/nop/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Opens one private NOP document. Needs both: a NOP owner signed in, and an
 * unexpired link signed for that same owner. Anything else is "not found".
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await nopOwnerOrNull();
  if (!actor || !db) return notFoundResponse();
  const id = Number((await params).id);
  const url = new URL(req.url);
  if (!Number.isInteger(id) || !verifyFileLink(id, actor.id, Number(url.searchParams.get("exp")), url.searchParams.get("sig") ?? "")) return notFoundResponse();
  const doc = rowsOf<{ title: string; original_name: string | null; mime: string; bytes: string }>(await db.execute(sql`
    select title, original_name, mime, bytes::text from nop.document where id = ${id} and upload_state = 'ready'`))[0];
  if (!doc) return notFoundResponse();
  const name = (doc.original_name || doc.title).replace(/[^\w.\- ()]/g, "_");
  const download = url.searchParams.get("download") === "1";
  const iter = readChunks(id);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await iter.next();
      if (done) controller.close(); else controller.enqueue(new Uint8Array(value));
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": doc.mime || "application/octet-stream",
      "Content-Length": doc.bytes,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
