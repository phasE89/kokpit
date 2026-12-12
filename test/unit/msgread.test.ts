import { test } from "node:test";
import assert from "node:assert/strict";
import { FAST_FOR_MS, FAST_MS, openMine, readLabel, readMark, waitsFresh, withSeen } from "../../src/lib/msgread.ts";
import type { Item } from "../../src/lib/model.ts";
import { CLAUDE, agentVars } from "../../src/lib/agent.ts";

const msg = (id: string, createdBy: "martin" | "claude", status: "open" | "done", doneAt: string | null = null) =>
  ({ id, kind: "msg", createdBy, status, doneAt, createdAt: "2026-12-09T11:40:00.000000Z" }) as unknown as Item;

test("read mark: only Martin's messages; waiting, waiting with the session not running, read with its time", () => {
  assert.equal(readMark(msg("a", "claude", "done"), false), null);
  assert.deepEqual(readMark(msg("a", "martin", "open"), false), { state: "waiting" });
  assert.deepEqual(readMark(msg("a", "martin", "open"), true), { state: "asleep" });
  assert.deepEqual(readMark(msg("a", "martin", "done", "2026-12-09T11:51:00Z"), true), { state: "read", at: "2026-12-09T11:51:00Z" });
});

test("read label: the Prague time; another day than written adds the day; no time = just the words", () => {
  const created = "2026-12-09T11:40:00Z";
  const a = agentVars(CLAUDE);
  assert.equal(readLabel("2026-12-09T11:51:00Z", created, "2026-12-09", a), "Claude přečetl 12:51");
  assert.equal(readLabel("2026-12-10T08:05:00Z", created, "2026-12-10", a), "Claude přečetl čt 10. 12. 9:05");
  assert.equal(readLabel(null, created, "2026-12-09", a), "Claude přečetl");
  assert.equal(readLabel("nonsense", created, "2026-12-09", a), "Claude přečetl");
  assert.equal(readLabel(null, created, "2026-12-09", agentVars({ kind: "named", name: "Codex" })), "Codex přečetl");
  assert.equal(readLabel(null, created, "2026-12-09", agentVars({ kind: "generic" })), "Agent přečetl");
});

test("the poll's answer marks waiting ones read; nothing new = the same array; the ids asked about", () => {
  const list = [msg("a", "martin", "open"), msg("b", "claude", "done", "x"), msg("c", "martin", "open"), msg("d", "martin", "done", "y")];
  assert.deepEqual(openMine(list), ["a", "c"]);
  assert.equal(withSeen(list, []), list);
  assert.equal(withSeen(list, [{ id: "zz", at: "t" }, { id: "b", at: "t" }, { id: "d", at: "t" }]), list);
  const next = withSeen(list, [{ id: "c", at: "2026-12-09T11:51:00Z" }]);
  assert.notEqual(next, list);
  assert.equal(next[0], list[0]);
  assert.deepEqual([next[2].status, next[2].doneAt], ["done", "2026-12-09T11:51:00Z"]);
  assert.equal(list[2].status, "open"); // the old list is left as it was
  assert.deepEqual(openMine(next), ["a"]);
});

test("the thumb comes as soon as the message is read; an answer at once takes its place, a later one leaves it", () => {
  const m = msg("a", "martin", "done", "2026-12-09T11:51:00Z");
  // just read, no answer yet: the thumb, at once (it used to wait 45 s — the owner saw nothing for a minute)
  assert.deepEqual(readMark(m, false, { replyAt: null }), { state: "read", at: "2026-12-09T11:51:00Z" });
  // answered within 45 s of the reading: the answer says it, no thumb
  assert.deepEqual(readMark(m, false, { replyAt: "2026-12-09T11:51:30Z" }), { state: "quiet" });
  assert.deepEqual(readMark(m, false, { replyAt: "2026-12-09T11:51:45Z" }), { state: "quiet" });
  // answered later: the thumb stays
  assert.deepEqual(readMark(m, false, { replyAt: "2026-12-09T11:51:46Z" }), { state: "read", at: "2026-12-09T11:51:00Z" });
  assert.deepEqual(readMark(m, false, { replyAt: "2026-12-09T11:55:00Z" }), { state: "read", at: "2026-12-09T11:51:00Z" });
});

test("quick asking for the 👍: only while a message of Martin's written a moment ago still waits", () => {
  const at = Date.parse("2026-12-09T11:40:00Z");
  const mine = msg("a", "martin", "open");
  assert.equal(waitsFresh([mine], at + 2_000), true);
  assert.equal(waitsFresh([mine], at + FAST_FOR_MS - 1), true);
  assert.equal(waitsFresh([mine], at + FAST_FOR_MS), false); // long unread: the slow question is enough
  assert.equal(waitsFresh([mine], at - 5_000), true); // the server's clock a little ahead of this one
  assert.equal(waitsFresh([mine], at - 3_600_000), false);
  assert.equal(waitsFresh([msg("a", "martin", "done", "2026-12-09T11:40:05Z")], at + 6_000), false); // read: the thumb is there
  assert.equal(waitsFresh([msg("c", "claude", "open")], at + 2_000), false);
  assert.equal(waitsFresh([], at), false);
  assert.ok(FAST_MS <= 5_000 && FAST_FOR_MS <= 120_000); // a few questions a minute for a short while, never a flood
});
