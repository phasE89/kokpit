/** The social desk (kinds thread, group, comment, lead; src/lib/social.ts): what a session may send, the lists, the number on a tab, Růst. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItem } from "../../src/lib/validate.ts";
import { nowList, visibleTabs, type Item, type Project } from "../../src/lib/model.ts";
import { bothNets, byNet, comments, flag, groups, growthOf, leads, netOf, socialNews, threads } from "../../src/lib/social.ts";

const T = "2026-12-22";
const v = (raw: unknown) => validateItem(raw, [], T);
const paths = (raw: unknown) => v(raw).errors.map((e) => e.path.replace(/^items\[0\]\./, ""));
const item = (kind: Item["kind"], key: string, body: Record<string, unknown>, over: Partial<Item> = {}): Item => ({
  id: key, projectId: "p", kind, key, owner: null, area: null, grp: null, title: key, status: "open", priority: 0, due: null, sort: 0, result: null, answer: null,
  answerNote: null, answeredAt: null, createdBy: "claude", createdAt: "2026-12-20T10:00:00Z", updatedAt: "2026-12-20T10:00:00Z", doneAt: null, ...over, body,
} as Item);

const thread = { key: "t1", kind: "thread", title: "Trenér z klubu X", body: { stav: "ceka", sit: "Facebook", zpravy: [{ kdo: "oni", kdy: "2026-12-22T14:02:00+01:00", text: "Jde přidat U9?" }, { kdo: "my", kdy: "2026-12-22", text: "Ano." }] } };
const group = { key: "g1", kind: "group", title: "Turnaje mládeže", body: { odkaz: "https://example.com/g", zeme: "CZ", clenu: 18400, prispevky: [{ kdy: "2026-12-21", text: "Zápis je zdarma.", stav: "vyslo", reakce: 23, komentare: 6, odkaz: "https://example.com/g/1" }] } };
const comment = { key: "c1", kind: "comment", title: "Krajský svaz", body: { kdy: "2026-12-22T09:00:00Z", text: "Gratulujeme!", reakce: 7, odpovedi: 1, odpoved: "Díky." } };
const lead = { key: "l1", kind: "lead", title: "U11 · soupeř · Brno", body: { stav: "nove", u_nas: false, kdy: "2026-12-22", skupina: "Turnaje mládeže", text: "Hledáme soupeře." } };

test("social: valid items of the four kinds", () => {
  for (const x of [thread, group, comment, lead]) assert.deepEqual(v(x).errors, [], x.kind);
  assert.equal(v(group).item?.body?.zeme, "cz");
  assert.deepEqual(v({ key: "g", kind: "group", title: "Jen název", body: {} }).errors, []);
  for (const s of ["open", "done", "dropped"]) assert.deepEqual(v({ ...lead, status: s }).errors, [], s);
});

test("social: what is refused", () => {
  assert.deepEqual(paths({ ...thread, body: { ...thread.body, stav: "nevim" } }), ["body.stav"]);
  assert.deepEqual(paths({ ...thread, body: { stav: "ceka" } }), ["body.zpravy"]);
  assert.deepEqual(paths({ ...thread, body: { stav: "ceka", zpravy: [{ kdo: "on", kdy: T, text: "a" }] } }), ["body.zpravy[0]"]);
  assert.deepEqual(paths({ ...thread, body: { stav: "ceka", zpravy: [{ kdo: "oni", kdy: "včera", text: "a" }] } }), ["body.zpravy[0].kdy"]);
  assert.deepEqual(paths({ ...thread, body: { stav: "ceka", zpravy: Array.from({ length: 81 }, () => ({ kdo: "oni", kdy: T, text: "a" })) } }), ["body.zpravy"]);
  assert.deepEqual(paths({ ...thread, body: { ...thread.body, odkaz: "http://example.com" } }), ["body.odkaz"]);
  assert.deepEqual(paths({ ...group, body: { zeme: "cze", clenu: -1 } }), ["body.zeme", "body.clenu"]);
  assert.deepEqual(paths({ ...group, body: { prispevky: [{ kdy: T, text: "a", stav: "hotovo" }] } }), ["body.prispevky[0]"]);
  assert.deepEqual(paths({ ...comment, body: { text: "a" } }), ["body.kdy"]);
  assert.deepEqual(paths({ ...lead, body: { ...lead.body, u_nas: "ano" } }), ["body.u_nas"]);
  assert.ok(paths({ ...lead, body: { ...lead.body, telefon: "x" } }).length > 0, "an unknown field");
});

test("social: lists — who waits first, groups by the last post, new leads first", () => {
  const items = [
    item("thread", "a", { stav: "odpovezeno", zpravy: [{ kdo: "oni", kdy: "2026-12-22T10:00:00Z", text: "x" }] }),
    item("thread", "b", { stav: "ceka", zpravy: [{ kdo: "oni", kdy: "2026-12-20T10:00:00Z", text: "první" }, { kdo: "oni", kdy: "2026-12-21T10:00:00Z", text: "poslední" }] }),
    item("thread", "gone", { stav: "ceka", zpravy: [] }, { status: "dropped" }),
    item("group", "g-old", { prispevky: [{ kdy: "2026-12-01", text: "a", stav: "vyslo", reakce: 2, komentare: 1 }] }),
    item("group", "g-new", { zeme: "sk", prispevky: [{ kdy: "2026-12-21", text: "a", stav: "vyslo", reakce: 5 }, { kdy: "2026-12-22", text: "b", stav: "plan" }] }),
    item("comment", "c-old", { kdy: "2026-12-01", text: "a" }), item("comment", "c-new", { kdy: "2026-12-22", text: "b" }),
    item("lead", "l-done", { stav: "vyrizeno", kdy: "2026-12-22" }), item("lead", "l-new", { stav: "nove", kdy: "2026-12-01" }),
  ];
  const th = threads(items);
  assert.deepEqual(th.map((x) => x.key), ["b", "a"]);
  assert.equal(th[0].last?.text, "poslední");
  const gs = groups(items);
  assert.deepEqual(gs.map((x) => x.key), ["g-new", "g-old"]);
  assert.equal(gs[0].posts[0].text, "b", "newest post first");
  assert.equal(gs[0].likes, 5);
  assert.deepEqual(comments(items).map((x) => x.key), ["c-new", "c-old"]);
  assert.deepEqual(leads(items).map((x) => x.key), ["l-new", "l-done"]);
  assert.equal(flag("cz"), "🇨🇿");
  assert.equal(flag(null), null);
});

test("social: the number on a tab — what changed since he last opened the card", () => {
  const items = [
    item("thread", "a", { stav: "odpovezeno", zpravy: [] }, { updatedAt: "2026-12-20T10:00:00Z" }),
    item("thread", "b", { stav: "ceka", zpravy: [] }, { updatedAt: "2026-12-22T10:00:00Z" }),
    item("lead", "l", { stav: "predano", kdy: T }, { updatedAt: "2026-12-22T10:00:00Z" }),
  ];
  assert.deepEqual(socialNews(items, "fb", null), { n: 2, hot: true }, "never opened: everything");
  assert.deepEqual(socialNews(items, "fb", "2026-12-21T00:00:00Z"), { n: 1, hot: true });
  assert.deepEqual(socialNews(items, "fb", "2026-12-22T10:00:00Z"), { n: 0, hot: false });
  assert.deepEqual(socialNews(items, "poptavky", null), { n: 1, hot: false }, "handed over is not urgent");
  assert.deepEqual(socialNews(items, "skupiny", null), { n: 0, hot: false });
});

test("social: the cards show by themselves, never in Teď", () => {
  const p = { id: "p", slug: "p", name: "P", tabs: null, setupDoneAt: "2026-12-01T00:00:00Z" } as unknown as Project;
  assert.ok(!visibleTabs(p, []).includes("fb"));
  const items = [item("thread", "a", { stav: "ceka", zpravy: [] }), item("lead", "l", { stav: "nove", kdy: T })];
  const tabs = visibleTabs(p, items);
  assert.ok(tabs.includes("fb") && tabs.includes("poptavky"));
  assert.ok(!tabs.includes("skupiny") && !tabs.includes("komentare") && !tabs.includes("rust"));
  assert.ok(visibleTabs(p, [item("post", "x", { stav: "zverejneno" })]).includes("rust"), "Růst with a post");
  assert.deepEqual(nowList(items, T).map((i) => i.key), [], "nothing of the social desk waits in Teď");
});

test("social: Růst — followers with the week's change, posts by reach", () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(13 + i).padStart(2, "0")}`);
  const values = [100, 102, 105, 110, 112, 118, 120, 125, 131, 140];
  const m = [{ key: "fb.sledujici", area: "", label: "Sledující", grp: "Facebook", value: 140 }] as never;
  const posts = [
    item("post", "p1", { stav: "zverejneno", cisla: [{ label: "dosah", value: "1 200" }, { label: "reakce", value: "30" }, { label: "komentáře", value: "4" }] }, { title: "Malý" }),
    item("post", "p2", { stav: "zverejneno", cisla: [{ label: "dosah", value: "4 800" }] }, { title: "Velký" }),
    item("post", "p3", { stav: "naplanovano" }),
  ];
  const g = growthOf(posts, m, [{ key: "fb.sledujici", area: "", days, values }]);
  assert.equal(g.followers[0].value, 140);
  assert.equal(g.followers[0].week, 35, "against seven days before");
  assert.deepEqual(g.posts.map((x) => [x.title, x.reach, x.share]), [["Velký", 4800, 100], ["Malý", 1200, 25]]);
  assert.equal(g.posts[1].likes, 30);
  assert.deepEqual(growthOf([], [], []), { followers: [], posts: [] });
});

test("social: the network switch — by `sit`, none said is Facebook; groups and leads pass; followers per network", () => {
  assert.equal(netOf("Instagram"), "instagram");
  assert.equal(netOf("IG"), "instagram");
  assert.equal(netOf("Facebook"), "facebook");
  assert.equal(netOf(undefined), "facebook");
  assert.equal(netOf("Figma"), "facebook", "ig inside a word is not Instagram");
  const items = [
    item("post", "p-fb", { stav: "zverejneno", sit: "Facebook", cisla: [{ label: "dosah", value: "100" }] }),
    item("post", "p-ig", { stav: "zverejneno", sit: "Instagram", cisla: [{ label: "dosah", value: "300" }] }),
    item("thread", "t-ig", { stav: "ceka", sit: "Instagram", zpravy: [] }), item("thread", "t-none", { stav: "ceka", zpravy: [] }),
    item("comment", "c-fb", { kdy: T, text: "a", sit: "Facebook" }),
    item("group", "g", {}), item("lead", "l", { stav: "nove", kdy: T }),
  ];
  assert.deepEqual(byNet(items, "vse").length, 7);
  assert.deepEqual(byNet(items, "instagram").map((i) => i.key), ["p-ig", "t-ig", "g", "l"]);
  assert.deepEqual(byNet(items, "facebook").map((i) => i.key), ["p-fb", "t-none", "c-fb", "g", "l"]);
  assert.ok(bothNets(items, []));
  assert.ok(!bothNets(items.filter((i) => !String(i.key).endsWith("-ig")), []));
  assert.ok(!bothNets([item("post", "gone", { stav: "navrh", sit: "Instagram" }, { status: "dropped" }), items[0]], []), "a taken-down post does not count");
  const m = [{ key: "fb.sledujici", area: "", label: "Sledující", grp: "Facebook", value: 140 }, { key: "ig.sledujici", area: "", label: "Sledující", grp: "Instagram", value: 12 }] as never;
  assert.ok(bothNets([], m));
  assert.deepEqual(growthOf(items, m, []).followers.map((f) => [f.net, f.value]), [["facebook", 140], ["instagram", 12]]);
  const ig = growthOf(items, m, [], "instagram");
  assert.deepEqual(ig.followers.map((f) => f.net), ["instagram"]);
  assert.deepEqual(ig.posts.map((x) => x.id), ["p-ig"]);
});
