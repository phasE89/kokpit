/** "Od tvé poslední návštěvy": what each section takes, what leaves at once, counts, links and the since-text. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { VISIT_DAYS, sinceText, visitView, waitingWord } from "../../src/lib/visit.ts";
import type { Item, Project, ProjectData, Tab, Visit, VisitItem } from "../../src/lib/model.ts";
import type { Progress } from "../../src/lib/progress.ts";

const TODAY = "2026-12-09";
const SINCE = "2026-12-08T17:40:00.000Z"; // 18:40 in Prague, yesterday
const project = (id: string, extra: Partial<Project> = {}): ProjectData => ({
  project: {
    id, slug: id, name: id.toUpperCase(), color: "#123456", color2: null, description: "", sort: 0, areas: [], links: [], primaryMetric: null,
    heartbeatAt: null, archived: false, tokenHint: null, tokenCreatedAt: null, logoHash: null, unreadMsgs: 0, push: true, tabs: null,
    nowTickets: false, work: { model: null, effort: null, at: null }, ...extra,
  },
  items: [], metrics: [], series: [],
});
let n = 0;
const vi = (projectId: string, kind: Item["kind"], at: string, extra: Partial<VisitItem> = {}): VisitItem => ({
  id: `v${++n}`, projectId, kind, title: `t${n}`, status: "open", answer: null, priority: 0, due: null, body: {}, result: null, at, ...extra,
});
const visit = (v: Partial<Visit>): Visit => ({
  mark: SINCE, since: SINCE, capped: false, waiting: [], waitingTotal: 0, done: [], doneTotal: 0, messages: [], ...v,
});
const work = (projectId: string, stav: Progress["stav"], at: string, extra: Partial<Progress> = {}): Progress => ({
  id: `w${++n}`, projectId, itemId: `x${n}`, slot: "1", stav, veta: "věta", pct: null, kroky: [], createdAt: at, updatedAt: at,
  itemTitle: "", itemKind: "msg", nazev: `práce ${n}`, named: true, ...extra,
});
const asItem = (v: VisitItem, extra: Partial<Item> = {}): Item => ({
  ...v, key: null, owner: v.kind === "todo" ? "martin" : null, area: null, grp: null, sort: 0, answerNote: null, answeredAt: null,
  doneAt: null, createdBy: "claude", createdAt: v.at, updatedAt: v.at, ...extra,
});

test("visit: no mark yet, or nothing new → no block", () => {
  const a = project("a");
  assert.equal(visitView(undefined, [a], null, TODAY), null);
  assert.equal(visitView(visit({ mark: null, since: null }), [a], null, TODAY), null);
  assert.equal(visitView(visit({}), [a], [], TODAY), null);
});

test("visit: waiting — urgent first, then newest; archived projects and hidden Návrhy out; links to the thing", () => {
  const a = project("a"), arch = project("z", { archived: true }), noIdeas = project("b", { tabs: ["ukoly"] as Tab[] });
  const d1 = vi("a", "decision", "2026-12-08T19:00:00.000Z");
  const d2 = vi("a", "decision", "2026-12-08T18:00:00.000Z", { priority: 2 });
  const todo = vi("a", "todo", "2026-12-09T07:00:00.000Z");
  const idea = vi("a", "idea", "2026-12-08T20:00:00.000Z", { body: { volby: { udelat: "Nasadit" } } });
  const v = visitView(visit({
    waiting: [d1, d2, todo, idea, vi("z", "decision", "2026-12-09T08:00:00.000Z"), vi("b", "idea", "2026-12-09T08:00:00.000Z")],
    waitingTotal: 6,
  }), [a, arch, noIdeas], null, TODAY);
  assert.ok(v);
  assert.deepEqual(v.waiting.rows.map((r) => r.key), [d2.id, todo.id, idea.id, d1.id]);
  assert.equal(v.waiting.rows[0].hot, true);
  assert.equal(v.waiting.total, 4);
  assert.equal(v.waiting.rows.find((r) => r.key === todo.id)?.href, `/p/a/ukoly?d=${todo.id}`);
  assert.equal(v.waiting.rows.find((r) => r.key === idea.id)?.href, `/p/a/navrhy?d=${idea.id}`);
  assert.equal(v.waiting.rows.find((r) => r.key === d1.id)?.href, `/p/a?d=${d1.id}`);
  assert.equal(waitingWord(v.waiting.rows.find((r) => r.key === idea.id)!), "Nápad k posouzení");
  assert.equal(waitingWord(v.waiting.rows.find((r) => r.key === todo.id)!), "Úkol pro tebe");
  assert.equal(waitingWord({ kind: "decision", item: vi("a", "decision", SINCE, { body: { druh: "krok" } }) }), "Krok pro tebe");
});

test("visit: answered here leaves at once (decision, task, idea); the server's rest beyond the list still counts", () => {
  const a = project("a");
  const d = vi("a", "decision", "2026-12-08T19:00:00.000Z"), t1 = vi("a", "todo", "2026-12-08T19:30:00.000Z");
  const idea = vi("a", "idea", "2026-12-08T20:00:00.000Z"), keep = vi("a", "decision", "2026-12-08T21:00:00.000Z");
  a.items = [asItem(d, { status: "answered", answer: "ano" }), asItem(t1, { status: "done" }), asItem(keep)];
  const v = visitView(visit({ waiting: [d, t1, idea, keep], waitingTotal: 30 }), [a], null, TODAY,
    { a: [asItem(idea, { status: "answered", answer: "udelat" })] });
  assert.ok(v);
  assert.deepEqual(v.waiting.rows.map((r) => r.key), [keep.id]);
  assert.equal(v.waiting.total, 1 + 26); // shown + the ones the server did not send
});

test("visit: progress — waiting on you after the mark joins (1); Claude's hotovo joins (2), settled by the owner does not", () => {
  const a = project("a");
  const ask = work("a", "ceka-na-tebe", "2026-12-09T06:00:00.000Z");
  const old = work("a", "ceka-na-tebe", "2026-12-08T10:00:00.000Z");
  const fin = work("a", "hotovo", "2026-12-09T07:00:00.000Z");
  const mine = work("a", "hotovo", "2026-12-09T07:10:00.000Z", { settled: true });
  const running = work("a", "dela", "2026-12-09T07:20:00.000Z");
  const doneIdea = vi("a", "idea", "2026-12-09T05:00:00.000Z", { status: "done", result: "Nasazeno." });
  // a piece of work on a thing already listed is not counted twice
  const dupe = work("a", "hotovo", "2026-12-09T08:00:00.000Z", { itemId: doneIdea.id });
  const v = visitView(visit({ done: [doneIdea], doneTotal: 1 }), [a], [ask, old, fin, mine, running, dupe], TODAY);
  assert.ok(v);
  assert.deepEqual(v.waiting.rows.map((r) => r.key), [`w-${ask.id}`]);
  assert.equal(waitingWord(v.waiting.rows[0]), "Čeká na tebe");
  assert.deepEqual(v.done.rows.map((r) => r.key), [`w-${fin.id}`, doneIdea.id]);
  assert.equal(v.done.rows[1].note, "Nasazeno.");
  assert.equal(v.done.rows[0].href, "/p/a/zpravy");
  assert.equal(v.done.total, 2);
});

test("visit: messages per project, newest first; a project hiding Zprávy is left out", () => {
  const a = project("a"), b = project("b"), quiet = project("q", { tabs: ["ukoly"] as Tab[] });
  const v = visitView(visit({ messages: [
    { projectId: "a", n: 2, at: "2026-12-08T20:00:00.000Z" }, { projectId: "b", n: 5, at: "2026-12-09T07:00:00.000Z" },
    { projectId: "q", n: 1, at: "2026-12-09T08:00:00.000Z" },
  ] }), [a, b, quiet], null, TODAY);
  assert.ok(v);
  assert.deepEqual(v.messages.rows.map((r) => [r.p.project.id, r.n, r.href]), [["b", 5, "/p/b/zpravy"], ["a", 2, "/p/a/zpravy"]]);
  assert.deepEqual(v.waiting.rows, []);
});

test("visit: since-text — today, yesterday, another day, capped", () => {
  assert.equal(sinceText("2026-12-09T08:12:00.000Z", false, TODAY), "od 9:12");
  assert.equal(sinceText(SINCE, false, TODAY), "od včera 18:40");
  assert.match(sinceText("2026-12-06T17:40:00.000Z", false, TODAY), /^od ne\s6\.\s12\.\s18:40$/);
  assert.equal(sinceText("2026-12-02T08:00:00.000Z", true, TODAY), `za posledních ${VISIT_DAYS} dní`);
});
