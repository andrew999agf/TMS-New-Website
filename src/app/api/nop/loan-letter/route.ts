import { nopOwnerOrNull, notFoundResponse } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { yearSummary } from "@/lib/nop/loans";
import { logoDataUrl } from "@/lib/nop/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (c: number) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** A year-end letter to a borrower (loans NOP made), or a yearly interest summary for the accountant (loans NOP pays). */
export async function GET(req: Request) {
  if (!(await nopOwnerOrNull())) return notFoundResponse();
  if (!(await nopTablesReady())) return notFoundResponse();
  const u = new URL(req.url);
  const year = Number(u.searchParams.get("year"));
  if (!Number.isInteger(year)) return notFoundResponse();
  let s;
  try { s = await yearSummary(u.searchParams.get("loan") ?? "", year); } catch { return notFoundResponse(); }
  const L = s.loan;
  const paying = L.direction === "nop_paying";
  const logo = await logoDataUrl().catch(() => null);
  const today = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric" });
  const rows = s.payments.map((p) => `<tr><td>${date(p.date)}</td><td class="n">${money(p.total)}</td><td class="n">${money(p.interest)}</td><td class="n">${money(p.principal)}</td></tr>`).join("");
  const intro = paying
    ? `<h1>Loan interest paid in ${year}</h1><p>Loan from ${esc(L.holder ?? L.party)}${L.address ? `, secured by ${esc(L.address)}` : ""}. Note of ${date(L.noteDate)}, ${(L.rate * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}% a year.</p>${L.confirmed ? "" : `<p><strong>The loan terms are not yet confirmed by the lender; the interest split is an estimate.</strong></p>`}`
    : `<p>${today}</p><p>${esc(L.holder ? L.party : L.party)}</p><h1>Your loan payments in ${year}</h1><p>Here is a summary of the payments New Orleans Properties, LLC received on your note of ${date(L.noteDate)} during ${year}.</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${paying ? "Interest summary" : "Year-end letter"} ${year}</title><style>
    body{font:11pt Georgia,serif;color:#1e2422;margin:0.8in}h1{font-size:15pt;color:#034333;margin:0.6em 0 0.2em}table{border-collapse:collapse;width:100%;margin-top:1em;font:10.5pt Arial,sans-serif}
    th,td{padding:6px 8px;border-bottom:1px solid #ddd5c2;text-align:left}.n{text-align:right}tfoot td{font-weight:bold;border-top:1px solid #1e2422}img{height:48px}p{line-height:1.45}@page{margin:0.6in}
  </style></head><body>${logo ? `<img src="${logo}" alt="New Orleans Properties, LLC">` : ""}${intro}
  <table><thead><tr><th>Date</th><th class="n">Paid</th><th class="n">Interest</th><th class="n">Principal</th></tr></thead><tbody>${rows || `<tr><td colspan="4">No payments in ${year}.</td></tr>`}</tbody>
  <tfoot><tr><td>Total</td><td class="n">${money(s.interest + s.principal)}</td><td class="n">${money(s.interest)}</td><td class="n">${money(s.principal)}</td></tr></tfoot></table>
  <p>Balance on December 31, ${year}: <strong>${money(s.balanceAtYearEnd)}</strong>.</p>
  ${paying ? "" : "<p>Please keep this for your records. If anything here does not match your records, let us know.</p><p>New Orleans Properties, LLC</p>"}
  <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });
}
