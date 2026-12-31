import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { canAccessPath } from "@/lib/admin-sections";
import { BOOKS_COOKIE, verifyBooksToken } from "@/lib/books/session";
import { isBooksHost } from "@/lib/books/host";
import { isNopOwnerEmail, isNopPath } from "@/lib/nop/access";
import { RETIRED_PRACTICE_SLUGS, RETIRED_POST_SLUGS, RETIRED_GLOSSARY_SLUGS } from "@/lib/content/retired";

/**
 * Hostnames that serve the dedicated Patriot Series experience instead of the
 * law-firm site. On these hosts the live broadcast lives at the root ("/") and
 * the operator console lives at "/admin" — both of which are quietly rewritten
 * onto the existing pages under /patriot-series-250.
 *
 * This stays completely DORMANT for the firm's own domain: the Patriot routing
 * below only runs when the incoming request's host is one of these. Until the
 * patriotseriestexas.com domain is actually pointed at this deployment, none of
 * this code path is ever reached, so the firm site is unaffected.
 */
const PATRIOT_HOSTS = new Set([
  "patriotseriestexas.com",
  "www.patriotseriestexas.com",
]);

/** The user agents of link-preview scrapers (iMessage rides Facebook's). */
const PREVIEW_BOTS =
  /facebookexternalhit|facebot|twitterbot|slackbot|linkedinbot|discordbot|whatsapp|telegrambot|skypeuripreview|pinterest|iframely|embedly|redditbot|vkshare|bitlybot|nuzzel|quora link preview|google-pagerenderer/i;

function hostOf(req: NextRequest): string {
  // Strip any :port and lowercase so localhost testing + real hosts both work.
  return (req.headers.get("host") ?? "").split(":")[0].toLowerCase();
}

/**
 * Traffic director for the Patriot Series domain. Maps the clean public URLs
 * onto the pages that already exist:
 *   /         → /patriot-series-250          (live watch page)
 *   /admin    → /patriot-series-250/control  (operator console)
 * The shared login / reset pages pass straight through so the operator can sign
 * in with their existing admin account.
 */
function patriotRouting(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;

  if (pathname === "/") {
    return NextResponse.rewrite(new URL("/patriot-series-250", req.url));
  }
  // Shared auth pages (operator signs in here) — let them render as-is.
  if (pathname.startsWith("/admin/login") || pathname.startsWith("/admin/reset")) {
    return NextResponse.next();
  }
  // Admin area (operator console + media manager): /admin/* → /patriot-series-250/admin/*
  if (pathname === "/admin" || pathname === "/admin/") {
    return NextResponse.rewrite(new URL("/patriot-series-250/admin", req.url));
  }
  if (pathname.startsWith("/admin/")) {
    return NextResponse.rewrite(new URL(`/patriot-series-250${pathname}`, req.url));
  }
  // Public content pages → their /patriot-series-250/* equivalents.
  const PUBLIC_PAGES: Record<string, string> = {
    "/teams": "/patriot-series-250/teams",
    "/past-tournaments": "/patriot-series-250/past-tournaments",
    "/records": "/patriot-series-250/records",
    "/stadium": "/patriot-series-250/stadium",
    "/news": "/patriot-series-250/news",
  };
  const dest = PUBLIC_PAGES[pathname];
  if (dest) return NextResponse.rewrite(new URL(dest, req.url));
  // News articles: /news/<slug> → /patriot-series-250/news/<slug>
  if (pathname.startsWith("/news/")) {
    return NextResponse.rewrite(new URL(`/patriot-series-250${pathname}`, req.url));
  }

  // The real Patriot pages and everything else just pass through.
  return NextResponse.next();
}

/**
 * Protect all /admin routes (except the public login & password-reset pages).
 * Verifies the session JWT at the edge, then enforces per-account section
 * access (full admins get everything; others get the Time Tracker plus any
 * sections toggled on for them).
 */
const RETIRED_PATHS = new Set<string>([
  ...[...RETIRED_PRACTICE_SLUGS].map((s) => `/practice-areas/${s}`),
  ...[...RETIRED_POST_SLUGS].map((s) => `/blog/${s}`),
  ...[...RETIRED_GLOSSARY_SLUGS].map((s) => `/glossary/${s}`),
]);
const isRetiredPath = (p: string) => RETIRED_PATHS.has(p.replace(/\/+$/, "").toLowerCase());
const GONE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page removed</title></head><body style="font-family:Georgia,serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#1a1a1a"><h1 style="font-weight:500">This page has been removed.</h1><p><a href="/practice-areas" style="color:#7a1f2b">See the firm's practice areas</a> or <a href="/" style="color:#7a1f2b">go to the home page</a>.</p></body></html>`;

export async function middleware(req: NextRequest) {
  // Patriot Series domain: serve the broadcast at "/" and the console at
  // "/admin". Runs only for the Patriot hostnames; firm traffic skips it.
  if (PATRIOT_HOSTS.has(hostOf(req))) {
    return patriotRouting(req);
  }

  const { pathname } = req.nextUrl;

  // StartBookkeeping: its own hostname serves the /books app at the root;
  // on the firm host the same app answers under /books. Either way it has
  // its own session cookie — the admin login does not open it.
  const onBooksHost = isBooksHost(hostOf(req));
  if (onBooksHost || pathname === "/books" || pathname.startsWith("/books/")) {
    const appPath = onBooksHost && !pathname.startsWith("/books") ? `/books${pathname === "/" ? "" : pathname}` : pathname;
    const base = onBooksHost ? "" : "/books";
    const open = appPath === "/books/login" || appPath.startsWith("/books/login/") || appPath === "/books/logout" || appPath === "/books/reset";
    if (!open) {
      const token = req.cookies.get(BOOKS_COOKIE)?.value;
      const valid = token ? await verifyBooksToken(token) : null;
      if (!valid) {
        const url = req.nextUrl.clone();
        url.pathname = `${base}/login`;
        url.search = "";
        return NextResponse.redirect(url);
      }
    }
    if (appPath !== pathname) return NextResponse.rewrite(new URL(appPath + req.nextUrl.search, req.url));
    return NextResponse.next();
  }

  // Withdrawn subjects (src/lib/content/retired.ts) answer "410 Gone": search
  // engines and AI crawlers drop a page faster on 410 than on 404, and unlike a
  // redirect it hands none of the old page's subject to another page.
  if (isRetiredPath(pathname)) {
    return new NextResponse(GONE_HTML, { status: 410, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex", "Cache-Control": "public, max-age=3600" } });
  }

  // Firm site: middleware now also matches "/", so anything outside /admin is a
  // no-op pass-through (keeps the homepage etc. untouched).
  if (!pathname.startsWith("/admin")) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/admin/login") || pathname.startsWith("/admin/reset")) {
    return NextResponse.next();
  }

  // Link-preview bots can't sign in, so the AI.fred page would unfurl as the
  // login screen. Serve THEM the public branding stub instead (rewrite — the
  // shared URL stays /admin/assistant). Humans never match and are untouched;
  // every other page keeps its normal share card.
  if (pathname === "/admin/assistant" && PREVIEW_BOTS.test(req.headers.get("user-agent") ?? "")) {
    return NextResponse.rewrite(new URL("/aifred-preview", req.url));
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const valid = token ? await verifySessionToken(token) : null;

  if (!valid) {
    const dest = pathname + req.nextUrl.search; // keep query (e.g. ?lead=5) through login
    const url = req.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    url.searchParams.set("next", dest);
    return NextResponse.redirect(url);
  }

  // New Orleans Properties: only the owners named in NOP_OWNER_EMAILS, whatever
  // their law-firm role. Everyone else gets "page not found", not a hint that
  // the section exists. (The pages, actions and file routes check again on the
  // server, against the login table.)
  if (isNopPath(pathname)) {
    if (!isNopOwnerEmail(valid.email)) return NextResponse.rewrite(new URL("/admin/__not-found", req.url));
    return NextResponse.next();
  }

  if (!canAccessPath(pathname, valid.role, valid.permissions)) {
    const url = req.nextUrl.clone();
    url.pathname = "/admin/time-tracker-4";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  // "/" is matched so the Patriot host can serve the watch page at the root;
  // for the firm host it's a cheap pass-through. "/admin/:path*" keeps the
  // firm's admin guard (and powers the Patriot "/admin" → console rewrite).
  // Every page path except Next internals, API routes and static files, so the
  // StartBookkeeping hostname can serve its app at the root; for the firm host
  // anything outside /admin and /books is a cheap pass-through.
  matcher: ["/((?!_next/|api/|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
