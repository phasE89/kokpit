/**
 * Secrets never belong in Kokpit. The guides tell the agent so and the client refuses to send one
 * (client/kokpit.py SECRET_SHAPES); this is the server's half of the same net, for a client that is older or is not
 * ours: a text an agent writes is checked for the shapes of well-known tokens, private keys, a password in a URL and
 * NAME=value of a secret, and a hit is answered 400 `looks_secret` — nothing is stored.
 *
 * Keep the list in step with the client: test/fixtures/secrets.json is run against both. A net for known shapes,
 * not a proof: a password of plain words passes, and so does a picture. Every pattern starts at a fixed text and
 * repeats a bounded number of times, so the time stays linear in the text (the body is up to 2 MB).
 */
import { t } from "./i18n.ts";

const SHAPES: [string, RegExp][] = [
  ["Kokpit token", /\bkk_[A-Za-z0-9_-]{20}/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30})/],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10}/],
  ["private key", /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/],
  ["Google API key", /\bAIza[A-Za-z0-9_-]{35}/],
  ["Stripe key", /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16}/],
  ["GitLab token", /\bglpat-[A-Za-z0-9_-]{20}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}/],
  ["Hugging Face token", /\bhf_[A-Za-z0-9]{30}/],
  ["Telegram bot token", /\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}/],
  ["SendGrid key", /\bSG\.[A-Za-z0-9_-]{16,40}\.[A-Za-z0-9_-]{16}/],
  ["Google OAuth token", /\bya29\.[A-Za-z0-9_-]{20}/],
  ["Vercel Blob token", /\bvercel_blob_rw_[A-Za-z0-9_]{20}/],
];
// Two shapes read in one greedy step each (a pattern that tried every split of a long run would be slow on a text built
// for it): sk-… is a key only with 20 characters in a row without a hyphen (a readable address …/sk-slavia-praha-2026
// has none), a JWT only with its second part.
const SK = /\bsk-([A-Za-z0-9_-]{20,140})/g;
const SK_RUN = /[A-Za-z0-9_]{20}/;
const JWT = /\beyJ[A-Za-z0-9_-]{10,300}(\.eyJ[A-Za-z0-9_-]{10})?/g;
// Shapes that are a secret only with a real value in them (not `$TOKEN`, not `kk_…`, not a call in code).
const BEARER = /\bbearer[ \t]{1,4}([A-Za-z0-9._~+/=-]{20,200})/gi;
const URL_PASSWORD = /:\/\/[^ \t\r\n/:@]{1,200}:([^ \t\r\n/@]{1,200})@([^ \t\r\n/:?#@]{1,255})/g;
const NAMED = /(?:token|secret|password|passwd|heslo|api[_-]?key|private[_-]?key|access[_-]?key|credentials?)(?:_[A-Za-z0-9_]{0,40})?["']?[ \t]{0,4}[:=][ \t]{0,4}["']?([^ \t\r\n"'()<>{}[\]`,;|]{8,200})/gi;
const DATA_URI = /data:[a-z0-9.+/-]{1,60};base64,[A-Za-z0-9+/=]*/gi;
const REFS = ["$", "%", "process.", "os.", "env.", "import.", "secrets.", "config.", "cfg.", "self.", "this.", "settings."];
const WORDS = ["password", "heslo", "pass", "pwd", "secret", "token", "changeme", "example", "user", "username"];
const LOCAL = ["localhost", "127.0.0.1"];

const refers = (low: string) => REFS.some((r) => low.startsWith(r));
const shortened = (v: string) => v.includes("…") || v.includes("...") || v.includes("***");

/** A value that could be a secret itself: letters and digits, not a reference and not a shortened or masked example. */
function real(v: string): boolean {
  const low = v.toLowerCase();
  if (!/[A-Za-z]/.test(v) || !/[0-9]/.test(v)) return false;
  return !(refers(low) || shortened(v) || low.includes("xxxx"));
}

/** The kind of secret the text seems to hold, or null. */
export function secretKind(text: string): string | null {
  if (text.length < 8) return null;
  const s = text.replace(DATA_URI, ""); // pictures inside an item: base64, never a token
  for (const [kind, rx] of SHAPES) if (rx.test(s)) return kind;
  for (const m of s.matchAll(SK)) if (SK_RUN.test(m[1])) return "API key sk-…";
  for (const m of s.matchAll(JWT)) if (m[1]) return "JWT";
  for (const m of s.matchAll(BEARER)) if (real(m[1])) return "Bearer token";
  for (const m of s.matchAll(URL_PASSWORD)) {
    const low = m[1].toLowerCase();
    const masked = refers(low) || shortened(m[1]) || low.replace(/[x*]/g, "") === "" || WORDS.includes(low);
    if (!masked && !LOCAL.includes(m[2].toLowerCase())) return t("heslo v adrese");
  }
  for (const m of s.matchAll(NAMED)) {
    // `token = make_token2(` is code, not a value
    if (s[m.index + m[0].length] !== "(" && real(m[1])) return t("NÁZEV=hodnota");
  }
  return null;
}

export type SecretHit = { path: string; kind: string };

/** Where the first text of a JSON value that seems to hold a secret is, and its kind; or null. */
export function secretIn(value: unknown, path = ""): SecretHit | null {
  if (typeof value === "string") {
    const kind = secretKind(value);
    return kind ? { path: path || "text", kind } : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = secretIn(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const where = path ? `${path}.${k}` : k;
      const kind = secretKind(k);
      const hit = kind ? { path: where, kind } : secretIn(v, where);
      if (hit) return hit;
    }
  }
  return null;
}
