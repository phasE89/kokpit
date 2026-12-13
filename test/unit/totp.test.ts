import test from "node:test";
import assert from "node:assert/strict";
import { base32, cleanCode, cleanRecovery, codeAt, fromBase32, matchStep, newRecoveryCode, newSecret, otpauthUri, recoveryHash, seal, stepOf, unseal } from "../../src/lib/auth/totp.ts";

// RFC 6238, appendix B (SHA-1): the secret is the ASCII text 12345678901234567890
const RFC = base32(new TextEncoder().encode("12345678901234567890"));
const SESSION = "s".repeat(40);

test("base32 there and back; a text that is not base32 is refused", () => {
  assert.equal(RFC, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32(new TextEncoder().encode("foobar")), "MZXW6YTBOI");
  assert.deepEqual(fromBase32("mzxw 6ytb-oi"), new TextEncoder().encode("foobar"));
  assert.equal(fromBase32("MZXW1"), null);
  assert.equal(fromBase32(""), null);
  for (let i = 0; i < 20; i++) {
    const s = newSecret();
    assert.match(s, /^[A-Z2-7]{32}$/);
    assert.equal(base32(fromBase32(s)!), s);
  }
});

test("the codes of RFC 6238", () => {
  const vectors: [number, string][] = [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]];
  for (const [sec, code] of vectors) assert.equal(codeAt(RFC, stepOf(sec * 1000)), code, String(sec));
});

test("a typed code matches now, the step before and the step after — nothing further", () => {
  const now = 1_800_000_000_000;
  const step = stepOf(now);
  for (const d of [-1, 0, 1]) assert.equal(matchStep(RFC, codeAt(RFC, step + d), now), step + d);
  for (const d of [-2, 2, 40]) {
    const code = codeAt(RFC, step + d);
    if (![-1, 0, 1].some((x) => codeAt(RFC, step + x) === code)) assert.equal(matchStep(RFC, code, now), null, String(d));
  }
  assert.equal(matchStep(RFC, "12345", now), null);
  assert.equal(cleanCode(" 123 456 "), "123456");
  for (const bad of ["12345", "1234567", "12345a", "", null, 123456, "１２３４５６"]) assert.equal(cleanCode(bad), null, String(bad));
});

test("the secret at rest: only the same session secret reads it; a damaged value reads as nothing", () => {
  const stored = seal(RFC, SESSION);
  assert.match(stored, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
  assert.ok(!stored.includes(RFC));
  assert.notEqual(seal(RFC, SESSION), stored); // a fresh nonce every time
  assert.equal(unseal(stored, SESSION), RFC);
  assert.equal(unseal(stored, "x".repeat(40)), null);
  assert.equal(unseal(stored.slice(0, -2) + (stored.endsWith("AA") ? "BB" : "AA"), SESSION), null);
  for (const bad of [null, undefined, "", "v1.x.y", RFC]) assert.equal(unseal(bad, SESSION), null);
  assert.equal(unseal(stored, undefined), null);
  assert.throws(() => seal(RFC, "short"));
});

test("recovery codes: 80 random bits, typed any way, stored as a hash", () => {
  const codes = Array.from({ length: 50 }, newRecoveryCode);
  assert.equal(new Set(codes).size, 50);
  for (const c of codes) assert.match(c, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  const c = codes[0];
  assert.equal(cleanRecovery(c.toLowerCase().replace(/-/g, " ")), c.replace(/-/g, ""));
  for (const bad of ["123456", c + "A", c.slice(1), "", null]) assert.equal(cleanRecovery(bad), null, String(bad));
  assert.match(recoveryHash(cleanRecovery(c)!), /^[0-9a-f]{64}$/);
  assert.notEqual(recoveryHash(cleanRecovery(c)!), recoveryHash(cleanRecovery(codes[1])!));
});

test("what the app is given names Kokpit and the address, and nothing else of the address", () => {
  assert.equal(otpauthUri(RFC, "kokpit.example.com"), `otpauth://totp/Kokpit:kokpit.example.com?secret=${RFC}&issuer=Kokpit&algorithm=SHA1&digits=6&period=30`);
  assert.equal(otpauthUri(RFC, "a b?c=d&e#f/g:1"), `otpauth://totp/Kokpit:abcdefg1?secret=${RFC}&issuer=Kokpit&algorithm=SHA1&digits=6&period=30`);
});
