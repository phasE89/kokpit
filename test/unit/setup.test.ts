/** A project's first setup (migration 026): its state read against the time, and the tabs it shows meanwhile. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SETUP_TABS, TABS, projectTabs, setupOf, visibleTabs, type Project } from "../../src/lib/model.ts";

const NOW = "2026-12-09T12:00:00.000Z";
const p = (extra: Partial<Project> = {}): Project => ({
  id: "a", slug: "a", name: "A", color: "#123456", color2: null, description: "", sort: 0, areas: [], links: [], primaryMetric: null,
  heartbeatAt: null, archived: false, tokenHint: null, tokenCreatedAt: null, logoHash: null, unreadMsgs: 0, push: true, tabs: null,
  nowTickets: false, work: { model: null, effort: null, at: null }, ...extra,
});

test("setup: null = waiting for the session, a future time = running, a past time or missing = done", () => {
  assert.equal(setupOf(p({ setupDoneAt: null }), NOW), "waiting");
  assert.equal(setupOf(p({ setupDoneAt: "2026-12-09T12:20:00.000Z" }), NOW), "running");
  assert.equal(setupOf(p({ setupDoneAt: "2026-12-09T11:59:59.000Z" }), NOW), null);
  assert.equal(setupOf(p({ setupDoneAt: NOW }), NOW), null, "the moment itself is done");
  assert.equal(setupOf(p(), NOW), null, "data from before the migration");
  assert.equal(setupOf(p({ setupDoneAt: "nonsense" }), NOW), null, "an unreadable time never blocks the project");
});

test("setup: the timeout is read against the clock — the same project is done once its time has come", () => {
  const q = p({ setupDoneAt: "2026-12-09T12:30:00.000Z" });
  assert.equal(setupOf(q, "2026-12-09T12:29:00.000Z"), "running");
  assert.equal(setupOf(q, "2026-12-09T12:31:00.000Z"), null);
});

test("setup: Kokpit's own project and a removed one are never in setup", () => {
  assert.equal(setupOf(p({ setupDoneAt: null, isSelf: true }), NOW), null);
  assert.equal(setupOf(p({ setupDoneAt: null, archived: true }), NOW), null);
});

test("setup: only Teď and Zprávy meanwhile; afterwards the chosen or the default tabs", () => {
  assert.deepEqual(SETUP_TABS, ["ted", "zpravy"]);
  assert.deepEqual(projectTabs(p({ setupDoneAt: null, tabs: ["ted", "ukoly", "stav"] }), [], NOW), ["ted", "zpravy"]);
  assert.deepEqual(projectTabs(p({ setupDoneAt: "2026-12-09T11:00:00.000Z", tabs: ["ted", "ukoly", "stav"] }), [], NOW), ["ted", "ukoly", "stav"]);
  assert.deepEqual(projectTabs(p(), [], NOW), visibleTabs(p(), []));
  assert.deepEqual(projectTabs(p(), [], NOW), TABS.filter((t) => !["jira", "prispevky", "fb", "skupiny", "komentare", "poptavky", "rust"].includes(t)));
  // Příspěvky by default only while the project has a post that is not taken down (like Jira with open tickets)
  const post = (status: "open" | "done" | "dropped") => ({ kind: "post" as const, status });
  assert.ok(visibleTabs(p(), [post("open")]).includes("prispevky"));
  assert.ok(visibleTabs(p(), [post("done")]).includes("prispevky"));
  assert.ok(!visibleTabs(p(), [post("dropped")]).includes("prispevky"));
  assert.ok(!visibleTabs(p({ tabs: ["ted", "ukoly"] }), [post("open")]).includes("prispevky"), "his choice wins");
});
