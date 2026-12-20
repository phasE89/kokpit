/** Posts for a social network (kind 'post', the Příspěvky tab): what a session may send, groups, approval, lateness. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItem } from "../../src/lib/validate.ts";
import { barTabs, nowList, tabCounts, type Item } from "../../src/lib/model.ts";
import { approvalOf, postGroups, postLate, postOf, postsWaiting } from "../../src/lib/posts.ts";
import { eventOfChange } from "../../src/lib/push/events.ts";
import { lightItem } from "../../src/lib/data/load.ts";

const T = "2026-12-18";
const A = "123e4567-e89b-42d3-a456-426614174000";
const ok = {
  key: "fb-post-a", kind: "post", title: "Turnaj v sobotu", due: "2026-12-18",
  body: { stav: "naplanovano", sit: "Facebook", text: "V sobotu hrajeme turnaj.\nPřijďte fandit!", obrazky: [{ popis: "plakát", asset: A }], cas: "12:00" },
};
const v = (raw: unknown) => validateItem(raw, [], T);
const paths = (raw: unknown) => v(raw).errors.map((e) => e.path);

test("post: a valid one, every optional field", () => {
  const full = { ...ok, status: "open", body: { ...ok.body, odkaz: "https://www.facebook.com/example/posts/1", schvaleni: "fb-schvalit-a",
    cisla: [{ label: "dosah", value: 1240 }, { label: "reakce", value: 37, note: "z toho 30 lajků" }], zmereno: "2026-12-19T08:00:00Z", poznamka: "druhý z týdne" } };
  const r = v(full);
  assert.deepEqual(r.errors, []);
  assert.equal(r.item?.kind, "post");
  assert.equal(r.item?.body?.stav, "naplanovano");
  assert.deepEqual(r.item?.body?.obrazky, [{ popis: "plakát", asset: A }]);
  assert.deepEqual(v({ key: "p", kind: "post", title: "Jen stav", body: { stav: "navrh" } }).errors, [], "only the state");
  for (const s of ["navrh", "ceka", "naplanovano", "zverejneno"]) assert.deepEqual(v({ ...ok, body: { ...ok.body, stav: s } }).errors, [], s);
  for (const s of ["open", "done", "dropped"]) assert.deepEqual(v({ ...ok, status: s }).errors, [], s);
});

test("post: strict like the other kinds", () => {
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, stav: "published" } }), ["items[0].body.stav"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, stav: undefined } }), ["items[0].body.stav"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, cas: "25:00" } }), ["items[0].body.cas"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, text: "x".repeat(5001) } }), ["items[0].body.text"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, sit: "x".repeat(31) } }), ["items[0].body.sit"]);
  for (const bad of ["http://facebook.com/x", "javascript:alert(1)", "/p/x", "https://u:p@facebook.com/x"])
    assert.deepEqual(paths({ ...ok, body: { ...ok.body, odkaz: bad } }), ["items[0].body.odkaz"], bad);
  // pictures only as the project's assets (no data URI, no URL), at most 6
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, obrazky: [{ popis: "x", src: "data:image/png;base64,AAAA" }] } }), ["items[0].body.obrazky[0]"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, obrazky: Array(7).fill({ asset: A }) } }), ["items[0].body.obrazky"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, schvaleni: "a b" } }), ["items[0].body.schvaleni"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, cisla: Array(7).fill({ label: "x", value: 1 }) } }), ["items[0].body.cisla"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, cisla: [{ label: "x", value: { a: 1 } }] } }), ["items[0].body.cisla[0]"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, zmereno: "včera" } }), ["items[0].body.zmereno"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, extra: 1 } }), ["items[0].body.extra"]);
  assert.deepEqual(paths({ ...ok, status: "answered" }), ["items[0].status"]);
  assert.deepEqual(paths({ ...ok, status: "working" }), ["items[0].status"]);
});

const item = (over: Partial<Item> & { body?: Record<string, unknown> }): Item => ({
  id: over.key ?? "x", projectId: "p", kind: "post", key: over.key ?? "x", owner: null, area: null, grp: null, title: "Příspěvek",
  status: "open", priority: 0, due: null, sort: 0, result: null, answer: null, answerNote: null, answeredAt: null, createdBy: "claude",
  createdAt: "2026-12-17T10:00:00Z", updatedAt: "2026-12-17T10:00:00Z", doneAt: null, ...over, body: over.body ?? { stav: "naplanovano" },
} as Item);

test("post: groups — waiting for approval, planned soonest first, published newest first; taken down gone", () => {
  const items = [
    item({ key: "a", due: "2026-12-20", body: { stav: "naplanovano", cas: "19:30" } }),
    item({ key: "b", due: "2026-12-18", body: { stav: "naplanovano", cas: "12:00" } }),
    item({ key: "c", due: "2026-12-21", body: { stav: "ceka" } }),
    item({ key: "d", due: "2026-12-10", body: { stav: "zverejneno" }, status: "done" }),
    item({ key: "e", due: "2026-12-15", body: { stav: "zverejneno" } }),
    item({ key: "f", body: { stav: "navrh" } }),
    item({ key: "g", body: { stav: "naplanovano" }, status: "dropped" }),
    item({ key: "h", body: { stav: "naplanovano" }, status: "done" }),
    item({ key: "i", kind: "event", body: {} }),
  ];
  assert.deepEqual(postGroups(items).map((g) => [g.key, g.items.map((i) => i.key)]), [
    ["ceka", ["c"]],
    ["pripravene", ["b", "a", "f"]],
    ["zverejnene", ["e", "d"]],
  ]);
  assert.equal(postsWaiting(items), 1);
  assert.deepEqual(postGroups([]), []);
  // a post never shows in Teď, in the counts of other tabs, or as a push
  assert.deepEqual(nowList(items.filter((i) => i.kind === "post"), T), []);
  assert.deepEqual(tabCounts(items.filter((i) => i.kind === "post"), T), { ted: 0, ukoly: 0, terminy: 0 });
  assert.equal(eventOfChange({ id: "c", kind: "post", owner: null, before: null, after: { status: "open", priority: 2 } }), null);
  // the phone's bar takes it after Jira
  assert.deepEqual(barTabs(["ted", "zpravy", "ukoly", "prispevky", "cisla"]).bar, ["ted", "zpravy", "ukoly", "prispevky"]);
});

test("post: the approval leads to the open decision it names; late when its day has passed unpublished", () => {
  const dec = item({ key: "fb-ok", kind: "decision", body: { options: [] } });
  const post = item({ key: "c", due: "2026-12-17", body: { stav: "ceka", schvaleni: "fb-ok" } });
  assert.equal(approvalOf(post, [dec, post])?.key, "fb-ok");
  assert.equal(approvalOf(post, [{ ...dec, status: "answered" }, post]), null, "answered: nothing to tap any more");
  assert.equal(approvalOf(item({ body: { stav: "ceka" } }), [dec]), null, "no key: no button");
  assert.equal(postLate(post, T), true);
  assert.equal(postLate({ ...post, due: T }, T), false, "today is not late");
  assert.equal(postLate(item({ due: "2026-12-01", body: { stav: "zverejneno" } }), T), false);
  assert.equal(postLate(item({ due: "2026-12-01", body: { stav: "navrh" } }), T), false, "a draft has no time to miss");
});

test("post: read defensively; the first load cuts a long text", () => {
  const p = postOf(item({ body: { stav: "nesmysl", obrazky: [{ asset: "../x" }, { asset: A, popis: 5 }], cisla: [{ label: "dosah", value: 12345 }, { value: 1 }], odkaz: "http://x" } }));
  assert.equal(p.stav, "naplanovano");
  assert.deepEqual(p.obrazky, [{ popis: "", asset: A }]);
  assert.equal(p.cisla.length, 1);
  assert.equal(p.odkaz, null);
  const long = item({ body: { stav: "naplanovano", text: "a".repeat(2000) } });
  const light = lightItem(long);
  assert.ok(String(light.body.text).length <= 600);
  assert.equal(light.body._textCut, true);
  assert.equal(postOf(light).textCut, true);
  assert.equal(lightItem(item({ body: { stav: "naplanovano", text: "krátký" } })).body._textCut, undefined);
});
