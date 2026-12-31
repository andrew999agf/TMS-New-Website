import "server-only";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { admins } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { isNopOwnerEmail } from "./access";

export type NopActor = { id: number; email: string; name: string };

/**
 * The signed-in person, if they are a NOP owner. The email is read from the
 * login table, not the sign-in token, so it reflects the account as it is now.
 */
export async function nopActor(): Promise<NopActor | null> {
  const session = await getSession();
  if (!session) return null;
  let email = session.email;
  let name = session.name;
  if (db) {
    try {
      const [row] = await db.select({ email: admins.email, name: admins.name }).from(admins).where(eq(admins.id, Number(session.sub)));
      if (!row) return null;
      email = row.email;
      name = row.name ?? name;
    } catch {
      return null;
    }
  }
  if (!isNopOwnerEmail(email) || !isNopOwnerEmail(session.email)) return null;
  return { id: Number(session.sub), email: email.toLowerCase(), name: name || email };
}

/** For NOP pages and server actions: anyone else gets "page not found" (not signed in: the login page). */
export async function requireNopOwner(): Promise<NopActor> {
  const session = await getSession();
  if (!session) redirect("/admin/login");
  const actor = await nopActor();
  if (!actor) notFound();
  return actor;
}

/** For NOP API routes: null means answer 404. */
export async function nopOwnerOrNull(): Promise<NopActor | null> {
  return nopActor();
}

export const notFoundResponse = () => new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
