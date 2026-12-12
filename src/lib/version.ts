/**
 * A page that stays open across a deployment (the phone's home-screen app is rarely closed) keeps running the old
 * build. The page knows its own build (`process.env.KOKPIT_BUILD`, inlined at build time) and asks `/verze` for the
 * served one when it is hidden, when it comes back, on the 2-minute tick and on „Obnovit“. A difference reloads the
 * page by itself when nobody is in the middle of something; otherwise a quiet bar offers „Načíst“.
 */

/** Why the served build was asked for. */
export type VersionReason = "hidden" | "return" | "tick" | "button";

export type VersionVerdict =
  /** the served build is unknown (offline, signed out, no build id) — do nothing */
  | "unknown"
  /** the page is the served build */
  | "same"
  /** reload now */
  | "reload"
  /** show the bar „Je tu nová verze · Načíst“ and wait for a tap */
  | "bar";

export type VersionInput = {
  /** this page's build */
  mine: string;
  /** the served build, null when it could not be read */
  served: string | null;
  reason: VersionReason;
  /** something is being written or an overlay is open (`isBusy()`) */
  busy: boolean;
  /** something on the page would be lost by a reload (images attached to a message, a project form, the token shown once, a write under way) */
  unsaved: boolean;
  /** the served build this tab already reloaded for once (session storage), null if none; undefined = no storage */
  reloadedFor: string | null | undefined;
};

const BUILD_RE = /^[a-z0-9]{1,40}$/;

export function versionVerdict({ mine, served, reason, busy, unsaved, reloadedFor }: VersionInput): VersionVerdict {
  if (!served || !BUILD_RE.test(served) || !mine || mine === "dev") return "unknown";
  if (served === mine) return "same";
  // Already reloaded for exactly this build and still old (a cache, a half-finished rollout): never loop — just offer it.
  if (reloadedFor === served) return "bar";
  if (unsaved) return "bar";
  if (reason === "button") return "reload";
  // Without session storage a reload could not be remembered, so it is never automatic.
  if ((reason === "hidden" || reason === "return") && !busy && reloadedFor !== undefined) return "reload";
  return "bar";
}

/** Body of `/verze`: `{ "build": "<12 hex>" }`; anything else (a login page after the session ended) is unknown. */
export function parseServedBuild(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = (body as { build?: unknown }).build;
  return typeof b === "string" && BUILD_RE.test(b) ? b : null;
}

const RELOAD_KEY = "kokpit-verze-nacteno";

/** The build this tab last reloaded for (session storage survives `location.reload()`); undefined = no storage. */
export function readReloadedFor(): string | null | undefined {
  try { return window.sessionStorage.getItem(RELOAD_KEY); } catch { return undefined; }
}

export function writeReloadedFor(build: string | null): void {
  try {
    if (build) window.sessionStorage.setItem(RELOAD_KEY, build); else window.sessionStorage.removeItem(RELOAD_KEY);
  } catch { /* no storage: readReloadedFor() says so and nothing reloads by itself */ }
}
