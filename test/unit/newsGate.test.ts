/**
 * The visible page's polls (src/lib/newsGate.ts): the database only when the news string moved, at least every SAFE_MS,
 * and always when the server does not let the page rest or the question fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { askNews, newsGate, resetNews, SAFE_MS } from "../../src/lib/newsGate.ts";

type Answer = { stamp: unknown; gate?: unknown } | "fail" | "html";
let answer: Answer = { stamp: "a|1", gate: true };
let asked = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string) => {
  assert.equal(url, "/novinky");
  asked++;
  if (answer === "fail") throw new Error("offline");
  if (answer === "html") return new Response("<html>", { status: 200, headers: { "content-type": "text/html" } });
  return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; });

let now = 1_000_000;
const clock = () => now;
const fresh = () => { resetNews(); now += 10_000; };

test("first poll reads; the same string again does not, a new one does", async () => {
  fresh();
  answer = { stamp: "a|1", gate: true };
  const g = newsGate(SAFE_MS, clock);
  assert.equal(await g.due(), true);
  g.done();
  fresh();
  assert.equal(await g.due(), false);
  fresh();
  answer = { stamp: "a|2", gate: true };
  assert.equal(await g.due(), true);
  g.done();
  fresh();
  assert.equal(await g.due(), false);
});

test("a read that failed (no done) is tried again on the next poll", async () => {
  fresh();
  answer = { stamp: "b|1", gate: true };
  const g = newsGate(SAFE_MS, clock);
  assert.equal(await g.due(), true);
  g.done();
  fresh();
  answer = { stamp: "b|2", gate: true };
  assert.equal(await g.due(), true); // read fails: no done()
  fresh();
  assert.equal(await g.due(), true);
});

test("at least every SAFE_MS even when nothing moved", async () => {
  fresh();
  answer = { stamp: "c|1", gate: true };
  const g = newsGate(SAFE_MS, clock);
  assert.equal(await g.due(), true);
  g.done();
  now += SAFE_MS - 20_000;
  resetNews();
  assert.equal(await g.due(), false);
  now += 20_000;
  resetNews();
  assert.equal(await g.due(), true);
});

test("no gate from the server, no cache, a failed or odd answer: every poll reads", async () => {
  for (const a of [{ stamp: "d|1", gate: false }, { stamp: "d|1" }, { stamp: null, gate: true }, "fail", "html", { stamp: 5, gate: true }] as Answer[]) {
    fresh();
    answer = a;
    const g = newsGate(SAFE_MS, clock);
    assert.equal(await g.due(), true, JSON.stringify(a));
    g.done();
    fresh();
    assert.equal(await g.due(), true, JSON.stringify(a));
  }
});

test("polls of one moment share one question", async () => {
  resetNews();
  answer = { stamp: "e|1", gate: true };
  const before = asked;
  await Promise.all([askNews(now), askNews(now + 500), askNews(now + 1_900)]);
  assert.equal(asked - before, 1);
  await askNews(now + 2_100);
  assert.equal(asked - before, 2);
});

test("a string taken before a read that missed a write: the write's new string reads again", async () => {
  fresh();
  answer = { stamp: "f|1", gate: true };
  const g = newsGate(SAFE_MS, clock);
  assert.equal(await g.due(), true);
  answer = { stamp: "f|2", gate: true }; // written while the read ran
  g.done();
  fresh();
  assert.equal(await g.due(), true);
});
