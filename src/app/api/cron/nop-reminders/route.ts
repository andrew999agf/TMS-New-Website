import { NextResponse } from "next/server";
import { nopTablesReady } from "@/lib/nop/setup";
import { runReminders } from "@/lib/nop/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * New Orleans Properties reminder emails. Scheduled at 12:00 and 13:00 UTC
 * (see vercel.json) so one of them is 7:00 a.m. Central in both standard and
 * daylight time; before 7:00 Central it does nothing, and the email log keeps
 * the later call from sending twice. Needs CRON_SECRET.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set, so NOP reminders are off." }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await nopTablesReady())) return NextResponse.json({ ok: true, note: "NOP is not set up" });
  const result = await runReminders({ trigger: "schedule" });
  return NextResponse.json({ ok: true, ...result, keys: undefined });
}
