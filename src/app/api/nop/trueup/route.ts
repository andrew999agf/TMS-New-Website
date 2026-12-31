import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { leaseDetail, trueUp } from "@/lib/nop/leases";
import { logoDataUrl } from "@/lib/nop/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (c: number) => (c < 0 ? "(" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (c < 0 ? ")" : "");

/** The yearly taxes-and-insurance statement for a triple net lease, ready to print. */
export async function GET(req: Request) {
  if (!(await nopOwnerOrNull())) return notFoundResponse();
  if (!(await nopTablesReady())) return notFoundResponse();
  const u = new URL(req.url);
  const code = u.searchParams.get("lease") ?? "";
  const year = Number(u.searchParams.get("year"));
  const d = await leaseDetail(code);
  const t = d && Number.isInteger(year) ? await trueUp(code, year) : null;
  if (!d || !t) return notFoundResponse();
  const logo = await logoDataUrl().catch(() => null);
  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${year} taxes and insurance statement</title><style>
    body{font:11pt Georgia,serif;color:#1e2422;margin:0.8in}h1{font-size:15pt;color:#034333;margin:0.6em 0 0.2em}table{border-collapse:collapse;width:100%;margin-top:1em;font:10.5pt Arial,sans-serif}
    td{padding:6px 8px;border-bottom:1px solid #ddd5c2}td.n{text-align:right}tr.t td{font-weight:bold;border-top:1px solid #1e2422}img{height:48px}p{line-height:1.45}@page{margin:0.6in}
  </style></head><body>${logo ? `<img src="${logo}" alt="New Orleans Properties, LLC">` : ""}
  <p>${today}</p><p>${esc(d.lease.party)}<br>${esc(d.lease.address)}</p>
  <h1>Taxes and insurance for ${year}</h1>
  <p>Under the lease, you pay a monthly estimate toward the property taxes and the landlord's insurance, and the estimate is compared with the actual bills each year. Here is ${year}.</p>
  <table><tbody>
    <tr><td>Property taxes paid</td><td class="n">${money(t.taxes)}</td></tr>
    <tr><td>Landlord's insurance paid</td><td class="n">${money(t.insurance)}</td></tr>
    <tr><td>Your share (${t.share}%)</td><td class="n">${money(t.actualShare)}</td></tr>
    <tr><td>Estimate you were billed in ${year}</td><td class="n">${money(t.estimateBilled)}</td></tr>
    <tr class="t"><td>${t.difference >= 0 ? "Amount you owe" : "Credit due to you"}</td><td class="n">${money(Math.abs(t.difference))}</td></tr>
  </tbody></table>
  <p>${t.difference > 0 ? "Please pay this within 30 days. Copies of the bills are available on request." : t.difference < 0 ? "This will be credited against your next rent, or refunded if you prefer." : "Your estimate matched the actual bills."}</p>
  <p>New Orleans Properties, LLC</p><script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
}
