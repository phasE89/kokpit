import { test } from "node:test";
import assert from "node:assert/strict";
import { validateItem } from "../../src/lib/validate.ts";
import { barTabs, nowList, visibleTabs, type Item } from "../../src/lib/model.ts";
import { cleanTabs } from "../../src/lib/data/projects.ts";
import { priorityRank, priorityTone, ticketGroups } from "../../src/lib/tickets.ts";
import { eventOfChange } from "../../src/lib/push/events.ts";

const T = "2026-12-02";
const ok = { key: "j-WEB-1234", kind: "ticket", title: "Polsko naživo", body: { jira: "WEB-1234", stav: "rozdelane", priorita: "High", odkaz: "https://jira.example/browse/WEB-1234" } };
const v = (raw: unknown) => validateItem(raw, [], T);
const paths = (raw: unknown) => v(raw).errors.map((e) => e.path);

test("ticket: a valid one, every optional field", () => {
  const r = v({ ...ok, status: "open", body: { ...ok.body, poznamka: "čeká na Evu", pr: "https://github.com/x/y/pull/7", zmeneno: "2026-12-01T14:03:00Z" } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.item?.kind, "ticket");
  assert.equal(r.item?.body?.pr, "https://github.com/x/y/pull/7");
  assert.deepEqual(v({ ...ok, body: { jira: "AB-1", stav: "volne" } }).errors, [], "only key and state");
  assert.equal(v({ ...ok, body: { ...ok.body, zmeneno: "2026-12-01" } }).errors.length, 0);
});

test("ticket: strict like the other kinds", () => {
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, jira: "web-1" } }), ["items[0].body.jira"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, jira: undefined } }), ["items[0].body.jira"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, stav: "done" } }), ["items[0].body.stav"]);
  for (const bad of ["http://jira.example/x", "javascript:alert(1)", "/p/jira", "https://u:p@jira.example/x", `https://x.example/${"a".repeat(500)}`])
    assert.deepEqual(paths({ ...ok, body: { ...ok.body, odkaz: bad } }), ["items[0].body.odkaz"], bad);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, pr: "ftp://x.example/p" } }), ["items[0].body.pr"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, priorita: "x".repeat(31) } }), ["items[0].body.priorita"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, zmeneno: "včera" } }), ["items[0].body.zmeneno"]);
  assert.deepEqual(paths({ ...ok, body: { ...ok.body, assignee: "Martin" } }), ["items[0].body.assignee"]);
  assert.deepEqual(paths({ ...ok, status: "working" }), ["items[0].status"]);
  assert.deepEqual(v({ ...ok, status: "dropped" }).errors, []);
});

test("tabs: default without Jira, Jira while open tickets exist, Martin's choice wins, Teď always", () => {
  const none = visibleTabs({ tabs: null }, []);
  assert.ok(!none.includes("jira") && none.includes("cisla") && none[0] === "ted");
  assert.ok(visibleTabs({ tabs: null }, [{ kind: "ticket", status: "open" }]).includes("jira"));
  assert.ok(!visibleTabs({ tabs: null }, [{ kind: "ticket", status: "done" }]).includes("jira"));
  assert.deepEqual(visibleTabs({ tabs: ["zpravy", "jira", "ukoly"] }, []), ["ted", "zpravy", "ukoly", "jira"]);
  assert.deepEqual(cleanTabs(["cisla", "nesmysl", "jira", "jira"]), ["ted", "jira", "cisla"]);
  assert.throws(() => cleanTabs("ted"));
  // phone bar: Teď + three by preference, the rest under Víc
  assert.deepEqual(barTabs(none), { bar: ["ted", "zpravy", "ukoly", "cisla"], more: ["plan", "navrhy", "terminy", "stav", "zaznam"] });
  const withJira = visibleTabs({ tabs: ["ted", "zpravy", "ukoly", "jira", "plan", "terminy", "stav", "zaznam"] }, []);
  assert.deepEqual(barTabs(withJira), { bar: ["ted", "zpravy", "ukoly", "jira"], more: ["plan", "terminy", "stav", "zaznam"] });
  assert.deepEqual(barTabs(["ted", "ukoly"]), { bar: ["ted", "ukoly"], more: [] });
});

const item = (o: Partial<Item>): Item => ({
  id: o.key ?? "x", projectId: "p", kind: "ticket", key: "k", owner: null, area: null, grp: null, title: "t", body: {}, status: "open",
  priority: 0, due: null, sort: 0, answer: null, answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude",
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...o,
});

test("Jira tab: groups in the fixed order, Highest first, closed gone", () => {
  const g = ticketGroups([
    item({ key: "a", body: { jira: "WEB-10", stav: "volne", priorita: "Low" } }),
    item({ key: "b", body: { jira: "WEB-2", stav: "moje", priorita: "Medium" } }),
    item({ key: "c", body: { jira: "WEB-3", stav: "moje", priorita: "Highest" } }),
    item({ key: "d", body: { jira: "WEB-4", stav: "rozdelane" } }),
    item({ key: "e", body: { jira: "WEB-5", stav: "review" }, status: "done" }),
    item({ key: "f", kind: "todo", body: { stav: "moje" } }),
  ]);
  assert.deepEqual(g.map((x) => [x.stav, x.items.map((i) => i.key)]), [["rozdelane", ["d"]], ["moje", ["c", "b"]], ["volne", ["a"]]]);
  assert.equal(g[1].label, "Moje k udělání");
  assert.equal(priorityRank("highest"), 0);
  assert.equal(priorityRank("nic"), 5);
  assert.deepEqual(["Highest", "High", "Medium", "Low", undefined].map(priorityTone), ["bad", "warn", "info", "grey", "grey"]);
});

test("Teď: a ticket only when urgent; push likewise", () => {
  assert.equal(nowList([item({ body: { stav: "moje" } })], T).length, 0);
  assert.equal(nowList([item({ body: { stav: "moje" }, priority: 2 })], T).length, 1);
  assert.equal(eventOfChange({ id: "i", kind: "ticket", owner: null, before: null, after: { status: "open", priority: 0 } }), null);
  assert.deepEqual(eventOfChange({ id: "i", kind: "ticket", owner: null, before: null, after: { status: "open", priority: 2 } }), { kind: "urgent", itemId: "i" });
});

test("Teď's Jira panel: rozdělané → review → moje → nezařazené ze Selected, priority first, at most 8 rows", async () => {
  const { nowTicketGroups } = await import("../../src/lib/tickets.ts");
  const t = (key: string, stav: string, priorita: string, status: Item["status"] = "open") => item({ key, body: { jira: key, stav, priorita }, status });
  const items = [
    ...Array.from({ length: 10 }, (_, i) => t(`V-${i + 1}`, "volne", i === 9 ? "Highest" : "Low")),
    t("M-1", "moje", "Medium"), t("M-2", "moje", "High"),
    t("R-1", "review", "Low"),
    t("D-1", "rozdelane", "High"), t("D-2", "rozdelane", "Low", "done"),
    item({ key: "todo", kind: "todo", body: { stav: "moje" } }),
  ];
  const r = nowTicketGroups(items);
  assert.equal(r.total, 14);
  assert.equal(r.shown, 8);
  assert.deepEqual(r.groups.map((g) => [g.label, g.count, g.items.map((i) => i.key)]), [
    ["Rozdělané", 1, ["D-1"]],
    ["V review", 1, ["R-1"]],
    ["Moje k udělání", 2, ["M-2", "M-1"]],
    ["Nezařazené ze Selected", 10, ["V-10", "V-1", "V-2", "V-3"]],
  ]);
  assert.deepEqual(nowTicketGroups([]), { groups: [], total: 0, shown: 0 });
});
