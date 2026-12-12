import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answerError, decisionOf, groupTiles, headline, logByDay, nowHeadline, nowList, parseAreas, parseRoute, primaryOption,
  routePath, sessionOf, sortTodos, tabCounts, timeline, urgencyOf, waitingOnClaude, type Item,
} from "../../src/lib/model.ts";
import { ago, dayDiff, dayHeading, dayShort, dueInfo, plusDays, pragueDay } from "../../src/lib/time.ts";
import { cleanLine, cleanText, czTypo, num, plural, signed } from "../../src/lib/text.ts";
import { pgTimestamp } from "../../src/lib/db.ts";

const NB = " ";
let seq = 0;
function item(p: Partial<Item>): Item {
  seq++;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, "0")}`, projectId: "p1", kind: "todo", key: `k${seq}`, owner: "martin",
    area: null, grp: null, title: `Položka ${seq}`, body: {}, status: "open", priority: 0, due: null, sort: 0, answer: null,
    answerNote: null, answeredAt: null, result: null, doneAt: null, createdBy: "claude",
    createdAt: `2026-11-${String(10 + (seq % 15)).padStart(2, "0")}T10:00:00.000000Z`, updatedAt: "2026-11-27T10:00:00.000000Z", ...p,
  };
}
const T = "2026-11-27";

test("time: days, labels, deadlines", () => {
  assert.equal(dayDiff("2026-11-27", "2026-12-01"), 4);
  assert.equal(plusDays("2026-12-30", 3), "2027-01-02");
  assert.equal(dayShort("2026-11-27", T), `pá${NB}27.${NB}11.`);
  assert.equal(dayShort("2027-01-04", T), `po${NB}4.${NB}1.${NB}2027`);
  assert.equal(dueInfo("2026-11-27", T).text, "dnes");
  assert.equal(dueInfo("2026-11-28", T).text, "zítra");
  assert.equal(dueInfo("2026-11-30", T).text, `za${NB}3${NB}dny`);
  assert.equal(dueInfo("2026-12-04", T).text, `za${NB}7${NB}dní`);
  assert.deepEqual([dueInfo("2026-11-26", T).text, dueInfo("2026-11-26", T).overdue], ["včera", true]);
  assert.equal(dueInfo("2026-11-20", T).text, `před${NB}7${NB}dny`);
  assert.equal(dayHeading("2026-11-28", T), "Zítra");
  // Prague day across midnight UTC (23:30 UTC on 27. 11. is already 28. 11. in Prague)
  assert.equal(pragueDay("2026-11-27T23:30:00Z"), "2026-11-28");
  assert.equal(ago("2026-11-27T09:57:00Z", "2026-11-27T10:00:00Z"), `před${NB}3${NB}min`);
  assert.equal(ago("2026-11-27T10:00:00Z", "2026-11-27T10:00:20Z"), "právě teď");
});

test("db: timestamptz text → ISO with microseconds", () => {
  assert.equal(pgTimestamp("2026-11-27 10:00:00.123456+00"), "2026-11-27T10:00:00.123456Z");
  assert.equal(pgTimestamp("2026-11-27 11:00:00.5+01"), "2026-11-27T10:00:00.500000Z");
  assert.equal(pgTimestamp("2026-11-27 15:30:00+05:30"), "2026-11-27T10:00:00.000000Z");
  assert.equal(pgTimestamp("2026-01-01 00:30:00.000001-02"), "2026-01-01T02:30:00.000001Z");
});

test("text: cleaning, plural, typography, numbers", () => {
  assert.equal(cleanLine("  a‮b​c\n d\t\te  "), "abc d e");
  assert.equal(cleanLine("x\u0000y z"), "xyz");
  assert.equal(cleanText("a\r\n\r\n\r\n\r\nb‮ "), "a\n\nb");
  assert.equal(cleanLine(42), "");
  assert.deepEqual([1, 2, 5, 0].map((n) => plural(n, ["věc", "věci", "věcí"])), ["věc", "věci", "věcí", "věcí"]);
  assert.equal(czTypo("Jdu v pondělí a v úterý s Petrem"), `Jdu v${NB}pondělí a${NB}v${NB}úterý s${NB}Petrem`);
  assert.equal(czTypo("Celkem 12 km"), `Celkem 12${NB}km`);
  assert.equal(num(1318), `1${NB}318`);
  assert.equal(signed(-3), "−3");
  assert.equal(signed(12), "+12");
});

test("urgency: red only urgent/overdue, amber today/important", () => {
  assert.deepEqual(urgencyOf(item({ priority: 2 }), T), { rank: 0, stripe: "red", tag: "spěchá" });
  assert.deepEqual(urgencyOf(item({ due: "2026-11-25" }), T), { rank: 1, stripe: "red", tag: "po termínu" });
  assert.deepEqual(urgencyOf(item({ due: T }), T), { rank: 1, stripe: "amber", tag: "dnes" });
  assert.deepEqual(urgencyOf(item({ priority: 1 }), T), { rank: 2, stripe: "amber", tag: null });
  assert.deepEqual(urgencyOf(item({ due: "2026-12-10" }), T), { rank: 3, stripe: "grey", tag: null });
  // a closed item is never overdue; an answered decision is not "po termínu"
  assert.equal(urgencyOf(item({ due: "2026-11-25", status: "done" }), T).tag, null);
  assert.equal(urgencyOf(item({ kind: "decision", due: "2026-11-25", status: "answered" }), T).tag, null);
});

test("nowList: what waits on Martin, ordered by urgency", () => {
  const dec = item({ kind: "decision", owner: null, priority: 0, createdAt: "2026-11-01T00:00:00Z" });
  const urgent = item({ kind: "decision", owner: null, priority: 2 });
  const answered = item({ kind: "decision", owner: null, status: "answered", answer: "a", answeredAt: "2026-11-27T09:00:00Z" });
  const late = item({ kind: "event", owner: null, due: "2026-11-20" });
  const today = item({ kind: "todo", due: T });
  const future = item({ kind: "todo", due: "2026-12-20" });
  const important = item({ kind: "todo", priority: 1 });
  const claudes = item({ kind: "todo", owner: "claude", priority: 2 });
  const futureEvent = item({ kind: "event", owner: null, due: "2026-12-01" });
  const list = nowList([dec, urgent, answered, late, today, future, important, claudes, futureEvent], T);
  assert.deepEqual(list.map((i) => i.id), [urgent.id, late.id, today.id, important.id, dec.id]);
  assert.equal(nowHeadline(list, T), `Čeká na tebe 5${NB}věcí, 2 spěchají.`);
  assert.equal(nowHeadline([], T), "Nic nečeká.");
  assert.deepEqual(headline([urgent], T), { lead: `Čeká na tebe 1${NB}věc`, hot: 1, hotWord: "spěchá" });
  assert.deepEqual(tabCounts([dec, late, today, future, important, claudes, futureEvent], T), { ted: 4, ukoly: 3, terminy: 1 });
  assert.deepEqual(waitingOnClaude([dec, answered]).map((i) => i.id), [answered.id]);
});

test("sortTodos and timeline", () => {
  const a = item({ due: "2026-12-05" });
  const b = item({ due: "2026-11-25" });
  const c = item({ due: T });
  const d = item({ priority: 2 });
  const e = item({ status: "done", doneAt: "2026-11-26T10:00:00Z" });
  const f = item({ status: "dropped", doneAt: "2026-11-27T08:00:00Z" });
  const s = sortTodos([a, b, c, d, e, f], T);
  assert.deepEqual(s.open.map((i) => i.id), [b.id, c.id, d.id, a.id]);
  assert.deepEqual(s.closed.map((i) => i.id), [f.id, e.id]);
  const ev = item({ kind: "event", owner: null, due: "2026-12-03" });
  const far = item({ kind: "event", owner: null, due: "2026-12-30" });
  const tl = timeline([a, b, c, ev, far, item({ kind: "todo", owner: "claude", due: T })], T, 14);
  assert.equal(tl.days.length, 14);
  assert.deepEqual(tl.overdue.map((i) => i.id), [b.id]);
  assert.deepEqual(tl.days[0].items.map((i) => i.id), [c.id]);
  assert.equal(tl.days[6].items[0].id, ev.id);
  assert.equal(tl.days.flatMap((d) => d.items).length, 3);
});

test("decisions: options, tones, images, answer check", () => {
  const png = `data:image/png;base64,${Buffer.alloc(100).toString("base64")}`;
  const big = `data:image/png;base64,${Buffer.alloc(41 * 1024).toString("base64")}`;
  const d = decisionOf(item({
    kind: "decision",
    body: {
      druh: "krok",
      options: [{ id: "a", label: "A", tone: "primary" }, { id: "b", label: "B", tone: "primary" }, { id: "other", label: "x" },
        { id: " c", label: "C" }, { id: 7, label: "N" }, { id: "a", label: "dup" }, { id: "d", label: "D", tone: "danger" }],
      obrazky: [{ src: png, popis: "ok" }, { src: "https://evil.example/x.png" }, { src: "data:image/svg+xml;base64,PHN2Zz4=" }, { src: big }],
    },
  }));
  assert.equal(d.druh, "Krok pro tebe");
  assert.deepEqual(d.options.map((o) => [o.id, o.tone]), [["a", "primary"], ["b", "neutral"], ["d", "danger"]]);
  assert.equal(primaryOption(d)?.id, "a");
  assert.deepEqual(d.obrazky.map((o) => o.popis), ["ok"]);
  assert.equal(answerError(d, "a", null), null);
  assert.equal(answerError(d, "zzz", null), "Taková volba tu není — obnov stránku.");
  assert.equal(answerError(d, "other", "  "), "Napiš, jak to udělat jinak.");
  assert.equal(answerError(d, "other", "jinak"), null);
  assert.match(answerError(d, "a", "x".repeat(2001)) ?? "", /2000/);
});

test("tiles, session, log, areas, routes", () => {
  const g = groupTiles([
    item({ kind: "tile", grp: "B", sort: 2, title: "y", body: { value: 5, tone: "warn", href: "/\\evil.com" } }),
    item({ kind: "tile", grp: "A", sort: 1, title: "x", body: { value: "ok", href: "https://vercel.com/x" } }),
    item({ kind: "tile", grp: "A", sort: 3, title: "z", body: { tone: "nonsense", href: "javascript:alert(1)" } }),
  ]);
  assert.deepEqual(g.map((x) => x.grp), ["A", "B"]);
  assert.equal(g[0].tiles[0].href, "https://vercel.com/x");
  assert.equal(g[0].tiles[1].href, null);
  assert.equal(g[0].tiles[1].tone, null);
  assert.equal(g[1].tiles[0].href, null);
  assert.equal(g[1].tiles[0].value, "5");
  assert.deepEqual(sessionOf("2026-11-27T09:50:00Z", "2026-11-27T10:00:00Z"), { live: true, minutes: 10 });
  assert.deepEqual(sessionOf("2026-11-27T09:40:00Z", "2026-11-27T10:00:00Z"), { live: false, minutes: 20 });
  assert.deepEqual(sessionOf("2026-11-27T10:05:00Z", "2026-11-27T10:00:00Z"), { live: true, minutes: 0 });
  assert.equal(sessionOf(null, "2026-11-27T10:00:00Z"), null);
  const log = logByDay([
    item({ kind: "log", createdAt: "2026-11-27T08:00:00Z", title: "L1" }),
    item({ kind: "decision", status: "done", doneAt: "2026-11-27T09:00:00Z", title: "D1", result: "ok" }),
    item({ kind: "log", createdAt: "2026-11-26T08:00:00Z", title: "L0" }),
    item({ kind: "decision", status: "open", title: "nope" }),
  ]);
  assert.deepEqual(log.map((d) => [d.day, d.entries.map((e) => e.title)]), [["2026-11-27", ["D1", "L1"]], ["2026-11-26", ["L0"]]]);
  assert.deepEqual(parseAreas([{ code: "CZ", label: "Česko" }, { code: "CZ" }, { code: "bad code" }, { code: "X1", flag: "zz" }]),
    [{ code: "CZ", label: "Česko", flag: null }, { code: "X1", label: "X1", flag: "ZZ" }]);
  assert.deepEqual(parseRoute("/p/vyletnik/cisla"), { view: "project", slug: "vyletnik", tab: "cisla" });
  assert.deepEqual(parseRoute("/p/vyletnik"), { view: "project", slug: "vyletnik", tab: "ted" });
  assert.deepEqual(parseRoute("/p/vyletnik/nesmysl"), { view: "missing" });
  assert.deepEqual(parseRoute("/nastaveni"), { view: "settings" });
  assert.deepEqual(parseRoute("/"), { view: "overview" });
  assert.equal(routePath({ view: "project", slug: "a", tab: "ted" }), "/p/a");
  assert.equal(routePath({ view: "project", slug: "a", tab: "plan" }), "/p/a/plan");
});
