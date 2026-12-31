import { db } from "@/db";
import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { computeStatements } from "@/lib/nop/statements";
import { STATEMENT_KEYS, statementsCsv, statementsDocument, type StatementKey } from "@/lib/nop/statement-render";
import { htmlToPdf, logoDataUrl } from "@/lib/nop/pdf";
import { nopTablesReady } from "@/lib/nop/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The financial statements as CSV, PDF or a printable page.
 *   ?from=2026-01-01&to=2026-12-31&s=all|pl|property|month|balance|cash|trial|notes&format=csv|pdf|print
 * Owners only; everyone else gets "not found".
 */
export async function GET(req: Request) {
  const actor = await nopOwnerOrNull();
  if (!actor || !db) return notFoundResponse();
  if (!(await nopTablesReady())) return Response.json({ error: "NOP is not set up yet." }, { status: 409 });
  const url = new URL(req.url);
  const year = new Date().getFullYear();
  const from = YMD.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from")! : `${year}-01-01`;
  const to = YMD.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to")! : `${year}-12-31`;
  if (from > to) return Response.json({ error: "The start date is after the end date." }, { status: 400 });
  const which = url.searchParams.get("s") ?? "all";
  const keys: StatementKey[] = which === "all" ? [...STATEMENT_KEYS] : (STATEMENT_KEYS as readonly string[]).includes(which) ? [which as StatementKey] : [];
  if (!keys.length) return Response.json({ error: "Unknown statement." }, { status: 400 });
  const s = await computeStatements(db, from, to);
  const shown = keys.filter((k) => k !== "notes" || s.notes.trim() || keys.length === 1);
  const base = `NOP-${which === "all" ? "Financial-Statements" : which}-${from}-to-${to}`;
  const format = url.searchParams.get("format") ?? "pdf";
  const headers = (type: string, name: string, inline = false) => ({
    "Content-Type": type, "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex",
  });
  if (format === "csv") return new Response(statementsCsv(s, shown), { headers: headers("text/csv; charset=utf-8", `${base}.csv`) });
  if (format === "print") {
    return new Response(statementsDocument(s, shown, "/nop-brand/nop-logo-horizontal.png", { autoPrint: true }), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
  }
  if (format === "pdf") {
    try {
      const pdf = await htmlToPdf(statementsDocument(s, shown, await logoDataUrl()));
      return new Response(new Uint8Array(pdf), { headers: headers("application/pdf", `${base}.pdf`, url.searchParams.get("inline") === "1") });
    } catch (e) {
      console.error("[nop] statements PDF failed:", (e as Error).message);
      return Response.json({ error: "The PDF could not be made right now. Use Print and choose Save as PDF instead." }, { status: 500 });
    }
  }
  return Response.json({ error: "Unknown format." }, { status: 400 });
}
