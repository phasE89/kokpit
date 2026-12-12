import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItem, validateMessage } from "../../src/lib/validate.ts";

const A = "11111111-2222-3333-4444-555555555555";
const paths = (r: { errors: { path: string }[] }) => r.errors.map((e) => e.path);

test("message: shape, limits, no HTML fields, quick replies", () => {
  const ok = validateMessage({ text: "Ahoj\n\n- a\n- **b**", obrazky: [{ popis: "", asset: A }], odkaz: { label: "Web", href: "https://vyletnik.example" },
    souvisi: "s-pripominky", odpovedi: ["Ano", "Ne", "Ano"] });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.body?.odpovedi, ["Ano", "Ne"]);
  assert.deepEqual(paths(validateMessage({})), ["text"]);
  assert.deepEqual(paths(validateMessage({ text: "x".repeat(4001) })), ["text"]);
  assert.deepEqual(paths(validateMessage({ text: "a", html: "<b>" })), ["html"]);
  assert.deepEqual(paths(validateMessage({ text: "a", odkaz: { href: "javascript:alert(1)" } })), ["odkaz.href"]);
  assert.deepEqual(paths(validateMessage({ text: "a", odpovedi: ["1", "2", "3", "4", "5"] })), ["odpovedi"]);
  assert.deepEqual(paths(validateMessage({ text: "a", odpovedi: ["x".repeat(41)] })), ["odpovedi[0]"]);
  assert.deepEqual(paths(validateMessage({ text: "a", obrazky: [{ src: "data:image/png;base64,AAAA" }] })), ["obrazky[0]"]);
  assert.deepEqual(paths(validateMessage({ text: "a", souvisi: "ne platný klíč" })), ["souvisi"]);
  // a message is never written through PUT /items
  assert.deepEqual(paths(validateItem({ key: "m", kind: "msg", title: "x" }, [], "2026-11-30")), ["items[0].kind"]);
});

test("message: odpoved_na is a message id (lowered), anything else 400 with its path", async () => {
  const { MSG_ID_RE } = await import("../../src/lib/msgreply.ts");
  const ok = validateMessage({ text: "Hotovo.", odpoved_na: A.toUpperCase() });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.body?.odpoved_na, A);
  assert.equal(validateMessage({ text: "a", odpoved_na: null }).body?.odpoved_na, undefined);
  assert.equal(validateMessage({ text: "a", odpoved_na: "" }).body?.odpoved_na, undefined);
  for (const bad of ["x", 42, A + "0", "11111111-2222-3333-4444-55555555555g", "11111111222233334444555555555555", "../" + A, { id: A }, [A]]) {
    assert.deepEqual(paths(validateMessage({ text: "a", odpoved_na: bad })), ["odpoved_na"], String(bad));
  }
  assert.ok(MSG_ID_RE.test(A));
});

test("reply snippet: first lines as one plain line, Markdown out, ≤ 140 with an ellipsis, images as a word", async () => {
  const { replySnippet, asPreview, SNIPPET_MAX } = await import("../../src/lib/msgreply.ts");
  const { setLang } = await import("../../src/lib/i18n.ts");
  setLang("cs");
  assert.equal(replySnippet("Ahoj Martine.\n\n- **jedna**\n- dvě\n1. tři"), "Ahoj Martine. jedna dvě tři");
  assert.equal(replySnippet("  \u0007Zkus‮to  \n"), "Zkusto");
  const long = "slovo ".repeat(60).trim();
  const s = replySnippet(long);
  assert.ok(s.length <= SNIPPET_MAX && s.endsWith("…") && !s.endsWith(" …"), s);
  assert.ok(s.startsWith("slovo slovo"));
  // one long word (an address) is cut too, never wider than the limit
  const url = replySnippet("https://example.com/" + "a".repeat(300));
  assert.equal(url.length, SNIPPET_MAX);
  assert.ok(url.endsWith("…"));
  assert.equal(replySnippet("", 1), "Obrázek");
  assert.equal(replySnippet("", 3), "3 obrázky");
  assert.equal(replySnippet("Popis", 2), "Popis");
  assert.equal(replySnippet(null), "Zpráva");
  setLang("en");
  assert.equal(replySnippet("", 2), "2 images");
  assert.equal(replySnippet("", 1), "Image");
  setLang("cs");
  // a preview from the server or the device's storage is read field by field
  assert.deepEqual(asPreview({ id: A.toUpperCase(), created_by: "claude", text: "Ano\nne" }), { id: A, created_by: "claude", text: "Ano ne" });
  assert.deepEqual(asPreview({ id: A, created_by: null, text: null }), { id: A, created_by: null, text: null });
  assert.deepEqual(asPreview({ id: A, created_by: "eve", text: "x" }), { id: A, created_by: null, text: null });
  assert.equal(asPreview({ id: "x", created_by: "martin", text: "x" }), null);
  assert.equal(asPreview("x"), null);
  assert.equal(asPreview(null), null);
  assert.ok((asPreview({ id: A, created_by: "martin", text: "y".repeat(5000) })?.text ?? "").length <= SNIPPET_MAX + 1);
});
