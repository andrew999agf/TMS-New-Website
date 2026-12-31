import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openLink } from "@/lib/nop/package";
import { logoDataUrl } from "@/lib/nop/pdf";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Accountant package — New Orleans Properties, LLC" }, robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * The accountant's read-only page for one package. No login: the link itself
 * is the key, it expires, and it opens only the package it was made for.
 * Unknown, ended or expired links get "not found".
 */
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await openLink(token);
  if (!p) notFound();
  const logo = await logoDataUrl().catch(() => "");
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "2rem 1.25rem 3rem", fontFamily: "Georgia, 'Times New Roman', serif", color: "#1d2421" }} data-testid="nop-share-page">
      <header style={{ borderBottom: "2px solid #034333", paddingBottom: "0.75rem", marginBottom: "1.25rem" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a small inline logo */}
        {logo ? <img src={logo} alt="New Orleans Properties, LLC" style={{ height: 54 }} /> : <strong>New Orleans Properties, LLC</strong>}
      </header>
      <h1 style={{ fontSize: "1.5rem", color: "#034333", margin: "0 0 0.4rem" }}>Accountant package, tax year {p.year}{p.draft && <span style={{ marginLeft: "0.6rem", fontSize: "0.8rem", border: "2px solid #a32d2d", color: "#a32d2d", padding: "1px 6px", verticalAlign: "middle" }}>DRAFT</span>}</h1>
      <p style={{ margin: "0 0 1rem", color: "#4b5550" }}>Prepared from the company&apos;s books on {when(p.builtAt)}. This copy does not change. The link works until {when(p.expiresAt)}.</p>
      <a href={`/nop-package/${token}/download`} data-testid="nop-share-download" style={{ display: "inline-block", background: "#034333", color: "#fff", padding: "0.7rem 1.2rem", borderRadius: 4, textDecoration: "none", fontWeight: 600 }}>Download the package ({size(p.bytes)}, zip)</a>
      <h2 style={{ fontSize: "1.05rem", color: "#034333", margin: "1.75rem 0 0.5rem" }}>What is in it</h2>
      <ul style={{ paddingLeft: "1.2rem", lineHeight: 1.6, fontSize: "0.95rem" }}>
        {p.contents.map((c) => <li key={c.name}>{c.name} <span style={{ color: "#6b7671", fontSize: "0.85rem" }}>{size(c.bytes)}</span></li>)}
      </ul>
      <p style={{ marginTop: "1.5rem", color: "#6b7671", fontSize: "0.85rem" }}>Start with the cover page: it has the year&apos;s totals and the open questions. This page is private to the company and its accountant; please do not forward the link.</p>
    </main>
  );
}
