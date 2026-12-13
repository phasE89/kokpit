import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { secretIn, secretKind } from "../../src/lib/secrets.ts";
import { setLang } from "../../src/lib/i18n.ts";

type Sample = { kind?: string; parts: string[] };
const samples = JSON.parse(readFileSync(new URL("../fixtures/secrets.json", import.meta.url), "utf8")) as { hit: Sample[]; miss: Sample[] };

test("the shapes of secrets: every sample the client stops, the server stops too", () => {
  for (const s of samples.hit) assert.equal(secretKind(s.parts.join("")), s.kind, s.parts[0]);
});

test("what only looks like one passes: shortened examples, references, hashes, ids, paths, pictures", () => {
  for (const s of samples.miss) assert.equal(secretKind(s.parts.join("")), null, s.parts[0]);
});

test("the answer says where in the body and what kind, in the owner's language", () => {
  const token = ["kk", "_", "aB3".repeat(10)].join("");
  assert.deepEqual(secretIn({ text: "ok", mail: { text: ["a", `x ${token}`] } }), { path: "mail.text[1]", kind: "Kokpit token" });
  assert.deepEqual(secretIn([{ key: "a", body: { value: `psw ${token}` } }]), { path: "[0].body.value", kind: "Kokpit token" });
  assert.deepEqual(secretIn({ [`DB_PASSWORD=${"hunter2"}hunter`]: 1 }), { path: "DB_PASSWORD=hunter2hunter", kind: "NÁZEV=hodnota" });
  assert.equal(secretIn({ text: "nic tajného", n: 3, ok: true, nic: null }), null);
  assert.equal(secretIn("krátké"), null);
  setLang("en");
  try {
    assert.equal(secretKind(["DB_PASSWORD=", "hunter2hunter"].join("")), "NAME=value");
    assert.equal(secretKind(["postgres://app:", "Xy7pqr9zzQ", "@db.example.com/app"].join("")), "password in a URL");
  } finally {
    setLang("cs");
  }
});

test("a text built to make the patterns work hard is still checked quickly (2 MB)", () => {
  for (const unit of ["eyJ-", "token_", "://a:", "bearer x", "SG.aaaaaaaaaaaaaaaa", "kk_-", "sk-", "sk-" + "a".repeat(17) + "-", "a".repeat(64) + " "]) {
    const text = unit.repeat(Math.ceil(2_000_000 / unit.length));
    const start = performance.now();
    secretKind(text);
    assert.ok(performance.now() - start < 3000, `${unit}: ${Math.round(performance.now() - start)} ms`);
  }
});
