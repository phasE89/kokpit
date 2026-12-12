import { test } from "node:test";
import assert from "node:assert/strict";
import { inkOn, isDesk, lookAttrs, LOOKS, parseLook, SHEET_DOC, SHEET_EXT, SHEET_ICON } from "../../src/lib/look.ts";
import { clipping, pileDepth, pileOf, upcoming } from "../../src/lib/desk.ts";
import type { Item } from "../../src/lib/model.ts";

let seq = 0;
function item(p: Partial<Item>): Item {
  seq++;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, "0")}`, projectId: "p1", kind: "todo", key: `k${seq}`, owner: "martin",
    area: null, grp: null, title: `Položka ${seq}`, body: {}, status: "open", priority: 0, due: null, sort: 0, answer: null,
    answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude",
    createdAt: "2026-11-20T10:00:00.000000Z", updatedAt: "2026-11-27T10:00:00.000000Z", ...p,
  };
}
const T = "2026-12-02";

test("look: cookie value → look, unknown is the default", () => {
  assert.equal(parseLook("klubovna"), "klubovna");
  assert.equal(parseLook(undefined), "klasicky");
  assert.equal(parseLook(""), "klasicky");
  assert.equal(parseLook("KLUBOVNA"), "klasicky");
  assert.equal(parseLook("<script>"), "klasicky");
});

test("look: a scene is the Klubovna layout with its own data-tema; Klasický carries nothing", () => {
  assert.deepEqual(lookAttrs("klasicky"), {});
  assert.deepEqual(lookAttrs("klubovna"), { look: "klubovna" });
  for (const scene of ["stul"] as const) {
    assert.equal(parseLook(scene), scene);
    assert.deepEqual(lookAttrs(scene), { look: "klubovna", tema: scene });
    assert.equal(isDesk(scene), true);
  }
  assert.equal(isDesk("klubovna"), true);
  assert.equal(isDesk("klasicky"), false);
  // every look says what <html> carries, and only Klasický is the plain board
  for (const l of LOOKS) assert.equal(isDesk(l), lookAttrs(l).look === "klubovna");
});

test("look: Tabulka is the plain board in a spreadsheet frame — not a desk, its own data-look, a neutral tab", () => {
  assert.equal(parseLook("tabulka"), "tabulka");
  assert.equal(isDesk("tabulka"), false);
  assert.deepEqual(lookAttrs("tabulka"), { look: "tabulka" });
  assert.ok(LOOKS.includes("tabulka"));
  // the browser tab must not say "Kokpit"
  assert.doesNotMatch(`${SHEET_DOC}${SHEET_EXT}`, /kokpit/i);
  assert.match(SHEET_ICON, /^\/[a-z]+\.svg$/);
});

test("look: readable ink on a project colour", () => {
  assert.equal(inkOn("#0C2340"), "#ffffff"); // navy
  assert.equal(inkOn("#E79D20"), "#14161c"); // orange: dark text
  assert.equal(inkOn("#ffffff"), "#14161c");
  assert.equal(inkOn("nonsense"), "#ffffff");
});

test("desk: the ticket is the nearest dated thing from today; overdue and closed left out", () => {
  const late = item({ kind: "event", due: "2026-12-01", title: "po termínu" });
  const done = item({ kind: "event", due: "2026-12-02", status: "done" });
  const claude = item({ kind: "todo", owner: "claude", due: "2026-12-02" });
  const laterToday = item({ kind: "event", due: T, body: { cas: "18:00" } });
  const morning = item({ kind: "event", due: T, body: { cas: "08:32" } });
  const myTodoToday = item({ kind: "todo", due: T });
  const answered = item({ kind: "decision", due: T, status: "answered" });
  const tomorrow = item({ kind: "decision", due: "2026-12-03" });
  const got = upcoming([late, done, claude, laterToday, morning, myTodoToday, answered, tomorrow], T);
  assert.deepEqual(got.map((i) => i.id), [morning.id, laterToday.id, myTodoToday.id, tomorrow.id]);
  assert.equal(upcoming([late], T).length, 0);
  assert.equal(upcoming([morning, laterToday, tomorrow], T, 2).length, 2);
});

test("desk: the pile keeps the order of the Teď list and its height is capped", () => {
  const a = item({ kind: "decision" }), b = item({ kind: "todo" }), c = item({ kind: "decision" }), d = item({ kind: "decision", status: "answered" });
  assert.deepEqual(pileOf([a, b, c, d]).map((i) => i.id), [a.id, c.id]);
  assert.equal(pileDepth(0), 0);
  assert.equal(pileDepth(1), 0);
  assert.equal(pileDepth(3), 2);
  assert.equal(pileDepth(40), 5);
});

test("desk: a message as a clipping — first sentence is the headline", () => {
  assert.deepEqual(clipping("Ozvalo se 14 oddílů. Devět si založilo účet."), { head: "Ozvalo se 14 oddílů.", rest: "Devět si založilo účet." });
  assert.deepEqual(clipping("Ozvalo se **14 oddílů**:\n- 9 si založilo účet"), { head: "Ozvalo se 14 oddílů:", rest: "- 9 si založilo účet" });
  assert.deepEqual(clipping("   "), { head: "", rest: "" });
  const long = clipping(`${"slovo ".repeat(40)}konec.`);
  assert.ok(long.head.length <= 91 && long.head.endsWith("…"), long.head);
});
