"use server";

import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { LeaseError, activateLease, addMarketSupport, approveLateFee, dismissLateFee, endLease, recordTrueUp, waiveCharge } from "@/lib/nop/leases";
import { TemplateError, type TemplateKey } from "@/lib/nop/templates";
import { previewDocx, saveVersion } from "@/lib/nop/lease-docs";
import { docxToPdf } from "@/lib/engagement/docx2pdf";

type Done = { ok: true; message: string; leaseCode?: string | null } | { ok: false; error: string };
const fail = (e: unknown): Done => ({ ok: false, error: e instanceof LeaseError || e instanceof TemplateError ? e.message : `Something went wrong: ${(e as Error).message}` });
const pdfOf = (docx: Buffer) => docxToPdf(docx, { tabStops: true, sectionMargins: true });

export async function previewTemplate(key: TemplateKey, values: Record<string, string>, propertyCode: string): Promise<{ ok: true; pdf: string } | { ok: false; error: string }> {
  await requireNopOwner();
  try { const docx = await previewDocx(key, values, propertyCode); return { ok: true, pdf: (await pdfOf(docx)).toString("base64") }; }
  catch (e) { return fail(e) as { ok: false; error: string }; }
}

export async function saveTemplate(input: { key: TemplateKey; values: Record<string, string>; propertyCode: string; leaseCode: string | null; loanCode: string | null; related: boolean }): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    const r = await saveVersion({ ...input, pdf: pdfOf }, actor.email);
    revalidatePath("/admin/nop/leases"); revalidatePath("/admin/nop/documents");
    return { ok: true, message: "Saved as an unsigned version, in Word and PDF.", leaseCode: r.leaseCode };
  } catch (e) { return fail(e); }
}

async function run(fn: (actor: string) => Promise<void>, message: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await fn(actor.email); revalidatePath("/admin/nop/leases"); revalidatePath("/admin/nop"); return { ok: true, message }; }
  catch (e) { return fail(e); }
}
export async function activate(code: string, documentId: number, confirmed: boolean) { return run((a) => activateLease(code, documentId, confirmed, a), "The lease is active. Monthly charges start from its start date."); }
export async function addSupport(code: string, note: string, documentId: number | null) { return run((a) => addMarketSupport(code, note, documentId, a), "Added."); }
export async function approveLate(code: string, chargeId: number) { return run((a) => approveLateFee(code, chargeId, a), "Late fee added."); }
export async function dismissLate(code: string, chargeId: number) { return run((a) => dismissLateFee(code, chargeId, a), "Dismissed."); }
export async function waive(chargeId: number, reason: string) { return run((a) => waiveCharge(chargeId, reason, a), "Waived."); }
export async function trueUpCharge(code: string, year: number, due: string) { return run((a) => recordTrueUp(code, year, due, a), "True-up recorded."); }
export async function endThisLease(code: string, endsOn: string) { return run((a) => endLease(code, endsOn, a), "The lease is marked ended."); }
