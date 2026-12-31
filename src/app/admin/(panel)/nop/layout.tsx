import type { Metadata } from "next";
import { Marcellus } from "next/font/google";
import { requireNopOwner } from "@/lib/nop/guard";
import { NopTabs } from "@/components/nop/NopTabs";
import "./nop.css";

const marcellus = Marcellus({ weight: "400", subsets: ["latin"], variable: "--nop-title-font", display: "swap" });

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New Orleans Properties, LLC", robots: { index: false, follow: false } };

/** Owners only: everyone else gets "page not found" here, whatever their law-firm role. */
export default async function NopLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireNopOwner();
  return (
    <div className={`nop ${marcellus.variable}`}>
      <header className="nop-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/nop-brand/nop-logo-horizontal.png" alt="New Orleans Properties, LLC" width={1400} height={378} />
        <div className="nop-who">Signed in as {actor.name}<br />Private to the company&apos;s owners</div>
      </header>
      <NopTabs />
      <div className="nop-body">{children}</div>
    </div>
  );
}
