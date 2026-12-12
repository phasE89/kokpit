import { test } from "node:test";
import assert from "node:assert/strict";
import { draftKey, readDraft, writeDraft } from "../../src/lib/draft.ts";

test("draft keys: per project and field, separator-safe", () => {
  assert.equal(draftKey("p1", "zprava"), "kokpit-koncept:p1:zprava");
  assert.equal(draftKey("p1", "rozhodnuti", "d-1"), "kokpit-koncept:p1:rozhodnuti:d-1");
  assert.equal(draftKey("a:b", "ukol", "martin:"), "kokpit-koncept:a_b:ukol:martin_");
  assert.notEqual(draftKey("p1", "zprava"), draftKey("p2", "zprava"));
});

test("draft storage: round trip, empty removes, missing storage is harmless", () => {
  assert.equal(readDraft("x"), ""); // no window at all
  writeDraft("x", "text");
  const mem = new Map<string, string>();
  (globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } };
  writeDraft("k", "ahoj");
  assert.equal(readDraft("k"), "ahoj");
  writeDraft("k", "  ");
  assert.equal(readDraft("k"), "");
  delete (globalThis as { window?: unknown }).window;
});
