/**
 * Two languages: every Czech text passed to t() / tn() / tk() in src/ has its English in the dictionary, counted
 * words have the right number of forms, placeholders survive the translation, and Czech is what the code says.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { EN } from "../../src/lib/i18n/en.ts";
import { setLang, t, tn } from "../../src/lib/i18n.ts";

const SRC = resolve(import.meta.dirname, "../../src");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? (p.includes("/i18n/") || p.endsWith("/i18n") ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : [];
});
/** `t("…"`, `tn(x, "…"`, `tk("…"` with a plain string literal (escapes resolved). */
function keys(code: string): { fn: string; key: string }[] {
  const out: { fn: string; key: string }[] = [];
  const re = /(?<![\w.$])(t|tk)\(\s*("(?:[^"\\\n]|\\.)*")|(?<![\w.$])(tn)\(\s*[^,()"]+(?:\([^()]*\))?[^,()"]*,\s*("(?:[^"\\\n]|\\.)*")/g;
  for (const m of code.matchAll(re)) out.push({ fn: m[1] ?? m[3], key: JSON.parse(m[2] ?? m[4]) as string });
  return out;
}
const used = files(SRC).filter((f) => !f.endsWith("/lib/i18n.ts")).flatMap((f) => keys(readFileSync(f, "utf8")).map((k) => ({ ...k, file: f.slice(SRC.length + 1) })));
const places = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("i18n: every text used in src/ is in the English dictionary", () => {
  assert.ok(used.length > 300, `only ${used.length} texts found — the extraction is broken`);
  const missing = [...new Set(used.filter((u) => EN[u.key] === undefined).map((u) => `${u.file}: ${JSON.stringify(u.key)}`))];
  assert.deepEqual(missing, []);
});

test("i18n: placeholders are the same in both languages; counted words have 1–3 Czech and 1–2 English forms", () => {
  const bad: string[] = [];
  for (const [cs, en] of Object.entries(EN)) {
    const counted = used.some((u) => u.fn === "tn" && u.key === cs);
    if (counted) {
      const c = cs.replace(/^[a-z0-9-]+::/, "").split("|"), e = en.split("|");
      if (c.length > 3 || e.length > 2) bad.push(`forms: ${cs} → ${en}`);
      // {n} may be left out of a form ("jeden úkol"); other placeholders must stay
      const rest = (s: string) => places(s).split(",").filter((p) => p && p !== "n").join(",");
      for (const f of e) if (rest(f) !== rest(c[0])) bad.push(`placeholders: ${cs} → ${en}`);
    } else if (places(cs) !== places(en)) bad.push(`placeholders: ${cs} → ${en}`);
    if (!en.trim()) bad.push(`empty: ${cs}`);
  }
  assert.deepEqual(bad, []);
});

test("i18n: Czech is the text in the code, English from the dictionary, an unknown text falls back to Czech", () => {
  try {
    setLang("cs");
    assert.equal(t("Dnes"), "Dnes");
    assert.equal(t("karta::Stav"), "Stav");
    assert.equal(tn(1, "za {n} den|za {n} dny|za {n} dní"), "za 1 den");
    assert.equal(tn(3, "za {n} den|za {n} dny|za {n} dní"), "za 3 dny");
    assert.equal(tn(12, "za {n} den|za {n} dny|za {n} dní"), "za 12 dní");
    setLang("en");
    assert.equal(t("Dnes"), "Today");
    assert.equal(tn(1, "za {n} den|za {n} dny|za {n} dní"), "in 1 day");
    assert.equal(tn(12, "za {n} den|za {n} dny|za {n} dní"), "in 12 days");
    assert.equal(t("tohle ve slovníku není {x}", { x: 5 }), "tohle ve slovníku není 5");
    assert.equal(t("neznamy::Text"), "Text");
  } finally {
    setLang("cs");
  }
});
