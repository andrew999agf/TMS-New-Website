"use server";

import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { LoanError, addLoan, changeHolder, confirmTerms, interestDue, recordPayment, validateNewLoan, type NewLoan, type ScheduleRow } from "@/lib/nop/loans";

type Done = { ok: true; message: string; code?: string } | { ok: false; error: string };
const fail = (e: unknown): Done => ({ ok: false, error: e instanceof LoanError ? e.message : `Something went wrong: ${(e as Error).message}` });

export async function previewSchedule(n: NewLoan): Promise<{ ok: true; rows: ScheduleRow[] } | { ok: false; error: string }> {
  await requireNopOwner();
  try { return { ok: true, rows: validateNewLoan(n) }; } catch (e) { return fail(e) as { ok: false; error: string }; }
}
export async function createLoan(n: NewLoan): Promise<Done> {
  const actor = await requireNopOwner();
  try { const code = await addLoan(n, actor.email); revalidatePath("/admin/nop/loans"); return { ok: true, message: "Loan added.", code }; } catch (e) { return fail(e); }
}
export async function suggestInterest(code: string, date: string, extra: boolean) {
  await requireNopOwner();
  try { return { ok: true as const, ...(await interestDue(code, date, extra)) }; } catch (e) { return fail(e) as { ok: false; error: string }; }
}
export async function payLoan(code: string, input: { date: string; amount: number; interest: number; extra: boolean; source: "bank" | "owner"; entryId?: number | null; note?: string }): Promise<Done> {
  const actor = await requireNopOwner();
  try { await recordPayment(code, input, actor.email); revalidatePath(`/admin/nop/loans/${code}`); revalidatePath("/admin/nop"); return { ok: true, message: "Payment recorded." }; } catch (e) { return fail(e); }
}
export async function newHolder(code: string, name: string, from: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await changeHolder(code, name, from, actor.email); revalidatePath(`/admin/nop/loans/${code}`); return { ok: true, message: "Holder changed. The original schedule is unchanged." }; } catch (e) { return fail(e); }
}
export async function confirmLoanTerms(code: string, note: string): Promise<Done> {
  const actor = await requireNopOwner();
  try { await confirmTerms(code, note, actor.email); revalidatePath(`/admin/nop/loans/${code}`); return { ok: true, message: "Terms marked confirmed." }; } catch (e) { return fail(e); }
}
