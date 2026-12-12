import { test } from "node:test";
import assert from "node:assert/strict";
import { safeHref, safeImageSrc, safePath, safeColor } from "../../src/lib/safe.ts";
import { hashPassword, parseHash, verifyPassword } from "../../src/lib/auth/password.ts";
import { signDevice, signSession, verifyDevice, verifySession, MAX_AGE, DEVICE_MAX_AGE } from "../../src/lib/auth/session.ts";
import { IP_BRAKE, globalDelayMs, waitMs } from "../../src/lib/auth/limits.ts";

test("safe links: own paths and https only", () => {
  assert.equal(safePath("/sprava?tab=x#a"), "/sprava?tab=x#a");
  for (const bad of ["//evil.com", "/\\evil.com", "/\\/evil.com", "/a b", "/a\u0000", "https://x.cz", "javascript:alert(1)", "", null, 5])
    assert.equal(safePath(bad), null, String(bad));
  assert.equal(safeHref("https://vyletnik.example/sprava"), "https://vyletnik.example/sprava");
  for (const bad of ["http://vyletnik.example", "javascript:alert(1)", "https://user:pw@x.cz", "https://localhost", "https://x.cz/\"><script>", "data:text/html,x", "//evil.com", "/\\evil.com"])
    assert.equal(safeHref(bad), null, bad);
  assert.equal(safeColor("#0c2340"), "#0C2340");
  assert.equal(safeColor("red"), null);
});

test("safe images: raster data URI ≤ 40 kB", () => {
  const ok = `data:image/jpeg;base64,${Buffer.alloc(40 * 1024).toString("base64")}`;
  const big = `data:image/jpeg;base64,${Buffer.alloc(40 * 1024 + 1).toString("base64")}`;
  assert.equal(safeImageSrc(ok), ok);
  assert.equal(safeImageSrc(big), null);
  assert.equal(safeImageSrc("data:image/svg+xml;base64,PHN2Zz4="), null);
  assert.equal(safeImageSrc("https://example.com/a.png"), null);
  assert.equal(safeImageSrc("data:image/png;base64,<script>"), null);
});

test("password hash: format, verify, constant-time path, bad formats fail closed", async () => {
  const h = await hashPassword("správné heslo 2026");
  assert.match(h, /^scrypt:32768:8:1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
  assert.ok(!h.includes("$"));
  assert.equal(await verifyPassword("správné heslo 2026", h), true);
  assert.equal(await verifyPassword("spravne heslo 2026", h), false);
  assert.equal(await verifyPassword("správné heslo 2026", undefined), false);
  assert.equal(await verifyPassword("x", "scrypt:1024:8:1:AAAAAAAAAAAAAAAAAAAAAA:" + "A".repeat(43)), false);
  assert.equal(parseHash("bcrypt$2b$..."), null);
  await assert.rejects(hashPassword("krátké"));
  // NFC: the same password typed with a combining caron verifies
  const h2 = await hashPassword("heslo-žluťoučký-1");
  assert.equal(await verifyPassword("heslo-žluťoučký-1".normalize("NFD"), h2), true);
});

test("session cookie: sign, verify, tamper, expiry, wrong secret, new password", async () => {
  const secret = "x".repeat(40);
  const pw = "scrypt:32768:8:1:AAAA:BBBB";
  const now = 1_800_000_000;
  const t = await signSession(secret, pw, 3, now);
  const p = await verifySession(secret, pw, t, now + 10);
  assert.equal(p?.e, 3);
  assert.equal(p?.x, now + MAX_AGE);
  assert.equal(await verifySession(secret, pw, t, now + MAX_AGE + 1), null);
  assert.equal(await verifySession("y".repeat(40), pw, t, now), null);
  assert.equal(await verifySession("short", pw, t, now), null);
  // a new password hash invalidates every cookie
  assert.equal(await verifySession(secret, "scrypt:32768:8:1:AAAA:CCCC", t, now), null);
  assert.equal(await verifySession(secret, undefined, t, now), null);
  const [body, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ v: 1, e: 99, i: now, x: now + MAX_AGE })).toString("base64url");
  assert.equal(await verifySession(secret, pw, `${forged}.${sig}`, now), null);
  assert.equal(await verifySession(secret, pw, `${body}.${sig.slice(0, -2)}AA`, now), null);
  assert.equal(await verifySession(secret, pw, "garbage", now), null);
  assert.equal(await verifySession(secret, pw, undefined, now), null);
  await assert.rejects(signSession("short", pw, 1, now));
});

test("device cookie: own signing context, 400 days", async () => {
  const secret = "x".repeat(40);
  const pw = "scrypt:32768:8:1:AAAA:BBBB";
  const now = 1_800_000_000;
  const d = await signDevice(secret, pw, 2, now);
  assert.equal((await verifyDevice(secret, pw, d, now + DEVICE_MAX_AGE - 10))?.e, 2);
  assert.equal(await verifyDevice(secret, pw, d, now + DEVICE_MAX_AGE + 1), null);
  // a session cookie is not a device cookie and vice versa
  assert.equal(await verifyDevice(secret, pw, await signSession(secret, pw, 2, now), now), null);
  assert.equal(await verifySession(secret, pw, d, now), null);
  assert.equal(await verifyDevice(secret, "jiné heslo", d, now), null);
});

test("login brake: 5 per IP within 15 min, doubling wait; global only slows down", () => {
  const now = Date.parse("2026-11-27T10:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  assert.equal(waitMs([ago(1), ago(2), ago(3), ago(4)], now, IP_BRAKE), 0);
  const five = [ago(0.5), ago(2), ago(3), ago(4), ago(5)];
  assert.ok(waitMs(five, now, IP_BRAKE) > 0 && waitMs(five, now, IP_BRAKE) <= 60_000);
  // waiting is counted from the newest failure; after it, allowed again
  assert.equal(waitMs(five, now + 61_000, IP_BRAKE), 0);
  // growing: 7 failures → 4 minutes
  const seven = [ago(0), ago(1), ago(2), ago(3), ago(4), ago(5), ago(6)];
  assert.equal(waitMs(seven, now, IP_BRAKE), 4 * 60_000);
  // old failures outside 15 min do not lock by themselves (fewer than 15 a day)
  assert.equal(waitMs([ago(20), ago(21), ago(22), ago(23), ago(24)], now, IP_BRAKE), 0);
  // 15 a day lock even when spread out
  const spread = Array.from({ length: 15 }, (_, k) => ago(30 + k * 60));
  assert.equal(waitMs(spread, now, IP_BRAKE), 30 * 60_000);
  assert.equal(waitMs(Array.from({ length: 30 }, (_, k) => ago(k * 0.2)), now, IP_BRAKE), 60 * 60_000);
  // global: only a delay before checking, never a lock-out; at most 30 s
  assert.deepEqual([19, 20, 21, 25, 40, 500].map(globalDelayMs), [0, 1000, 2000, 30_000, 30_000, 30_000]);
});
