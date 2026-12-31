/**
 * Who may see New Orleans Properties, LLC (NOP).
 *
 * NOP is the owners' family company, not part of the law firm. Only the
 * people listed in the NOP_OWNER_EMAILS environment variable (comma-separated)
 * may open any NOP page, action, API route or file. The list is set in
 * Vercel's settings, not in User Management, so no admin can grant it to
 * themselves; being a law-firm owner or editor gives no access at all.
 *
 * When the variable is not set, only max@texaslawsmith.com has access.
 *
 * This file has no server-only imports: the Edge middleware uses it too.
 */
const DEFAULT_OWNERS = ["max@texaslawsmith.com"];

export function nopOwnerEmails(): string[] {
  const raw = process.env.NOP_OWNER_EMAILS;
  const list = (raw && raw.trim() ? raw : DEFAULT_OWNERS.join(","))
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
  return [...new Set(list)];
}

export function isNopOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return nopOwnerEmails().includes(email.trim().toLowerCase());
}

/** Paths that belong to NOP: every page under /admin/nop and every API route under /api/nop. */
export function isNopPath(pathname: string): boolean {
  return pathname === "/admin/nop" || pathname.startsWith("/admin/nop/") || pathname === "/api/nop" || pathname.startsWith("/api/nop/");
}
