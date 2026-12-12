/**
 * What a session may put into a page: links of tiles/projects and images of decisions. Everything else is dropped.
 */

/**
 * Own path: starts with exactly one "/", no backslash, no "//", no control characters, no scheme. Returns the path
 * or null. `/\evil.com` and `//evil.com` are refused (browsers treat both as protocol-relative).
 */
export function safePath(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s.startsWith("/") || s.startsWith("//")) return null;
  if (/[\\\u0000-\u001F\u007F\s]/.test(s)) return null;
  if (s.length > 500) return null;
  try {
    const u = new URL(s, "https://kokpit.invalid");
    if (u.origin !== "https://kokpit.invalid") return null;
    return u.pathname + u.search + u.hash;
  } catch {
    return null;
  }
}

/** Link of a tile or project: own path (see safePath) or an absolute `https://` URL without credentials. */
export function safeHref(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.startsWith("/")) return safePath(s);
  if (!/^https:\/\/[^\s"'<>\\`]+$/i.test(s) || s.length > 1000) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Only an absolute `https://` link (opens in a new tab): Jira and PR links of a ticket. */
export function safeHttps(v: unknown): string | null {
  if (typeof v !== "string" || !/^https:\/\//i.test(v.trim()) || v.length > 500) return null;
  return safeHref(v);
}

/** Maximum decoded size of one decision image and their count. */
export const IMAGE_MAX_BYTES = 40 * 1024;
export const IMAGE_MAX_COUNT = 2;

/**
 * Image only as a data URI of a raster image (png, jpeg, webp, gif) at most 40 kB. No `https://` — an image from
 * a foreign server would reveal Martin's IP address; no SVG (scripts).
 */
export function safeImageSrc(src: unknown): string | null {
  if (typeof src !== "string") return null;
  const s = src.trim();
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  if (!m) return null;
  const b64 = m[2];
  const bytes = Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
  return bytes > 0 && bytes <= IMAGE_MAX_BYTES ? s : null;
}

/** Hex colour `#RRGGBB` or null. */
export function safeColor(v: unknown): string | null {
  return typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v.trim()) ? v.trim().toUpperCase() : null;
}
