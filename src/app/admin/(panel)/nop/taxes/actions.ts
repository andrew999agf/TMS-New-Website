"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { PackageError, buildPackage, createLink, markSent, revokeLink } from "@/lib/nop/package";

type Done = { ok: true; message: string } | { ok: false; error: string };
const fail = (e: unknown): Done => ({ ok: false, error: e instanceof PackageError ? e.message : `Something went wrong: ${(e as Error).message}` });

export async function buildPackageAction(year: number, documentIds: number[]): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    await buildPackage(year, documentIds.filter((n) => Number.isInteger(n)), actor.email);
    revalidatePath("/admin/nop/taxes");
    return { ok: true, message: "Package built and saved. It will not change." };
  } catch (e) { return fail(e); }
}
export async function markSentAction(packageId: number, sentOn: string, sentTo: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await markSent(packageId, sentOn, sentTo, actor.email); revalidatePath("/admin/nop/taxes"); return { ok: true, message: "Recorded as sent." }; } catch (e) { return fail(e); }
}
export async function createLinkAction(packageId: number, days: number): Promise<{ ok: true; url: string; expiresAt: string } | { ok: false; error: string }> {
  const actor = await requireNopOwner();
  try {
    const { token, expiresAt } = await createLink(packageId, days, actor.email);
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
    revalidatePath("/admin/nop/taxes");
    return { ok: true, url: `${proto}://${host}/nop-package/${token}`, expiresAt };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}
export async function revokeLinkAction(linkId: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await revokeLink(linkId, actor.email); revalidatePath("/admin/nop/taxes"); return { ok: true, message: "Link ended. It no longer opens." }; } catch (e) { return fail(e); }
}
