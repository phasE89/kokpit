/**
 * The second factor at login (migration 030, src/lib/data/secondFactor.ts): set up with a code, a code is good once,
 * a recovery code is spent once — also when two requests race; wrong codes with the right password are braked, a
 * recovery code is not; an unreadable secret fails closed and can be set up anew; off needs a code.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { KokpitError } from "../../src/lib/errors.ts";
import { codeAt, stepOf } from "../../src/lib/auth/totp.ts";
import {
  CODE_BRAKE, beginSecondFactor, checkLoginCode, codeWaitMs, confirmSecondFactor, disableSecondFactor, forceSecondFactorOff, newRecoveryCodes,
  secondFactorOn, secondFactorState,
} from "../../src/lib/data/secondFactor.ts";

const sql = getSql();
const T0 = Date.now();
/** A moment `k` half-minutes from now: every accepted code needs a newer step than the last one. */
const at = (k: number) => T0 + k * 30_000;
const code = (secret: string, k: number) => codeAt(secret, stepOf(at(k)));
const attempt = async () => String((await sql`insert into login_attempts (ip, ok) values ('10.85.0.1', null) returning id::text`)[0].id);
const refused = async (fn: () => Promise<unknown>, codeName: string) => {
  await assert.rejects(fn, (e: unknown) => e instanceof KokpitError && e.code === codeName, codeName);
};
const epoch = async () => Number((await sql`select session_epoch from settings where id = 1`)[0].session_epoch);
let secret = "";
let recovery: string[] = [];

before(async () => {
  await sql`update settings set totp_secret = null, totp_pending = null, totp_on_at = null, totp_last_step = 0 where id = 1`;
  await sql`delete from second_factor_codes`;
  await sql`delete from login_attempts`;
});
after(async () => {
  await sql`update settings set totp_secret = null, totp_pending = null, totp_on_at = null, totp_last_step = 0 where id = 1`;
  await sql`delete from second_factor_codes`;
  await sql`delete from login_attempts`;
  await sql.end();
});

test("off → a secret shown once → a code from the app turns it on: ten recovery codes, every older session ends", async () => {
  assert.equal(await secondFactorOn(sql), false);
  assert.deepEqual(await secondFactorState(sql), { on: false, since: null, codesLeft: 0, unreadable: false, lastWrongCode: null });
  await refused(() => confirmSecondFactor(sql, "123456", null), "no_pending");
  const b = await beginSecondFactor(sql, "kokpit.example.com");
  secret = b.secret;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(b.uri, `otpauth://totp/Kokpit:kokpit.example.com?secret=${secret}&issuer=Kokpit&algorithm=SHA1&digits=6&period=30`);
  // the secret is not readable in the database, and nothing is on yet
  const [row] = await sql`select totp_secret, totp_pending from settings where id = 1`;
  assert.equal(row.totp_secret, null);
  assert.ok(!String(row.totp_pending).includes(secret));
  assert.equal(await secondFactorOn(sql), false);
  const wrong = code(secret, 0) === "000000" ? "000001" : "000000";
  await refused(() => confirmSecondFactor(sql, wrong, null, at(0)), "wrong_code");
  await refused(() => confirmSecondFactor(sql, "abc", null, at(0)), "wrong_code");
  const e0 = await epoch();
  const r = await confirmSecondFactor(sql, ` ${code(secret, 0).slice(0, 3)} ${code(secret, 0).slice(3)} `, "10.85.0.1", at(0));
  recovery = r.codes;
  assert.equal(r.epoch, e0 + 1);
  assert.equal(await epoch(), e0 + 1);
  assert.equal(recovery.length, 10);
  assert.equal(new Set(recovery).size, 10);
  const st = await secondFactorState(sql);
  assert.deepEqual({ on: st.on, codesLeft: st.codesLeft, unreadable: st.unreadable }, { on: true, codesLeft: 10, unreadable: false });
  assert.ok(st.since);
  assert.equal(await secondFactorOn(sql), true);
  // recovery codes are stored as hashes only
  const stored = (await sql`select code_hash from second_factor_codes`).map((x) => String(x.code_hash));
  assert.equal(stored.length, 10);
  for (const c of recovery) assert.ok(!stored.some((h) => h.includes(c.replace(/-/g, "").toLowerCase())));
  await refused(() => beginSecondFactor(sql, "kokpit.example.com"), "second_factor_on");
  await refused(() => confirmSecondFactor(sql, code(secret, 1), null, at(1)), "second_factor_on");
  const [a] = await sql`select count(*)::int as n from audit_log where action = 'second_factor.on'`;
  assert.ok(a.n >= 1);
});

test("a code is good once; the step before and after count; two requests with one code: one gets in", async () => {
  // the code that turned it on is spent
  assert.equal(await checkLoginCode(sql, code(secret, 0), await attempt(), at(0)), "wrong");
  assert.equal(await checkLoginCode(sql, code(secret, 1), await attempt(), at(1)), "ok");
  assert.equal(await checkLoginCode(sql, code(secret, 1), await attempt(), at(1)), "wrong");
  // typed a step late: the code of step 2 while the clock says 3
  assert.equal(await checkLoginCode(sql, code(secret, 2), await attempt(), at(3)), "ok");
  // … but nothing older than the last one accepted, and nothing two steps away
  assert.equal(await checkLoginCode(sql, code(secret, 1), await attempt(), at(2)), "wrong");
  const far = code(secret, 9);
  if (![4, 5, 6].some((k) => code(secret, k) === far)) assert.equal(await checkLoginCode(sql, far, await attempt(), at(5)), "wrong");
  await sql`insert into login_attempts (ip, ok) values ('10.85.0.1', true)`; // a login went through: the count of wrong codes starts again
  const [a1, a2] = [await attempt(), await attempt()];
  const both = await Promise.all([checkLoginCode(sql, code(secret, 6), a1, at(6)), checkLoginCode(sql, code(secret, 6), a2, at(6))]);
  assert.deepEqual([...both].sort(), ["ok", "wrong"]);
  for (const junk of ["", "12345", "1234567", "abcdef", "x".repeat(60)]) assert.equal(await checkLoginCode(sql, junk, await attempt(), at(7)), "wrong", junk);
  await sql`insert into login_attempts (ip, ok) values ('10.85.0.1', true)`;
});

test("a recovery code gets in once, typed any way; two requests with one code: one gets in", async () => {
  assert.equal(await checkLoginCode(sql, recovery[0].toLowerCase().replace(/-/g, " "), await attempt(), at(7)), "ok");
  assert.equal(await checkLoginCode(sql, recovery[0], await attempt(), at(7)), "wrong");
  const both = await Promise.all([checkLoginCode(sql, recovery[1], await attempt(), at(7)), checkLoginCode(sql, recovery[1], await attempt(), at(7))]);
  assert.deepEqual([...both].sort(), ["ok", "wrong"]);
  assert.equal((await secondFactorState(sql)).codesLeft, 8);
  await sql`insert into login_attempts (ip, ok) values ('10.85.0.1', true)`;
});

test("the brake: after five wrong codes with the right password, codes of the app wait — a recovery code does not", async () => {
  await sql`delete from login_attempts`;
  assert.equal(await codeWaitMs(sql), 0);
  // a code that is not the right one in any step near now (the wrong codes are dated by the database's clock: real time here)
  const wrong = [-2, -1, 0, 1, 2, 3].some((k) => codeAt(secret, stepOf(Date.now()) + k) === "000000") ? "000001" : "000000";
  for (let i = 0; i < CODE_BRAKE.threshold; i++) assert.equal(await checkLoginCode(sql, wrong, await attempt()), "wrong");
  const [f] = await sql`select count(*)::int as n from login_attempts where code_fail`;
  assert.equal(f.n, CODE_BRAKE.threshold);
  const wait = await codeWaitMs(sql);
  assert.ok(wait > 30_000 && wait <= 60_000, String(wait));
  // even the right code now waits, and a refused try is not counted (the wait does not grow by asking)
  await sql`update settings set totp_last_step = 0 where id = 1`; // no step accepted yet stands in the right code's way
  const now = Date.now();
  const right = codeAt(secret, stepOf(now));
  assert.equal(await checkLoginCode(sql, right, await attempt(), now), "locked");
  assert.equal((await sql`select count(*)::int as n from login_attempts where code_fail`)[0].n, CODE_BRAKE.threshold);
  assert.ok((await secondFactorState(sql)).lastWrongCode);
  assert.equal(await checkLoginCode(sql, recovery[2], await attempt()), "ok");
  // it was the brake that refused it: with the wrong codes gone, the same code gets in
  await sql`delete from login_attempts`;
  assert.equal(await checkLoginCode(sql, right, await attempt(), now), "ok");
  // eight at once: checked one by one, so the sixth wrong code never gets a look
  await sql`delete from login_attempts`;
  const many = await Promise.all(Array.from({ length: 8 }, async () => checkLoginCode(sql, wrong, await attempt())));
  assert.equal(many.filter((x) => x === "wrong").length, CODE_BRAKE.threshold);
  assert.equal(many.filter((x) => x === "locked").length, 8 - CODE_BRAKE.threshold);
  // a login that went through starts the count again
  await sql`insert into login_attempts (ip, ok) values ('10.85.0.1', true)`;
  assert.equal(await codeWaitMs(sql), 0);
  await sql`delete from login_attempts`;
});

test("new recovery codes and off need a code; the old codes stop working", async () => {
  await refused(() => newRecoveryCodes(sql, "000000", null, at(30)), "wrong_code");
  const fresh = await newRecoveryCodes(sql, code(secret, 30), null, at(30));
  assert.equal(fresh.length, 10);
  assert.ok(!fresh.some((c) => recovery.includes(c)));
  assert.equal(await checkLoginCode(sql, recovery[5], await attempt(), at(31)), "wrong");
  assert.equal((await secondFactorState(sql)).codesLeft, 10);
  recovery = fresh;
  await sql`delete from login_attempts`;
  await refused(() => disableSecondFactor(sql, "nic", null, at(31)), "wrong_code");
  assert.equal(await secondFactorOn(sql), true);
});

test("another session secret: the stored secret is unreadable — codes of the app fail closed, a recovery code gets in, a new setup goes over it", async () => {
  const real = process.env.KOKPIT_SESSION_SECRET;
  process.env.KOKPIT_SESSION_SECRET = "jine-tajemstvi-".repeat(4);
  try {
    const st = await secondFactorState(sql);
    assert.deepEqual({ on: st.on, unreadable: st.unreadable }, { on: true, unreadable: true });
    assert.equal(await secondFactorOn(sql), true); // still asked at login
    assert.equal(await checkLoginCode(sql, code(secret, 40), await attempt(), at(40)), "wrong");
    assert.equal(await checkLoginCode(sql, recovery[0], await attempt(), at(40)), "ok");
    await sql`delete from login_attempts`;
    const b = await beginSecondFactor(sql, "kokpit.example.com");
    assert.notEqual(b.secret, secret);
    const r = await confirmSecondFactor(sql, codeAt(b.secret, stepOf(at(41))), null, at(41));
    assert.equal(r.codes.length, 10);
    secret = b.secret;
    recovery = r.codes;
    const now = await secondFactorState(sql);
    assert.deepEqual({ on: now.on, unreadable: now.unreadable, codesLeft: now.codesLeft }, { on: true, unreadable: false, codesLeft: 10 });
    assert.equal(await checkLoginCode(sql, codeAt(secret, stepOf(at(42))), await attempt(), at(42)), "ok");
  } finally {
    // back to the real secret: what was set up under the other one is unreadable now — the script is the way out
    process.env.KOKPIT_SESSION_SECRET = real;
  }
  assert.equal((await secondFactorState(sql)).unreadable, true);
  const e0 = await epoch();
  assert.equal(await forceSecondFactorOff(sql), true);
  assert.equal(await forceSecondFactorOff(sql), false);
  assert.equal(await epoch(), e0 + 1);
  assert.deepEqual(await secondFactorState(sql), { on: false, since: null, codesLeft: 0, unreadable: false, lastWrongCode: null });
});

test("off with a code: nothing is asked at login any more, the recovery codes are gone", async () => {
  await sql`delete from login_attempts`;
  const b = await beginSecondFactor(sql, "localhost");
  const r = await confirmSecondFactor(sql, codeAt(b.secret, stepOf(at(50))), null, at(50));
  assert.equal(await secondFactorOn(sql), true);
  const e0 = await epoch();
  await disableSecondFactor(sql, r.codes[3], "10.85.0.1", at(51));
  assert.equal(await secondFactorOn(sql), false);
  assert.equal(await epoch(), e0); // turning it off ends no session
  assert.equal((await sql`select count(*)::int as n from second_factor_codes`)[0].n, 0);
  await disableSecondFactor(sql, "cokoli", null, at(52)); // already off: nothing to do, no error
  assert.ok((await sql`select count(*)::int as n from audit_log where action = 'second_factor.off'`)[0].n >= 2);
});
