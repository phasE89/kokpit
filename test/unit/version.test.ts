import { test } from "node:test";
import assert from "node:assert/strict";
import { parseServedBuild, readReloadedFor, versionVerdict, writeReloadedFor, type VersionInput } from "../../src/lib/version.ts";
import { hasShownDraft, showDraft } from "../../src/lib/draft.ts";

const base: VersionInput = { mine: "aaaaaaaaaaaa", served: "bbbbbbbbbbbb", reason: "return", busy: false, unsaved: false, reloadedFor: null };
const v = (o: Partial<VersionInput>) => versionVerdict({ ...base, ...o });

test("version: same build or nothing to compare does nothing", () => {
  assert.equal(v({ served: "aaaaaaaaaaaa" }), "same");
  assert.equal(v({ served: null }), "unknown");
  assert.equal(v({ served: "<html>" }), "unknown");
  assert.equal(v({ mine: "dev" }), "unknown");
  assert.equal(v({ mine: "" }), "unknown");
});

test("version: hidden or just back and idle → reload by itself", () => {
  assert.equal(v({ reason: "return" }), "reload");
  assert.equal(v({ reason: "hidden" }), "reload");
});

test("version: writing or an open window → the bar, never a reload under it", () => {
  assert.equal(v({ reason: "return", busy: true }), "bar");
  assert.equal(v({ reason: "hidden", busy: true }), "bar");
});

test("version: while looking at the page (tick, first load) → the bar", () => {
  assert.equal(v({ reason: "tick" }), "bar");
  assert.equal(v({ reason: "tick", busy: true }), "bar");
});

test("version: Obnovit reloads even while writing (the draft is saved)", () => {
  assert.equal(v({ reason: "button" }), "reload");
  assert.equal(v({ reason: "button", busy: true }), "reload");
});

test("version: what a reload would lose (images, forms, the token shown once, a write) → only the bar, even for Obnovit", () => {
  for (const reason of ["hidden", "return", "tick", "button"] as const) assert.equal(v({ reason, unsaved: true }), "bar");
});

test("version: no loop — already reloaded for this build and still old → only the bar", () => {
  assert.equal(v({ reason: "return", reloadedFor: "bbbbbbbbbbbb" }), "bar");
  assert.equal(v({ reason: "hidden", reloadedFor: "bbbbbbbbbbbb" }), "bar");
  assert.equal(v({ reason: "button", reloadedFor: "bbbbbbbbbbbb" }), "bar");
  // a reload for an older build does not block the next one
  assert.equal(v({ reason: "return", reloadedFor: "cccccccccccc" }), "reload");
});

test("version: without session storage nothing reloads by itself, Obnovit still does", () => {
  assert.equal(v({ reason: "return", reloadedFor: undefined }), "bar");
  assert.equal(v({ reason: "button", reloadedFor: undefined }), "reload");
});

test("version: served body is read strictly", () => {
  assert.equal(parseServedBuild({ build: "0123456789ab" }), "0123456789ab");
  assert.equal(parseServedBuild({ build: "dev" }), "dev");
  assert.equal(parseServedBuild({ build: "x y" }), null);
  assert.equal(parseServedBuild({ build: 5 }), null);
  assert.equal(parseServedBuild(null), null);
  assert.equal(parseServedBuild("0123456789ab"), null);
});

test("version: reload marker in session storage, missing storage reported as undefined", () => {
  assert.equal(readReloadedFor(), undefined); // no window at all
  writeReloadedFor("x"); // harmless
  const mem = new Map<string, string>();
  (globalThis as { window?: unknown }).window = { sessionStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, val: string) => void mem.set(k, val), removeItem: (k: string) => void mem.delete(k) } };
  assert.equal(readReloadedFor(), null);
  writeReloadedFor("bbbbbbbbbbbb");
  assert.equal(readReloadedFor(), "bbbbbbbbbbbb");
  writeReloadedFor(null);
  assert.equal(readReloadedFor(), null);
  delete (globalThis as { window?: unknown }).window;
});

test("drafts on screen: registered while filled, gone when emptied or unmounted", () => {
  const a = {}, b = {};
  assert.equal(hasShownDraft(), false);
  showDraft(a, true); showDraft(b, true);
  assert.equal(hasShownDraft(), true);
  showDraft(a, false);
  assert.equal(hasShownDraft(), true);
  showDraft(b, false);
  assert.equal(hasShownDraft(), false);
});
