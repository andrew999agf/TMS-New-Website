import { db } from "@/db";
import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { computeReports, type CompareMode } from "@/lib/nop/reports";
import { buildXlsx } from "@/lib/nop/xlsx";
import { ALL_KEYS, STATEMENT_KEYS, statementSheets, statementsCsv, statementsDocument, titleOf, type AnyKey } from "@/lib/nop/statement-render";
import { htmlToPdf, logoDataUrl } from "@/lib/nop/pdf";
import { nopTablesReady } from "@/lib/nop/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The financial statements as CSV, PDF or a printable page.
 *   ?from=2026-01-01&to=2026-12-31&s=all|everything|<key>&format=csv|xlsx|pdf|print&compare=none|prior|year
 *   (&account=&property=&vendor= filter the general ledger)
 * Owners only; everyone else gets "not found".
 */
export async function GET(req: Request) {
  const actor = await nopOwnerOrNull();
  if (!actor || !db) return notFoundResponse();
  if (!(await nopTablesReady())) return Response.json({ error: "NOP is not set up yet." }, { status: 409 });
  const url = new URL(req.url);
  const year = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(0, 4));
  const from = YMD.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from")! : `${year}-01-01`;
  const to = YMD.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to")! : `${year}-12-31`;
  if (from > to) return Response.json({ error: "The start date is after the end date." }, { status: 400 });
  const which = url.searchParams.get("s") ?? "all";
  const keys: AnyKey[] = which === "all" ? [...STATEMENT_KEYS] : which === "everything" ? [...ALL_KEYS] : (ALL_KEYS as string[]).includes(which) ? [which as AnyKey] : [];
  if (!keys.length) return Response.json({ error: "Unknown statement." }, { status: 400 });
  const cm = url.searchParams.get("compare");
  const compare: CompareMode = cm === "prior" || cm === "year" ? cm : "none";
  const filter = { account: url.searchParams.get("account") || undefined, property: url.searchParams.get("property") || undefined, vendor: url.searchParams.get("vendor") || undefined };
  const s = await computeReports(db, from, to, { compare, filter, only: keys });
  const shown = keys.filter((k) => k !== "notes" || s.notes.trim() || keys.length === 1);
  const base = `NOP-${which === "all" ? "Financial-Statements" : which === "everything" ? "Reports" : titleOf(which as AnyKey).replace(/[^A-Za-z0-9]+/g, "-").replace(/-$/, "")}-${from}-to-${to}`;
  const format = url.searchParams.get("format") ?? "pdf";
  const headers = (type: string, name: string, inline = false) => ({
    "Content-Type": type, "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex",
  });
  if (format === "csv") return new Response(statementsCsv(s, shown), { headers: headers("text/csv; charset=utf-8", `${base}.csv`) });
  if (format === "xlsx") return new Response(new Uint8Array(await buildXlsx(statementSheets(s, shown))), { headers: headers("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${base}.xlsx`) });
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
