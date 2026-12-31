import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { inventory } from "@/lib/nop/properties";
import { logoDataUrl } from "@/lib/nop/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (c: number | null) => (c == null ? "" : (c < 0 ? "(" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (c < 0 ? ")" : ""));
const date = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");

/** Printable inventory list (for an insurance claim), by place and room. ?location= limits it to one place. */
export async function GET(req: Request) {
  const actor = await nopOwnerOrNull();
  if (!actor) return notFoundResponse();
  if (!(await nopTablesReady())) return Response.json({ error: "NOP is not set up yet." }, { status: 409 });
  const url = new URL(req.url);
  const only = url.searchParams.get("location");
  const items = (await inventory()).filter((i) => !i.disposedOn && (!only || i.location === only));
  const places = [...new Set(items.map((i) => i.location))];
  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
  const logo = await logoDataUrl().catch(() => null);
  const body = places.map((p) => {
    const rows = items.filter((i) => i.location === p);
    const total = rows.reduce((t, i) => t + (i.cost ?? 0), 0);
    return `<h2>${esc(p)}</h2><table><thead><tr><th>Room</th><th>Item</th><th>Kind</th><th>Owned by</th><th>Bought</th><th>Serial</th><th>Condition</th><th class="n">Cost</th></tr></thead><tbody>${
      rows.map((i) => `<tr><td>${esc(i.room)}</td><td>${esc(i.name)}</td><td>${esc(i.category)}</td><td>${esc(i.owner)}</td><td>${date(i.acquiredOn)}</td><td>${esc(i.serial)}</td><td>${esc(i.condition)}</td><td class="n">${money(i.cost)}</td></tr>`).join("")
    }</tbody><tfoot><tr><td colspan="7">Total, ${rows.length} item${rows.length === 1 ? "" : "s"}</td><td class="n">${money(total)}</td></tr></tfoot></table>`;
  }).join("") || "<p>No items on the list.</p>";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inventory${only ? `, ${esc(only)}` : ""}</title><style>
    body{font:11pt Georgia,serif;color:#1e2422;margin:0.6in}h1{font-size:15pt;color:#034333;margin:0.4em 0 0}h2{font-size:12pt;color:#034333;border-bottom:1px solid #b18731;padding-bottom:3px;margin-top:1.4em}
    table{width:100%;border-collapse:collapse;font:9.5pt Arial,sans-serif}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #ddd5c2;vertical-align:top}th{color:#034333}.n{text-align:right;white-space:nowrap}
    tfoot td{font-weight:bold;border-top:1px solid #1e2422}.meta{color:#4d5a55;font:9pt Arial,sans-serif}img{height:42px}@page{margin:0.5in}
  </style></head><body>${logo ? `<img src="${logo}" alt="New Orleans Properties, LLC">` : ""}<h1>Inventory${only ? `: ${esc(only)}` : ""}</h1><p class="meta">Items on hand as of ${today}. Prepared from the company's records.</p>${body}<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
}
