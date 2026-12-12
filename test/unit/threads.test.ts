import { test } from "node:test";
import assert from "node:assert/strict";
import { relLabel } from "../../src/lib/msgrel.ts";
import { isRailKey, parseRailFolded } from "../../src/lib/rail.ts";
import { draftKey } from "../../src/lib/draft.ts";

test("message chip: Jira key of a ticket, else the title cut short", () => {
  assert.equal(relLabel({ title: "Export tras", jira: "WEB-1144" }), "WEB-1144");
  assert.equal(relLabel({ title: "Krátký název", jira: null }), "Krátký název");
  const long = relLabel({ title: "Nahrát novou verzi aplikace do obchodu Google Play a napsat poznámky" });
  assert.ok(long.length <= 32 && long.length > 20, long);
  assert.ok(long.endsWith("…"));
});

test("a draft per item thread, separate from Zprávy", () => {
  assert.equal(draftKey("p1", "zprava", null), draftKey("p1", "zprava"));
  assert.notEqual(draftKey("p1", "k-polozce", "j-WEB-1"), draftKey("p1", "k-polozce", "j-WEB-2"));
});

test("left panel: cookie and the [ key (never while typing)", () => {
  assert.equal(parseRailFolded("sbaleny"), true);
  assert.equal(parseRailFolded(undefined), false);
  assert.equal(parseRailFolded("cokoli"), false);
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  assert.equal(isRailKey(k("["), { tagName: "BODY" }), true);
  assert.equal(isRailKey(k("["), null), true);
  assert.equal(isRailKey(k("]"), { tagName: "BODY" }), false);
  assert.equal(isRailKey(k("[", { metaKey: true }), { tagName: "BODY" }), false);
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT", "input"]) assert.equal(isRailKey(k("["), { tagName }), false, tagName);
  assert.equal(isRailKey(k("["), { tagName: "DIV", isContentEditable: true }), false);
});

test("Teď: when an item came out — minutes within the hour, then today/yesterday with time, older only the day", async () => {
  const { postedAt } = await import("../../src/lib/time.ts");
  const now = "2026-12-02T21:47:00Z"; // 22:47 in Prague (CET)
  const NB = " ";
  assert.equal(postedAt("2026-12-02T21:46:40Z", now), "právě teď");
  assert.equal(postedAt("2026-12-02T21:42:00Z", now), `před${NB}5${NB}min`);
  assert.equal(postedAt("2026-12-02T20:47:00Z", now), "dnes 21:47");
  assert.equal(postedAt("2026-12-01T08:30:00Z", now), "včera 9:30");
  assert.equal(postedAt("2026-11-30T23:30:00Z", now), "včera 0:30"); // 0:30 on Tue 1. 12. in Prague
  assert.ok(/^po\s30\.\s11\.$/.test(postedAt("2026-11-30T10:00:00Z", now)));
  assert.ok(/^čt\s5\.\s11\.$/.test(postedAt("2026-11-05T10:00:00Z", now)));
  assert.ok(/2025$/.test(postedAt("2025-12-01T10:00:00Z", now)), "another year shows it");
  assert.equal(postedAt("2026-12-02T22:00:00Z", now), "právě teď", "a clock a bit ahead is not the future");
  assert.equal(postedAt("nesmysl", now), "");
});
