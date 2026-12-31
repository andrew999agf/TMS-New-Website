import { openLink } from "@/lib/nop/package";
import { readChunks } from "@/lib/nop/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Streams the one package the accountant's link was made for. Anything else is "not found". */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await openLink(token, { download: true });
  if (!p) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  const iter = readChunks(p.documentId);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await iter.next();
      if (done) controller.close(); else controller.enqueue(new Uint8Array(value));
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(p.bytes),
      "Content-Disposition": `attachment; filename="NOP-Accountant-Package-${p.year}.zip"`,
      "Cache-Control": "no-store, private",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
}
