/**
 * First line of defence: nothing but the login page and a few data-free files is served without a valid session
 * cookie (signature + expiry; the epoch is checked again on the server — `src/lib/auth/server.ts`). Also sets the
 * per-request CSP nonce and renews the sliding cookie. API routes (`/api/v1/*`) authenticate by bearer token
 * themselves and get no cookie handling here.
 */
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, RENEW_AFTER, cookieOptions, signSession, verifySession } from "./lib/auth/session.ts";
import { t } from "./lib/i18n.ts";

/** The owner's language for the two bare refusals below (loaded only then: it may read the database). */
async function ownerLocale(): Promise<void> {
  try {
    const [{ requestLocale }, { getSql }] = await Promise.all([import("./lib/data/locale.ts"), import("./lib/db.ts")]);
    let sql = null;
    try { sql = getSql(); } catch { /* no database */ }
    await requestLocale(sql);
  } catch { /* keep the language known so far */ }
}

/** Paths without data that must work before login (or for the browser's own fetches without cookies). */
/** The connect guide and the session client for agents (`.kokpit.json` points at them): public files of the repository. */
const AGENT_FILES = new Set(["/napojeni", "/kokpit.py"]);

const PUBLIC = new Set(["/prihlaseni","/robots.txt", "/manifest.webmanifest", "/icon.svg", "/apple-icon.png", "/icon-192.png", "/icon-512.png", "/favicon.ico", "/sw.js"]);

function csp(nonce: string, https: boolean): string {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    // inline style attributes (chart geometry, project colours) — no script can run from them
    "style-src-attr 'unsafe-inline'",
    // blob: = a picked image previewed before upload (URL.createObjectURL) — same origin, made by the page itself
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https && !dev ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;

  // Framework paths other than the build's static files are not served (no image optimiser, no data routes);
  // in development the dev server's own paths (HMR) stay open.
  if (path.startsWith("/_next/") && process.env.NODE_ENV !== "development") {
    await ownerLocale();
    return new NextResponse(t("Nenalezeno."), { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (path.startsWith("/api/")) {
    const res = NextResponse.next();
    res.headers.set("Cache-Control", "no-store");
    return res;
  }

  // The connect guide and the client: the repository's own public files, the same for everyone (`src/lib/agentfiles.ts`).
  // No cookie is read or renewed; the routes set their own headers (CSP sandbox, ETag).
  if (AGENT_FILES.has(path)) return NextResponse.next();

  const secret = process.env.KOKPIT_SESSION_SECRET;
  const pwHash = process.env.KOKPIT_PASSWORD_HASH;
  const token = req.cookies.get(COOKIE)?.value;
  const session = await verifySession(secret, pwHash, token);

  if (!session && !PUBLIC.has(path) && !/^\/ikony\/(navy|kobalt|stribrna|drevo)-(180|192|512)\.png$/.test(path)) {
    // Server actions and RSC requests get a bare 401 — never a rendered page.
    if (req.method !== "GET" && req.method !== "HEAD") {
      await ownerLocale();
      return new NextResponse(t("Nepřihlášeno."), { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    if (req.headers.get("rsc") || req.headers.get("next-router-state-tree") || req.nextUrl.searchParams.has("_rsc"))
      return new NextResponse(null, { status: 401, headers: { "Cache-Control": "no-store" } });
    const url = req.nextUrl.clone();
    url.pathname = "/prihlaseni";
    url.search = "";
    const res = NextResponse.redirect(url, 303);
    res.headers.set("Cache-Control", "no-store");
    return res;
  }

  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const https = req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const policy = csp(nonce, https);
  const reqHeaders = new Headers(req.headers);
  reqHeaders.set("x-nonce", nonce);
  reqHeaders.set("Content-Security-Policy", policy);
  const res = NextResponse.next({ request: { headers: reqHeaders } });
  res.headers.set("Content-Security-Policy", policy);
  // media routes (logo, image thumbnails) set their own private cache with an ETag
  if (!path.startsWith("/media/")) res.headers.set("Cache-Control", "private, no-store");

  // Sliding session: a cookie older than 12 h is replaced by a fresh 60-day one with the same epoch — not for what a
  // tab in the background asks by itself (`/novinky`): a page nobody looks at never keeps a login alive.
  const now = Math.floor(Date.now() / 1000);
  if (session && secret && path !== "/novinky" && now - session.i > RENEW_AFTER) {
    res.cookies.set(COOKIE, await signSession(secret, pwHash, session.e, now), cookieOptions);
  }
  return res;
}

// Everything except the build's static files ("/_next/static/…" — with the slash, so "/_next/staticX" is not exempt).
export const config = {
  matcher: ["/((?!_next/static/).*)"],
};
