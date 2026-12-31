"use server";

import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { InsuranceError, savePolicy, type PolicyInput } from "@/lib/nop/insurance";

export async function savePolicyAction(i: PolicyInput): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const actor = await requireNopOwner();
  try { await savePolicy(i, actor.email); revalidatePath("/admin/nop/insurance"); revalidatePath("/admin/nop/properties"); revalidatePath("/admin/nop"); return { ok: true, message: "Policy saved." }; }
  catch (e) { return { ok: false, error: e instanceof InsuranceError ? e.message : `Something went wrong: ${(e as Error).message}` }; }
}
