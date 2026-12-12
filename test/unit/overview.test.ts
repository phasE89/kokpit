/** Přehled's own panels: what each picks, in which order, and that hidden tabs and archived projects stay out. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionTiles, claudeMessages, logLines, projectHref, reviewIdeas, workHref, workNow, type OverviewFeed } from "../../src/lib/overview.ts";
import type { Item, Project, ProjectData, Tab } from "../../src/lib/model.ts";
import type { Progress } from "../../src/lib/progress.ts";

const project = (id: string, extra: Partial<Project> = {}): ProjectData => ({
  project: {
    id, slug: id, name: id.toUpperCase(), color: "#123456", color2: null, description: "", sort: 0, areas: [], links: [], primaryMetric: null,
    heartbeatAt: null, archived: false, tokenHint: null, tokenCreatedAt: null, logoHash: null, unreadMsgs: 0, push: true, tabs: null,
    nowTickets: false, work: { model: null, effort: null, at: null }, ...extra,
  },
  items: [], metrics: [], series: [],
});
let n = 0;
const item = (projectId: string, kind: Item["kind"], extra: Partial<Item> = {}): Item => ({
  id: `i${++n}`, projectId, kind, key: null, owner: null, area: null, grp: null, title: `t${n}`, body: {}, status: "open", priority: 0,
  due: null, sort: 0, answer: null, answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude",
  createdAt: `2026-12-08T0${n % 10}:00:00.000Z`, updatedAt: `2026-12-08T0${n % 10}:00:00.000Z`, ...extra,
});
const feed = (f: Partial<OverviewFeed>): OverviewFeed => ({ messages: [], log: [], ideas: [], ideasWaiting: {}, ...f });

test("overview: Claude's messages only, newest first, not from archived projects or ones that hide Zprávy", () => {
  const a = project("a"), b = project("b", { tabs: ["ukoly"] as Tab[] }), c = project("c", { archived: true });
  const m1 = item("a", "msg", { createdAt: "2026-12-08T08:00:00.000Z" });
  const m2 = item("a", "msg", { createdAt: "2026-12-08T09:00:00.000Z" });
  const mine = item("a", "msg", { createdBy: "martin", createdAt: "2026-12-08T10:00:00.000Z" });
  const rows = claudeMessages(feed({ messages: [m1, m2, mine, item("b", "msg"), item("c", "msg")] }), [a, b, c]);
  assert.deepEqual(rows.map((r) => r.it.id), [m2.id, m1.id]);
});

test("overview: Pozor = tiles that burn before tiles to watch; fine ones and closed ones out", () => {
  const a = project("a");
  const warn = item("a", "tile", { body: { tone: "warn" }, sort: 1 });
  const bad = item("a", "tile", { body: { tone: "bad" }, sort: 5 });
  a.items = [item("a", "tile", { body: { tone: "ok" } }), warn, bad, item("a", "tile", { body: { tone: "bad" }, status: "done" })];
  assert.deepEqual(attentionTiles([a]).map((r) => r.it.id), [bad.id, warn.id]);
  // a project without Stav: nothing
  const hidden = project("h", { tabs: ["zpravy"] as Tab[] });
  hidden.items = [item("h", "tile", { body: { tone: "bad" } })];
  assert.deepEqual(attentionTiles([hidden]), []);
});

test("overview: log newest first; ideas only while they await review, an answer in Návrhy takes one out at once", () => {
  const a = project("a");
  const l1 = item("a", "log", { createdAt: "2026-12-07T10:00:00.000Z" });
  const l2 = item("a", "log", { createdAt: "2026-12-08T10:00:00.000Z" });
  assert.deepEqual(logLines(feed({ log: [l1, l2] }), [a]).map((r) => r.it.id), [l2.id, l1.id]);
  const i1 = item("a", "idea", { body: { volby: { udelat: "Nasadit" } } });
  const i2 = item("a", "idea", { body: { volby: { udelat: "Nasadit" } } });
  const plain = item("a", "idea");
  const f = feed({ ideas: [i1, i2, plain], ideasWaiting: { a: 7 } });
  assert.deepEqual(reviewIdeas(f, [a]).rows.map((r) => r.it.id).sort(), [i1.id, i2.id].sort());
  assert.equal(reviewIdeas(f, [a]).total, 7);
  const answered = { ...i1, status: "answered" as const, answer: "udelat" };
  const r = reviewIdeas(f, [a], { a: [answered, i2] });
  assert.deepEqual(r.rows.map((x) => x.it.id), [i2.id]);
  assert.equal(r.total, 1);
});

test("overview: work in progress — waiting on Martin first, finished out; links never to a hidden tab", () => {
  const a = project("a", { tabs: ["ukoly"] as Tab[] });
  const w = (stav: Progress["stav"], at: string, itemKind = "msg"): Progress => ({
    id: `w${++n}`, projectId: "a", itemId: `x${n}`, slot: "1", stav, veta: "v", pct: null, kroky: [], createdAt: at, updatedAt: at,
    itemTitle: "", itemKind, nazev: "n", named: false,
  });
  const run = w("dela", "2026-12-08T10:00:00.000Z"), ask = w("ceka-na-tebe", "2026-12-08T08:00:00.000Z"), done = w("hotovo", "2026-12-08T11:00:00.000Z");
  assert.deepEqual(workNow([run, ask, done], [a]).map((r) => r.it.id), [ask.id, run.id]);
  assert.deepEqual(workNow(null, [a]), []);
  // Zprávy hidden → the project's Teď; a todo's work → its detail on Úkoly
  assert.equal(workHref(a, run), "/p/a");
  assert.equal(workHref(a, w("dela", "2026-12-08T10:00:00.000Z", "todo")), `/p/a/ukoly?d=x${n}`);
  assert.equal(projectHref(a, "stav", "id 1"), "/p/a?d=id%201");
});
