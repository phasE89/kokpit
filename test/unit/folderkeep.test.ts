import { test } from "node:test";
import assert from "node:assert/strict";
import { KEEP_MS, PICKING_MS, keptUsable, pickingInterrupted } from "../../src/lib/folderkeep.ts";

const now = Date.parse("2026-12-09T12:00:00Z");
const dir = { kind: "directory", name: "Zahrada" };

test("folder kept: a directory handle kept less than 15 minutes ago is used", () => {
  assert.equal(keptUsable({ handle: dir, permits: false, at: now - 1_000 }, now), true);
  assert.equal(keptUsable({ handle: dir, at: now - KEEP_MS + 1 }, now), true);
});

test("folder kept: too old, from the future, or not a directory is ignored", () => {
  assert.equal(keptUsable({ handle: dir, at: now - KEEP_MS }, now), false);
  assert.equal(keptUsable({ handle: dir, at: now + 5 * 60_000 }, now), false);
  assert.equal(keptUsable({ handle: { kind: "file", name: "a.txt" }, at: now }, now), false);
  assert.equal(keptUsable({ handle: { kind: "directory" }, at: now }, now), false);
  assert.equal(keptUsable({ handle: dir, at: String(now) }, now), false);
  assert.equal(keptUsable({ handle: null, at: now }, now), false);
  assert.equal(keptUsable(undefined, now), false);
  assert.equal(keptUsable("Zahrada", now), false);
});

test("folder window open across a reload: only a recent, readable mark counts", () => {
  assert.equal(pickingInterrupted(String(now - 30_000), now), true);
  assert.equal(pickingInterrupted(String(now - PICKING_MS), now), false);
  assert.equal(pickingInterrupted(String(now + 5 * 60_000), now), false);
  assert.equal(pickingInterrupted("abc", now), false);
  assert.equal(pickingInterrupted("", now), false);
  assert.equal(pickingInterrupted(null, now), false);
});
