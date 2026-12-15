/** Progress under Martin's messages: percentage, staleness, folding, the "Právě se dělá" order, request validation. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeList, foldedDone, nowGroups, pctOf, silentMin, type Progress } from "../../src/lib/progress.ts";
import { mergeSteps, validateProgress } from "../../src/lib/data/progress.ts";

const NOW = "2026-12-04T18:00:00.000Z";
const p = (o: Partial<Progress>): Progress => ({ id: "x", projectId: "p", itemId: "i", slot: "1", stav: "dela", veta: "v", pct: null, kroky: [],
  createdAt: NOW, updatedAt: NOW, itemTitle: "t", itemKind: "msg", nazev: "Práce", named: false, ...o });

test("pctOf: explicit, else from the steps, done = 100", () => {
  assert.equal(pctOf(p({ pct: 40 })), 40);
  assert.equal(pctOf(p({ kroky: [{ nazev: "a", hotovo: true }, { nazev: "b", hotovo: false }, { nazev: "c", hotovo: false }] })), 33);
  assert.equal(pctOf(p({})), null);
  assert.equal(pctOf(p({ stav: "hotovo", pct: 70 })), 100);
});

test("silent: a running one quiet for 30 min or more; queued / waiting never", () => {
  assert.equal(silentMin(p({ updatedAt: "2026-12-04T17:31:00.000Z" }), NOW), null);
  assert.equal(silentMin(p({ updatedAt: "2026-12-04T17:30:00.000Z" }), NOW), 30);
  assert.equal(silentMin(p({ stav: "ceka-na-tebe", updatedAt: "2026-12-04T10:00:00.000Z" }), NOW), null);
});

test("done folds after an hour; the active list puts waiting-on-you first, then the newest change", () => {
  assert.equal(foldedDone(p({ stav: "hotovo", updatedAt: "2026-12-04T17:30:00.000Z" }), NOW), false);
  assert.equal(foldedDone(p({ stav: "hotovo", updatedAt: "2026-12-04T16:30:00.000Z" }), NOW), true);
  const l = activeList([p({ id: "a", updatedAt: "2026-12-04T17:00:00Z" }), p({ id: "b", stav: "hotovo" }), p({ id: "c", stav: "ceka-na-tebe", updatedAt: "2026-12-04T12:00:00Z" }),
    p({ id: "d", stav: "ceka", updatedAt: "2026-12-04T17:50:00Z" })]);
  assert.deepEqual(l.map((x) => x.id), ["c", "d", "a"]);
});

test("the ring button: work put aside never brings it; in the panel it has its own group, apart from what is done", () => {
  const at = (h: number, m = 0) => new Date(Date.parse(NOW) - h * 3_600_000 - m * 60_000).toISOString();
  const ids = (l: Progress[]) => l.map((x) => x.id);
  // put aside ten minutes ago and nothing else: no button (it used to show a grey dash for two hours)
  const alone = nowGroups([p({ id: "o", stav: "odlozeno", updatedAt: at(0, 10) })], NOW);
  assert.equal(alone.top, null);
  assert.deepEqual([ids(alone.aside), ids(alone.done), ids(alone.fresh)], [["o"], [], []]);
  // with something finished an hour ago: the button shows the tick, the panel lists both, each in its group
  const mixed = nowGroups([p({ id: "o", stav: "odlozeno", updatedAt: at(0, 10) }), p({ id: "h", stav: "hotovo", updatedAt: at(1) }),
    p({ id: "h3", stav: "hotovo", updatedAt: at(3) }), p({ id: "o2", stav: "odlozeno", updatedAt: at(5) }),
    p({ id: "old", stav: "odlozeno", updatedAt: at(25) }), p({ id: "hOld", stav: "hotovo", updatedAt: at(30) })], NOW);
  assert.equal(mixed.top?.id, "h");
  assert.deepEqual([ids(mixed.done), ids(mixed.fresh), ids(mixed.aside)], [["h", "h3"], ["h"], ["o", "o2"]]); // a day, newest first
  // finished three hours ago and put aside now: nothing fresh, no button
  assert.equal(nowGroups([p({ id: "h3", stav: "hotovo", updatedAt: at(3) }), p({ id: "o", stav: "odlozeno", updatedAt: at(0, 1) })], NOW).top, null);
  // what runs comes first on the button, then what waits on him, then what is queued — never the one put aside
  const live = [p({ id: "q", stav: "ceka", updatedAt: at(0, 1) }), p({ id: "w", stav: "ceka-na-tebe", updatedAt: at(2) }), p({ id: "o", stav: "odlozeno", updatedAt: at(0) })];
  assert.equal(nowGroups([...live, p({ id: "r", stav: "dela", updatedAt: at(4) })], NOW).top?.id, "r");
  assert.equal(nowGroups(live, NOW).top?.id, "w");
  assert.equal(nowGroups(live.filter((x) => x.id !== "w"), NOW).top?.id, "q");
  const g = nowGroups([...live, p({ id: "r", stav: "dela", updatedAt: at(4) })], NOW);
  assert.deepEqual([ids(g.waiting), ids(g.running), ids(g.queued), ids(g.aside)], [["w"], ["r"], ["q"], ["o"]]);
  assert.equal(nowGroups([], NOW).top, null);
});

test("validateProgress: fixed fields, short sentence, percentage 0–100, steps by name", () => {
  const v = validateProgress({ item: "abc", veta: "  Pouštím   testy ", pct: 40, krok: "Nasadit", krok_hotovo: ["Testy"] });
  assert.equal(v.veta, "Pouštím testy");
  assert.equal(v.slot, "1");
  assert.deepEqual([v.add, v.tick], [["Nasadit"], ["Testy"]]);
  for (const bad of [{ item: "a", veta: "x".repeat(121) }, { item: "a", pct: 101 }, { item: "a", pct: 4.5 }, { item: "a", stav: "hotove" },
    { item: "a", prace: "Dva Slova" }, { item: "a", nic: 1 }, { veta: "x" }, { item: "a", kroky: Array.from({ length: 13 }, () => ({ nazev: "k" })) }])
    assert.throws(() => validateProgress(bad), /invalid_progress|prace|veta|pct|stav|Neznámé|item|kroky/);
  assert.deepEqual(mergeSteps([{ nazev: "Testy", hotovo: false }], { kroky: null, add: ["Nasadit", "testy"], tick: ["testy", "Mail"] }),
    [{ nazev: "Testy", hotovo: true }, { nazev: "Nasadit", hotovo: false }, { nazev: "Mail", hotovo: true }]);
});

test("workName: the sent name; else the message; a short or button answer takes the item or the Claude message it answered", async () => {
  const { workName } = await import("../../src/lib/progress.ts");
  assert.equal(workName({ nazev: "Ročníky při přidávání týmu", kind: "msg", text: "Ano", rel: null, prev: null }), "Ročníky při přidávání týmu");
  assert.equal(workName({ nazev: null, kind: "msg", text: "Oprav kalendář v Termínech a nasaď to dnes večer po testech", rel: null, prev: null }), "Oprav kalendář v Termínech a nasaď to dnes večer po testech");
  assert.equal(workName({ nazev: null, kind: "msg", text: "Ano, připrav návrh", rel: null, prev: "Mám připravit návrh ročníků při přidávání týmu?", replies: ["Ano, připrav návrh", "Ne"] }),
    "Mám připravit návrh ročníků při přidávání týmu?");
  assert.equal(workName({ nazev: null, kind: "msg", text: "A je nej", rel: "Logo pro TO Javorník", prev: "x" }), "Logo pro TO Javorník");
  assert.equal(workName({ nazev: null, kind: "todo", text: "Zrychlit načítání Čísel", rel: null, prev: null }), "Zrychlit načítání Čísel");
  assert.ok(workName({ nazev: null, kind: "msg", text: "x".repeat(10) + " " + "slovo ".repeat(20), rel: null, prev: null }).endsWith("…"));
});
