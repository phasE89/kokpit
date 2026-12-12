/**
 * The project's agent (migration 028, src/lib/agent.ts): which agent a project resolves to, its words in both
 * languages and every case, the long tier for an unknown agent, the program, the agent of several projects, and the
 * cleaning of the name a client reports.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_MAX, CLAUDE, UNKNOWN, agentOf, agentOfAll, agentVars, cleanAgent, type Agent } from "../../src/lib/agent.ts";
import { setLang, t } from "../../src/lib/i18n.ts";

const HB = "2026-12-09T10:00:00Z";
const named = (name: string): Agent => ({ kind: "named", name });
const forms = (a: Agent, tier: "short" | "long" = "short") => {
  const v = agentVars(a, tier);
  return [v.agent, v.agent2, v.agent3, v.agent4, v.agent7];
};
const inEnglish = <T>(f: () => T): T => { setLang("en"); try { return f(); } finally { setLang("cs"); } };

test("agent: a name wins; \"\" is generic; null is Claude after any heartbeat, unknown before one", () => {
  assert.deepEqual(agentOf({ agent: "Codex", heartbeatAt: null }), named("Codex"));
  assert.deepEqual(agentOf({ agent: "Codex", heartbeatAt: HB }), named("Codex"));
  assert.deepEqual(agentOf({ agent: "", heartbeatAt: HB }), { kind: "generic" });
  assert.deepEqual(agentOf({ agent: "", heartbeatAt: null }), { kind: "generic" });
  assert.deepEqual(agentOf({ agent: null, heartbeatAt: HB }), CLAUDE);
  assert.deepEqual(agentOf({ heartbeatAt: HB }), CLAUDE, "data from before the column");
  assert.deepEqual(agentOf({ agent: null, heartbeatAt: null }), UNKNOWN);
});

test("agent: Czech cases — nominative, genitive, dative, accusative, instrumental", () => {
  assert.deepEqual(forms(CLAUDE), ["Claude", "Clauda", "Claudovi", "Clauda", "Claudem"]);
  assert.deepEqual(forms(named("Codex")), ["Codex", "Codexu", "Codexu", "Codex", "Codexem"]);
  assert.deepEqual(forms(named("codex")), ["Codex", "Codexu", "Codexu", "Codex", "Codexem"], "the known names in any letter case");
  assert.deepEqual(forms(named("Gemini")), ["Gemini", "Gemini", "Gemini", "Gemini", "Gemini"]);
  assert.deepEqual(forms({ kind: "generic" }), ["agent", "agenta", "agentovi", "agenta", "agentem"]);
  assert.deepEqual(forms({ kind: "generic", plural: true }), ["agenti", "agentů", "agentům", "agenty", "agenty"]);
  const v = agentVars({ kind: "generic" });
  assert.deepEqual([v.Agent, v.Agent2, v.Agent3, v.Agent4, v.Agent7], ["Agent", "Agenta", "Agentovi", "Agenta", "Agentem"]);
});

test("agent: unknown is generic in short labels and the enumeration in instructions", () => {
  assert.deepEqual(forms(UNKNOWN), ["agent", "agenta", "agentovi", "agenta", "agentem"]);
  assert.deepEqual(forms(UNKNOWN, "long"), [
    "Claude, Codex nebo jiný agent, kterého používáš",
    "Clauda, Codexu nebo jiného agenta, kterého používáš",
    "Claudovi, Codexu nebo jinému agentovi, kterého používáš",
    "Clauda, Codex nebo jiného agenta, kterého používáš",
    "Claudem, Codexem nebo jiným agentem, kterého používáš",
  ]);
  assert.deepEqual(forms(CLAUDE, "long"), forms(CLAUDE), "a known agent is the same in both tiers");
  assert.deepEqual(forms({ kind: "generic" }, "long"), forms({ kind: "generic" }));
});

test("agent: the program to start", () => {
  const p = (a: Agent, tier: "short" | "long" = "short") => { const v = agentVars(a, tier); return [v.program, v.program4]; };
  assert.deepEqual(p(CLAUDE), ["Claude Code", "Claude Code"]);
  assert.deepEqual(p(named("Codex")), ["Codex", "Codex"]);
  assert.deepEqual(p(named("Gemini")), ["Gemini", "Gemini"]);
  const any = ["Claude Code, Codex nebo jiný agent, kterého používáš", "Claude Code, Codex nebo jiného agenta, kterého používáš"];
  assert.deepEqual(p(UNKNOWN, "long"), any);
  assert.deepEqual(p(UNKNOWN), any);
  assert.deepEqual(p({ kind: "generic" }), any);
});

test("agent: English keeps the name; generic is the agent; unknown enumerates", () => {
  inEnglish(() => {
    assert.deepEqual(forms(CLAUDE), ["Claude", "Claude", "Claude", "Claude", "Claude"]);
    assert.deepEqual(forms(named("codex")), ["Codex", "Codex", "Codex", "Codex", "Codex"]);
    assert.deepEqual(forms(named("Gemini")), ["Gemini", "Gemini", "Gemini", "Gemini", "Gemini"]);
    assert.equal(agentVars({ kind: "generic" }).agent3, "the agent");
    assert.equal(agentVars({ kind: "generic" }).Agent, "The agent");
    assert.equal(agentVars({ kind: "generic", plural: true }).agent2, "the agents");
    assert.equal(agentVars(UNKNOWN).agent, "the agent");
    assert.equal(agentVars(UNKNOWN, "long").agent3, "Claude, Codex or whichever agent you use");
    assert.equal(agentVars(UNKNOWN, "long").program4, "Claude Code, Codex or whichever agent you use");
    assert.equal(agentVars(CLAUDE).program4, "Claude Code");
  });
});

test("agent: the words fill a sentence in both languages", () => {
  assert.equal(t("Napiš {agent3}…", agentVars(named("Codex"))), "Napiš Codexu…");
  assert.equal(t("{Agent} je u toho", agentVars({ kind: "generic" })), "Agent je u toho");
  assert.equal(t("Čeká na {agent4}: {n}", { ...agentVars(CLAUDE), n: 2 }), "Čeká na Clauda: 2");
  inEnglish(() => {
    assert.equal(t("Napiš {agent3}…", agentVars(named("Codex"))), "Write to Codex…");
    assert.equal(t("{Agent} je u toho", agentVars({ kind: "generic" })), "The agent is on it");
  });
});

test("agent of several projects: the named agent they share, else generic (plural for two or more)", () => {
  const p = (agent: string | null, heartbeatAt: string | null = HB, archived = false) => ({ agent, heartbeatAt, archived });
  assert.deepEqual(agentOfAll([p(null), p("Claude")]), CLAUDE, "an old client counts as Claude");
  assert.deepEqual(agentOfAll([p("Codex"), p("codex")]), named("Codex"));
  assert.deepEqual(agentOfAll([p("Codex"), p(null)]), { kind: "generic", plural: true });
  assert.deepEqual(agentOfAll([p("Codex"), p("")]), { kind: "generic", plural: true });
  assert.deepEqual(agentOfAll([p("Codex"), p("Claude", HB, true)]), named("Codex"), "a removed project does not count");
  assert.deepEqual(agentOfAll([p("Codex"), p(null, null)]), named("Codex"), "a project never connected does not count");
  assert.deepEqual(agentOfAll([p("")]), { kind: "generic", plural: false });
  assert.deepEqual(agentOfAll([]), { kind: "generic", plural: false });
  assert.deepEqual(forms(agentOfAll([p("Codex"), p(null)])), ["agenti", "agentů", "agentům", "agenty", "agenty"]);
});

test("agent name from the client: trimmed, collapsed, letters (accented too), digits, space and .-_+, at most 24", () => {
  assert.equal(cleanAgent("Codex"), "Codex");
  assert.equal(cleanAgent("  Claude   Code \n"), "Claude Code");
  assert.equal(cleanAgent("Gemini 2.5-pro_x+"), "Gemini 2.5-pro_x+");
  assert.equal(cleanAgent("Šimon Ágent"), "Šimon Ágent");
  assert.equal(cleanAgent(""), "");
  assert.equal(cleanAgent("x".repeat(AGENT_MAX)), "x".repeat(AGENT_MAX));
  assert.equal(cleanAgent("x".repeat(AGENT_MAX + 1)), "");
  for (const bad of ["<b>Claude</b>", "Claude\u0000", "a/b", "rm -rf *", "Claude;", "‮edualC", "😀"]) assert.equal(cleanAgent(bad), "", bad);
  for (const bad of [null, undefined, 5, true, {}, ["Codex"]]) assert.equal(cleanAgent(bad), "");
});
