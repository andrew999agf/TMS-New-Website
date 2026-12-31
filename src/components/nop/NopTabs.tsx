"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The eleven NOP tabs, in the brief's order. Each has its own address so links in emails open the right page. */
export const NOP_TABS = [
  { label: "Overview", href: "/admin/nop" },
  { label: "Properties", href: "/admin/nop/properties" },
  { label: "Leases", href: "/admin/nop/leases" },
  { label: "Loans", href: "/admin/nop/loans" },
  { label: "Bookkeeping", href: "/admin/nop/bookkeeping" },
  { label: "Reports", href: "/admin/nop/reports" },
  { label: "Taxes", href: "/admin/nop/taxes" },
  { label: "Insurance", href: "/admin/nop/insurance" },
  { label: "Documents", href: "/admin/nop/documents" },
  { label: "Prospects", href: "/admin/nop/prospects" },
  { label: "Settings", href: "/admin/nop/settings" },
];

export function NopTabs() {
  const pathname = usePathname();
  return (
    <nav className="nop-tabs" aria-label="New Orleans Properties sections">
      {NOP_TABS.map((t) => {
        const active = t.href === "/admin/nop" ? pathname === "/admin/nop" : pathname === t.href || pathname.startsWith(`${t.href}/`);
        return <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}>{t.label}</Link>;
      })}
    </nav>
  );
}
