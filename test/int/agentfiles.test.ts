/**
 * The connect guide and the client for any agent (`/napojeni`, `/kokpit.py`): public without a session, the repository's
 * own files byte for byte, the right types; everything around them still needs the login.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const repo = (f: string) => readFileSync(new URL(`../../client/${f}`, import.meta.url), "utf8");
const links = (s: string) => s.replace(/\]\(NAPOJENI\.md\)/g, "](napojeni?lang=cs)").replace(/\]\(CONNECT\.md\)/g, "](napojeni?lang=en)");
const get = (path: string, init: RequestInit = {}) => fetch(BASE + path, { redirect: "manual", ...init });

test("GET /kokpit.py without a session: the repository's client, text/x-python, its sha256 as ETag and header", async () => {
  const r = await get("/kokpit.py");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "text/x-python; charset=utf-8");
  const body = await r.text();
  const py = repo("kokpit.py");
  assert.ok(body === py, "the served client differs from client/kokpit.py");
  const sha = createHash("sha256").update(py, "utf8").digest("hex");
  assert.equal(r.headers.get("x-kokpit-client-sha256"), sha);
  assert.equal(r.headers.get("etag"), `"${sha}"`);
  assert.equal(r.headers.get("set-cookie"), null);
  assert.match(r.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.match(r.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  // revalidation is cheap
  const again = await get("/kokpit.py", { headers: { "if-none-match": `"${sha}"` } });
  assert.equal(again.status, 304);
  const head = await get("/kokpit.py", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("x-kokpit-client-sha256"), sha);
});

test("GET /napojeni without a session: the guide as Markdown, Czech or English by ?lang, else the installation's", async () => {
  const cs = await get("/napojeni?lang=cs");
  assert.equal(cs.status, 200);
  assert.equal(cs.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(cs.headers.get("content-language"), "cs");
  const csBody = await cs.text();
  assert.ok(csBody === links(repo("NAPOJENI.md")), "the served Czech guide differs from client/NAPOJENI.md");
  assert.match(csBody, /^## Začni tady/m);
  assert.ok(csBody.includes("](napojeni?lang=en)"));
  const en = await get("/napojeni?lang=en");
  assert.equal(en.status, 200);
  assert.equal(en.headers.get("content-language"), "en");
  const enBody = await en.text();
  assert.ok(enBody === links(repo("CONNECT.md")), "the served English guide differs from client/CONNECT.md");
  assert.match(enBody, /^## Start here/m);
  assert.equal(en.headers.get("set-cookie"), null);
  // no ?lang (or an unknown one): the installation's language
  for (const path of ["/napojeni", "/napojeni?lang=de"]) {
    const d = await get(path);
    assert.equal(d.status, 200, path);
    const lang = d.headers.get("content-language");
    assert.ok(lang === "cs" || lang === "en", String(lang));
    assert.equal(await d.text(), lang === "cs" ? csBody : enBody);
  }
  // nothing of the installation in it
  for (const leak of ["Alfa", process.env.KOKPIT_SESSION_SECRET ?? "--", process.env.DATABASE_URL ?? "--"]) assert.ok(!csBody.includes(leak) && !enBody.includes(leak), leak);
});

test("around the agent files everything still needs the login", async () => {
  for (const path of ["/napojeni/x", "/napojeni.md", "/kokpit.pyc", "/kokpit.py/x", "/client/kokpit.py", "/NAPOJENI.md", "/CONNECT.md", "/.kokpit.json"]) {
    const r = await get(path);
    assert.equal(r.status, 303, path);
    assert.match(r.headers.get("location") ?? "", /\/prihlaseni$/, path);
  }
  // only reading: a POST is refused by the route
  for (const path of ["/napojeni", "/kokpit.py"]) {
    const r = await get(path, { method: "POST", body: "x" });
    assert.notEqual(r.status, 200, path);
  }
});
