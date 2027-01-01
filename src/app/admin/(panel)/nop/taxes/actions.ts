"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { PackageError, buildPackage, createLink, markSent, revokeLink } from "@/lib/nop/package";
import { TaskError, completeTask, reopenTask, setExtension, skipTask, snoozeTask } from "@/lib/nop/tasks";
import { PropertyTaxError, saveTaxYear, type TaxYearInput } from "@/lib/nop/property-tax";
import { RuleError, approveSet, approveUpdate, parseUpdate, type Parsed } from "@/lib/nop/rules";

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

/* ---------- phase 5: tasks, property tax, rules ---------- */


const fail5 = (e: unknown): Done => ({ ok: false, error: e instanceof TaskError || e instanceof PropertyTaxError || e instanceof RuleError ? e.message : `Something went wrong: ${(e as Error).message}` });
const refresh = (id?: number) => { revalidatePath("/admin/nop/taxes"); revalidatePath("/admin/nop"); if (id) revalidatePath(`/admin/nop/tasks/${id}`); };

export async function taskDoneAction(id: number, proofDocumentId: number | null, notes: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await completeTask(id, actor.email, proofDocumentId, notes); refresh(id); return { ok: true, message: "Marked done. Its reminders have stopped." }; } catch (e) { return fail5(e); }
}
export async function taskSnoozeAction(id: number, until: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await snoozeTask(id, until, actor.email); refresh(id); return { ok: true, message: "Snoozed. Reminders start again on that date." }; } catch (e) { return fail5(e); }
}
export async function taskSkipAction(id: number, reason: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await skipTask(id, reason, actor.email); refresh(id); return { ok: true, message: "Skipped this time. No more reminders for it." }; } catch (e) { return fail5(e); }
}
export async function taskReopenAction(id: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await reopenTask(id, actor.email); refresh(id); return { ok: true, message: "Opened again." }; } catch (e) { return fail5(e); }
}
export async function extensionAction(year: number, which: "extension_filed" | "owner_extension_filed", value: boolean): Promise<Done> {
  const actor = await requireNopOwner();
  try { await setExtension(year, which, value, actor.email); refresh(); return { ok: true, message: "Saved." }; } catch (e) { return fail5(e); }
}
export async function saveTaxYearAction(input: TaxYearInput): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveTaxYear(input, actor.email); refresh(); revalidatePath(`/admin/nop/properties/${input.code}`); return { ok: true, message: "Saved." }; } catch (e) { return fail5(e); }
}
export async function approveRuleSetAction(id: number): Promise<Done> {
  const actor = await requireNopOwner();
  try { await approveSet(id, actor.email); refresh(); return { ok: true, message: "Approved." }; } catch (e) { return fail5(e); }
}
export async function previewUpdateAction(text: string): Promise<{ ok: true; parsed: Parsed } | { ok: false; error: string }> {
  await requireNopOwner();
  try { return { ok: true, parsed: await parseUpdate(text) }; } catch (e) { return fail5(e) as { ok: false; error: string }; }
}
export async function approveUpdateAction(text: string): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    const r = await approveUpdate(text, actor.email);
    refresh();
    return { ok: true, message: `Approved as version ${r.version}: ${r.changed} rule${r.changed === 1 ? "" : "s"} changed or added${r.reminders ? `, ${r.reminders} reminder${r.reminders === 1 ? "" : "s"} updated for future dates` : ""}.` };
  } catch (e) { return fail5(e); }
}
