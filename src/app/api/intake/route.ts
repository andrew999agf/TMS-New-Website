import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { intakeSubmissions } from "@/db/schema";
import { answersToCsv } from "@/lib/intake/csv";
import { sendEmail, INTAKE_NOTIFY_TO } from "@/lib/email";
import { getPartnerContacts } from "@/lib/intake/partner-contacts";
import { cleanRequested, createConsultRequest, fmtRequested } from "@/lib/intake/consults";
import { getBranch, ESTATE_DEPTH, NARRATIVE_FIELDS, INTAKE_FIELDS, fieldLabel, formatAnswerValue, isPostJudgment } from "@/lib/intake/config";
import { recipientsForBranch, getActiveTheme, getBlocks } from "@/lib/content";
import { getColorPalette, getFontPalette } from "@/lib/theme/palettes";
import { brandedEmailHtml } from "@/lib/email-template";
import { FIRM } from "@/lib/firm";
import { LEGAL_DOCS } from "@/lib/documents/legal-specs";
import { renderDoc, wrapForWord } from "@/lib/documents/legal";
import { getIntakePartner } from "@/lib/intake/partners";

export const runtime = "nodejs";

/** Escape user-supplied text before placing it in an HTML email. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const schema = z.object({
  branch: z.string().min(1),
  practiceSlug: z.string().optional(),
  answers: z.record(z.unknown()),
  referrer: z.string().optional(),
  turnstileToken: z.string().optional(),
  resumeToken: z.string().min(16).max(64).regex(/^[\w-]+$/).optional(),
  /** A partner office's intake link (see src/lib/intake/partners.ts). */
  partner: z.string().max(64).optional(),
  /** The partner-office contact picked on the form, by id (never an email address). */
  partnerContact: z.string().max(32).optional(),
  /** Up to four dates the person asked for an in-person consultation (a request, not an appointment). */
  consultDates: z.array(z.object({ date: z.string().max(10), part: z.string().max(16).optional() })).max(8).optional(),
  // Honeypot — must be empty.
  company: z.string().optional(),
});

async function verifyTurnstile(token: string | undefined, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // not enforced when unconfigured
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    });
    const data = (await res.json()) as { success: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

// Very small in-memory rate limiter (per-instance). For production scale,
// front with Vercel/Upstash; sufficient as a first line of defense here.
const hits = new Map<string, { count: number; ts: number }>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const win = 60_000;
  const rec = hits.get(ip);
  if (!rec || now - rec.ts > win) {
    hits.set(ip, { count: 1, ts: now });
    return false;
  }
  rec.count += 1;
  return rec.count > 6;
}

export async function POST(req: Request) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";

  if (rateLimited(ip)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid submission" }, { status: 400 });
  }

  const { branch, practiceSlug, answers, referrer, company, turnstileToken, resumeToken } = parsed.data;
  // Only the server decides whether a lead came through a partner: the tag is
  // set from a slug we recognize and stripped from anything the browser sent.
  const partner = getIntakePartner(parsed.data.partner);

  // Honeypot tripped — pretend success, drop silently.
  if (company && company.trim()) {
    return NextResponse.json({ ok: true });
  }

  // Turnstile (only enforced when configured).
  if (!(await verifyTurnstile(turnstileToken, ip))) {
    return NextResponse.json({ error: "Verification failed. Please try again." }, { status: 400 });
  }

  const a = answers as Record<string, unknown>;
  delete a.partnerSlug; delete a.partnerName;
  if (partner) { a.partnerSlug = partner.slug; a.partnerName = partner.name; }
  // The partner-office contact the person picked on the form. The form only
  // ever has names and ids; the email address is looked up here. Nobody is
  // copied unless they were picked.
  let partnerContactEmail = "";
  if (partner && parsed.data.partnerContact) {
    try {
      const chosen = (await getPartnerContacts(partner.slug)).find((c) => c.id === parsed.data.partnerContact);
      if (chosen) { a.helpedBy = chosen.name; partnerContactEmail = chosen.email.trim(); }
    } catch { /* the lead still goes to the firm's team */ }
  }
  // An in-person consultation request (partner forms only): the dates are
  // recorded with the lead in plain words, and tracked on the partner's tab.
  const consultDates = partner ? cleanRequested(parsed.data.consultDates) : [];
  delete a.consultDates;
  if (consultDates.length) { a.consultRequested = "Yes"; a.consultDates = consultDates.map(fmtRequested); }
  else if (a.consultRequested === "Yes") a.consultRequested = "No";
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined);

  const deadline = str("deadline") || str("courtDate") || str("judgmentDate");
  const isUrgent =
    str("hasDeadline") === "Yes" ||
    Boolean(deadline) ||
    str("inCustody") === "Yes" ||
    str("served") === "Yes" ||
    str("urgent") === "Yes";

  // A partner's walk-in didn't "hear about us" anywhere else: the partner is the source.
  const referralSource = str("referralSource") || partner?.name || undefined;

  const branchDef = getBranch(branch);
  const branchLabel = branchDef?.label ?? branch;

  // Persist. A failure here must never be silent — the team email gets a
  // loud banner and a subject flag so a lead can't quietly miss the tab.
  let id: number | null = null;
  let persistError: string | null = null;
  if (db) {
    try {
      // A saved-progress questionnaire completes its existing row rather than
      // creating a duplicate; the incomplete flag clears on final submit.
      let progressId: number | null = null;
      if (resumeToken) {
        const [prev] = await db
          .select({ id: intakeSubmissions.id })
          .from(intakeSubmissions)
          .where(eq(intakeSubmissions.resumeToken, resumeToken));
        progressId = prev?.id ?? null;
      }
      if (progressId != null) {
        await db
          .update(intakeSubmissions)
          .set({
            practiceSlug: practiceSlug ?? branchDef?.practiceSlug,
            answers: a,
            name: str("name"),
            email: str("email"),
            phone: str("phone"),
            county: str("county"),
            preferredContact: str("preferredContact"),
            opposingParty: str("opposingParty"),
            deadline,
            isUrgent,
            message: str("message") || str("description"),
            referrer,
            referralSource,
            incomplete: false,
          })
          .where(eq(intakeSubmissions.id, progressId));
        id = progressId;
      } else {
      const [row] = await db
        .insert(intakeSubmissions)
        .values({
          branch,
          practiceSlug: practiceSlug ?? branchDef?.practiceSlug,
          answers: a,
          name: str("name"),
          email: str("email"),
          phone: str("phone"),
          county: str("county"),
          preferredContact: str("preferredContact"),
          opposingParty: str("opposingParty"),
          deadline,
          isUrgent,
          message: str("message") || str("description"),
          referrer,
          referralSource,
          resumeToken: resumeToken ?? null,
        })
        .returning({ id: intakeSubmissions.id });
      id = row?.id ?? null;
      }
    } catch (err) {
      console.error("[intake] persist failed:", err);
      persistError = (err as Error).message?.slice(0, 300) || "unknown error";
      // Fallback: a minimal insert with only the core columns, so a missing
      // newer column (Database updates not run) can't lose the lead.
      try {
        const [row] = await db
          .insert(intakeSubmissions)
          .values({ branch, answers: a, name: str("name"), email: str("email"), phone: str("phone"), message: str("message") || str("description") })
          .returning({ id: intakeSubmissions.id });
        id = row?.id ?? null;
        if (id != null) persistError = null;
      } catch (err2) {
        console.error("[intake] minimal persist also failed:", err2);
      }
    }
  } else {
    persistError = "database not configured";
  }

  // Track the in-person consultation request so the intake team can offer a time from the partner's tab.
  let consultId: number | null = null;
  if (partner && id != null && consultDates.length) {
    try { consultId = await createConsultRequest(id, partner.slug, consultDates, partnerContactEmail ? parsed.data.partnerContact ?? "" : ""); }
    catch (err) { console.error("[intake] consultation request not recorded:", err); }
  }

  // Email notification with CSV attachment (best-effort).
  const csv = answersToCsv(
    {
      submittedAt: new Date().toISOString(),
      branch: branchLabel,
      practiceSlug: practiceSlug ?? branchDef?.practiceSlug ?? "",
      urgent: isUrgent ? "YES" : "no",
      referrer: referrer ?? "",
    },
    a,
  );

  // A clean, labeled list of every remaining answer (executor, beneficiaries,
  // POA agents, family, gifts, etc.), in the order asked — skipping empties and
  // anything already shown in the summary above, so nothing repeats.
  const summaryShown = new Set(["name", "email", "phone", "preferredContact", "opposingParty", "opposingCounsel", "county", "court", "trialCourt", "courtNamed", "chargeCounty", "deathCounty", "referralSource", "referralOther", "referrerName", "referrerAttorney", "isUrgent", "deadline"]);
  const internalKeys = new Set(["consent", "company", "turnstileToken", "referrer", "resumeToken", "website", "description", "message", "partnerSlug", "partnerName", "practiceArea"]);
  const narrativeShown = new Set(NARRATIVE_FIELDS.map((f) => f.name));
  const detailShown = new Set<string>();
  const detailRow = (key: string): string => {
    if (detailShown.has(key) || summaryShown.has(key) || internalKeys.has(key) || narrativeShown.has(key)) return "";
    const val = formatAnswerValue(a[key]);
    if (!val.trim()) return "";
    detailShown.add(key);
    return `<tr><td style="padding:6px 16px 6px 0;color:#777;font-size:13px;vertical-align:top;white-space:nowrap">${esc(fieldLabel(key))}</td><td style="padding:6px 0;font-size:14px;border-bottom:1px solid #f0ede8">${esc(val).replace(/\r?\n/g, "<br/>")}</td></tr>`;
  };
  const detailRowsHtml = [...INTAKE_FIELDS.map((f) => detailRow(f.name)), ...Object.keys(a).map(detailRow)].filter(Boolean).join("");

  const html = `
    <div style="font-family:Georgia,'Times New Roman',serif;color:#1a1a1a;max-width:600px">
      <h2 style="margin:0 0 12px;font-size:15px;font-weight:bold;color:#7a1f2b">Full responses</h2>
      ${detailRowsHtml ? `<table style="border-collapse:collapse;width:100%">${detailRowsHtml}</table>` : `<p style="color:#999;font-size:13px">All details are in the summary above.</p>`}
      <p style="color:#999;font-size:12px;margin-top:18px">A clean spreadsheet of every answer is attached as a CSV.${id ? ` Submission #${id}.` : ""}</p>
    </div>`;

  // Estate submissions: auto-generate a DRAFT of every document the client
  // selected (will, trusts, POAs, ...) from their answers, and attach the
  // Word versions to this full-data email for the intake team. Drafts only —
  // blanks render as highlighted placeholders; attorney review required.
  // Never attached to the client acknowledgment or the short summary email.
  const draftDocs: { filename: string; content: string }[] = [];
  const draftNames: string[] = [];
  try {
    // Basic estate requests skip drafts — placeholders-only documents are noise.
    const basicRequest = a.estateDepth === ESTATE_DEPTH.BASIC;
    const triggered = basicRequest ? [] : LEGAL_DOCS.filter((spec) => {
      if (!spec.trigger) return false;
      const v = a[spec.trigger.field];
      const arr = Array.isArray(v) ? v.map(String) : v ? [String(v)] : [];
      return arr.includes(spec.trigger.value);
    });
    const who = (str("testatorFullName") || str("name") || "client").replace(/[^\w \-'.]+/g, "").trim() || "client";
    for (const spec of triggered.slice(0, 10)) {
      const { body: docBody, footnotes } = renderDoc(spec, a, {});
      draftDocs.push({
        filename: `DRAFT ${spec.label} - ${who}.doc`,
        content: "\ufeff" + wrapForWord(spec, docBody, footnotes, str("testatorFullName") ?? ""),
      });
      draftNames.push(spec.label);
    }
  } catch (err) {
    console.error("[intake] draft document generation failed:", err);
  }
  const htmlWithDrafts = draftNames.length
    ? html.replace(
        "Full data attached as CSV.",
        `<strong>Drafts attached (${draftNames.length}):</strong> ${draftNames.map(esc).join("; ")} — generated from the client's answers, blanks shown as placeholders, attorney review required. Full data attached as CSV.`,
      )
    : html;

  // Resolve recipients from the admin-managed list (scoped by intake branch),
  // falling back to the default address if none are configured.
  const managed = await recipientsForBranch(branch);
  const to = managed.length ? managed : [INTAKE_NOTIFY_TO];
  // Only the partner-office contact picked on the form is copied on the notice.
  const partnerCc = partnerContactEmail && !to.some((t) => t.trim().toLowerCase() === partnerContactEmail.toLowerCase()) ? [partnerContactEmail] : [];

  // The intake team gets a SINGLE email: a clean, professional summary on top,
  // then the full submission details (and the CSV / draft docs) below.
  const clientName = (str("name") || "A prospective client").trim();
  // A partner lead names its own matter type (Civil Defense, Probate, …).
  const partnerArea = partner ? str("practiceArea") : undefined;
  const matterNoun = partnerArea ? `${/^[aeiou]/i.test(partnerArea) ? "an" : "a"} ${partnerArea} matter` : branchDef?.summaryNoun ?? `a ${branchLabel.toLowerCase()} matter`;
  const matterShort = partnerArea ?? (branchDef?.summaryNoun ?? branchLabel).replace(/^an?\s+/i, "");
  const matterSubject = matterShort.charAt(0).toUpperCase() + matterShort.slice(1);
  const pref = str("preferredContact");
  const preferredPhrase = pref === "Email" ? "email" : pref === "Telephone" || pref === "Phone" ? "telephone" : pref === "Text" ? "text message" : "telephone or email";
  const phone = str("phone");
  const email = str("email");
  const county = str("county");
  const court = str("court") || str("trialCourt") || str("courtNamed");
  // For the subject: prefer the exact court, then any county captured, then city.
  const location = court || str("chargeCounty") || str("deathCounty") || county || "";
  const row = (label: string, val?: string) =>
    val ? `<tr><td style="padding:3px 18px 3px 0;color:#777;white-space:nowrap;vertical-align:top">${label}</td><td style="padding:3px 0">${esc(val)}</td></tr>` : "";

  // Show EVERY narrative answer they wrote (their words, timeline, injuries, …),
  // each clearly labeled — so the clean email isn't missing half the story. The
  // conflict-check party names are surfaced as a table row instead of here.
  const narrativeBlocks = NARRATIVE_FIELDS.filter((f) => f.name !== "opposingParty" && str(f.name))
    .map(
      (f) =>
        `<p style="margin:0 0 4px;color:#777;font-size:13px">${esc(f.label)}:</p>` +
        `<p style="margin:0 0 16px;padding:12px 16px;background:#f6f4f1;border-left:3px solid #7a1f2b;white-space:pre-wrap">${esc(str(f.name) as string)}</p>`,
    )
    .join("");

  const adminBase = (process.env.NEXT_PUBLIC_SITE_URL || `https://${FIRM.domain}`).replace(/\/$/, "");
  const openLeadButton = id != null
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td align="center" bgcolor="#7a1f2b" style="background-color:#7a1f2b;border-radius:6px"><a href="${adminBase}/admin/intake?${partner ? `partner=${partner.slug}&` : ""}lead=${id}" style="display:inline-block;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none">Open this lead in the admin portal &rarr;</a></td></tr></table>`
    : "";

  const summaryHtml = `
    <div style="font-family:Georgia,'Times New Roman',serif;color:#1a1a1a;max-width:600px;line-height:1.55;font-size:15px">
      <p style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#7a1f2b;margin:0 0 16px">T. Maxwell Smith, PLLC</p>
      <p style="margin:0 0 14px">${esc(clientName)} has reached out to our firm${partner ? ` through the office of <strong>${esc(partner.name)}</strong>` : ""} in connection with ${esc(matterNoun)}, and prefers to be contacted by ${preferredPhrase}.</p>
      ${isUrgent && !deadline && str("urgent") === "Yes" ? `<p style="margin:0 0 14px;color:#b00"><strong>Marked urgent</strong>${str("urgentReason") ? `: ${esc(str("urgentReason")!)}` : "."}</p>` : ""}
      ${isUrgent && deadline ? `<p style="margin:0 0 14px;color:#b00"><strong>Time-sensitive:</strong> deadline / date noted as ${esc(deadline)}.</p>` : ""}
      <table style="border-collapse:collapse;font-size:14px;margin:4px 0 16px">
        ${row("Name", clientName)}
        ${row("Matter", matterSubject)}
        ${row("Preferred contact", pref || "—")}
        ${row("Telephone", phone)}
        ${row("Email", email)}
        ${row("Court", court)}
        ${row("County / City", county)}
        ${row("Other side", str("opposingParty"))}
        ${row("Other side's attorney", str("opposingCounsel"))}
        ${partner ? row("Came in through", partner.name) : ""}
        ${row("How they heard", referralSource === "Other" ? str("referralOther") || "Other" : referralSource)}
      </table>
      ${narrativeBlocks}
      ${consultDates.length && partner ? `<div style="margin:0 0 18px;padding:14px 18px;border:1px solid #d9c9a8;background:#fbf6ea">
        <p style="margin:0 0 6px"><strong>In-person consultation requested.</strong> Dates that work for them (a request &mdash; nothing is scheduled yet):</p>
        <ul style="margin:0 0 10px;padding-left:20px">${consultDates.map((d) => `<li>${esc(fmtRequested(d))}</li>`).join("")}</ul>
        <a href="${adminBase}/admin/intake?partner=${partner.slug}${consultId != null ? `&consult=${consultId}` : ""}#consults" style="display:inline-block;padding:10px 18px;background:#7a1f2b;border-radius:6px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none">Check the calendar and offer a time &rarr;</a>
      </div>` : ""}
      ${openLeadButton}
      ${partner && id != null ? `<p style="margin:-8px 0 18px;font-family:Arial,Helvetica,sans-serif;font-size:13px"><a href="${adminBase}/admin/intake/contract/${id}" style="color:#7a1f2b;font-weight:bold">Prepare the engagement letter &rarr;</a> <span style="color:#777">(already filled in from this form; finish the blanks, then download Word or PDF)</span></p>` : ""}
      <p style="margin:0;color:#777;font-size:13px">Prepared by the office of T. Maxwell Smith, PLLC.</p>
    </div>`;

  const subjectParts = [partner ? `New inquiry via ${partner.name}` : "New inquiry", clientName, location, matterSubject].filter(Boolean);
  const notSavedBanner = id == null
    ? `<div style="max-width:640px;margin:0 0 16px;padding:12px 16px;background:#fdecec;border:1px solid #e7b3af;border-left:6px solid #b3261e;color:#7d1d17;font-family:Arial,Helvetica,sans-serif;font-size:14px"><strong>⚠ NOT SAVED TO THE INTAKE TAB.</strong> This submission could not be written to the database${persistError ? ` (${esc(persistError)})` : ""} — it exists ONLY in this email. Handle it from here, and run Settings → Database updates, then check the error logs.</div>`
    : "";
  const combinedHtml = `${notSavedBanner}${summaryHtml}<div style="max-width:640px;margin:26px 0 0;border-top:2px solid #e2ded7;padding-top:14px">${htmlWithDrafts}</div>`;
  const emailResult = await sendEmail({
    to,
    cc: partnerCc.length ? partnerCc : undefined,
    fromName: `${FIRM.name} — Intake`,
    subject: `${id == null ? "[NOT IN INTAKE TAB] " : ""}${isPostJudgment(a) ? "[JUDGMENT ALREADY SIGNED] " : ""}${isUrgent ? "[URGENT] " : ""}${subjectParts.join(" — ")}`,
    html: combinedHtml,
    attachments: [{ filename: `intake-${id ?? Date.now()}.csv`, content: csv }, ...draftDocs],
  });

  // Acknowledgment email to the prospective client — a branded HTML email that
  // matches the live site (logo banner, theme colors, office footer), with the
  // representation disclaimer. No copy of their answers is attached.
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const [theme, globals] = await Promise.all([getActiveTheme(), getBlocks("global")]);
    const colors = { ...getColorPalette(theme.colorPaletteId).tokens, ...(theme.colorOverrides ?? {}) };
    const fontPalette = getFontPalette(theme.fontPaletteId);
    const fonts = { display: fontPalette.displayLabel, body: fontPalette.bodyLabel };
    const firmName = globals["global.firmName"] || FIRM.name;
    const greetingName = str("name") ? esc(str("name")!.trim()) : "there";

    const ackBody = `
      <p style="margin:0 0 14px">Dear ${greetingName},</p>
      <p style="margin:0 0 14px">Thank you for your submission${partner ? ` through the office of ${esc(partner.name)}` : ""}. We have received your request and will review it, then follow up using the contact method you chose.</p>
      ${consultDates.length ? `<p style="margin:0 0 14px">You asked to meet with us in person and gave us dates that work for you. Those dates are a request, not an appointment: we will check our calendar and send one date and time to confirm.</p>` : ""}
      <p style="margin:0 0 14px;padding:12px 16px;background:${colors.surface2};border-left:3px solid ${colors.accent}"><strong>This has not created an attorney-client relationship.</strong> Our firm does not represent you until you have signed a representation agreement that has been issued by our firm and paid the applicable retainer fee.</p>
      <p style="margin:0 0 14px">If your matter is urgent, please call the office directly.</p>
      <p style="margin:18px 0 0;color:${colors.inkMuted};font-size:13px">— The office of ${esc(firmName)}</p>`;
    const ackHtml = brandedEmailHtml({
      colors,
      fonts,
      logoLight: globals["global.logoLight"] || undefined,
      logoDark: globals["global.logoDark"] || undefined,
      firmName,
      bodyHtml: ackBody,
    });
    // The intake team for this branch rides along, so everyone sees exactly
    // what the prospective client was told.
    const ackCc = to.filter((addr) => addr.trim().toLowerCase() !== email.trim().toLowerCase());
    await sendEmail({
      to: email,
      cc: ackCc.length ? ackCc : undefined,
      fromName: firmName,
      subject: `Thank you for contacting ${firmName}`,
      html: ackHtml,
    });
  }

  // Record the notification outcome on the submission so a silent email
  // failure (bad SMTP credentials, unconfigured sender) shows in the admin
  // instead of being a mystery.
  if (db && id != null) {
    try {
      const status = emailResult.sent ? "sent" : `failed: ${emailResult.reason ?? "unknown"}`;
      await db.update(intakeSubmissions).set({ emailStatus: status.slice(0, 255) }).where(eq(intakeSubmissions.id, id));
    } catch {
      /* email_status column not applied yet */
    }
  }

  return NextResponse.json({ ok: true, id, emailed: emailResult.sent });
}
