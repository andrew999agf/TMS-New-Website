"use server";

import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { ProspectError, linkFile, saveCalculator, saveProspect, turnIntoProperty, type CalcInput, type ProspectInput, type TurnInput } from "@/lib/nop/prospects";

type Done = { ok: true; message: string; id?: number; code?: string } | { ok: false; error: string };
const fail = (e: unknown): Done => ({ ok: false, error: e instanceof ProspectError ? e.message : `Something went wrong: ${(e as Error).message}` });
const refresh = (id?: number) => { revalidatePath("/admin/nop/prospects"); if (id) revalidatePath(`/admin/nop/prospects/${id}`); };

export async function saveProspectAction(input: ProspectInput): Promise<Done> {
  const actor = await requireNopOwner();
  try { const id = await saveProspect(input, actor.email); refresh(id); return { ok: true, message: input.id ? "Saved." : "Added.", id }; } catch (e) { return fail(e); }
}
export async function saveCalculatorAction(id: number, input: CalcInput): Promise<Done> {
  const actor = await requireNopOwner();
  try { await saveCalculator(id, input, actor.email); refresh(id); return { ok: true, message: "Calculator numbers saved." }; } catch (e) { return fail(e); }
}
export async function linkFileAction(documentId: number, prospectId: number | null): Promise<Done> {
  const actor = await requireNopOwner();
  try { await linkFile(documentId, prospectId, actor.email); refresh(prospectId ?? undefined); revalidatePath("/admin/nop/documents"); return { ok: true, message: "Filed." }; } catch (e) { return fail(e); }
}
export async function turnIntoPropertyAction(input: TurnInput): Promise<Done> {
  const actor = await requireNopOwner();
  try {
    const r = await turnIntoProperty(input, actor.email);
    refresh(input.id); revalidatePath("/admin/nop/properties"); revalidatePath("/admin/nop");
    return { ok: true, message: `Added to Properties as ${r.code}, with cost account ${r.account}.`, code: r.code };
  } catch (e) { return fail(e); }
}
