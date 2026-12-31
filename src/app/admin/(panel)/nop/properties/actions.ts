"use server";

import { revalidatePath } from "next/cache";
import { requireNopOwner } from "@/lib/nop/guard";
import { PropertyError, addItem, deleteItem, disposeItem, setPropertyPhoto, streetViewPhoto, type ItemInput } from "@/lib/nop/properties";

type Done = { ok: true; message: string } | { ok: false; error: string };
const fail = (e: unknown, fallback: string): { ok: false; error: string } => {
  if (e instanceof PropertyError) return { ok: false, error: e.message };
  console.error("[nop] properties:", (e as Error)?.message);
  return { ok: false, error: fallback };
};
const done = (message: string): Done => { revalidatePath("/admin/nop", "layout"); return { ok: true, message }; };

export async function savePropertyPhoto(code: string, documentId: number): Promise<Done> {
  const a = await requireNopOwner();
  try { await setPropertyPhoto(String(code), Number(documentId), a.email); return done("Photo saved."); } catch (e) { return fail(e, "The photo was not saved."); }
}
export async function getStreetView(code: string): Promise<Done> {
  const a = await requireNopOwner();
  try { await streetViewPhoto(String(code), a.email); return done("Street View photo saved."); } catch (e) { return fail(e, "Street View did not work."); }
}
export async function addInventoryItem(i: ItemInput): Promise<Done> {
  const a = await requireNopOwner();
  try {
    await addItem({ ...i, cost: i.cost == null || (i.cost as unknown) === "" ? null : Number(i.cost), photoDocumentId: i.photoDocumentId ? Number(i.photoDocumentId) : null }, a.email);
    return done(`${i.name} added.`);
  } catch (e) { return fail(e, "The item was not added."); }
}
export async function disposeInventoryItem(id: number, date: string | null): Promise<Done> {
  const a = await requireNopOwner();
  try { await disposeItem(Number(id), date || null, a.email); return done(date ? "Marked as gone." : "Back on the list."); } catch (e) { return fail(e, "That did not save."); }
}
export async function deleteInventoryItem(id: number): Promise<Done> {
  const a = await requireNopOwner();
  try { await deleteItem(Number(id), a.email); return done("Removed."); } catch (e) { return fail(e, "That did not save."); }
}
