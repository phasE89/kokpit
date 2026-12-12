/**
 * The agent working in a project — Claude, Codex or another — and how the interface names it (migration 028). The
 * one place that knows the names and their Czech grammar; pure.
 *
 * Resolution (`agentOf`): `projects.agent` non-empty → that name; "" → generic ("agent": the client could not tell);
 * null with a heartbeat ever → Claude (every client before the column was Claude Code's); null without one → unknown.
 *
 * Placeholders in a Czech text, filled from `agentVars()`:
 *   `{agent}` nominative, `{agent2}` genitive, `{agent3}` dative, `{agent4}` accusative, `{agent7}` instrumental —
 *   the number is the Czech case. A capital first letter (`{Agent}`, `{Agent3}`…) = the same form capitalised, for the
 *   start of a sentence. `{program}` / `{program4}` (`{Program}`…) = the program the owner starts, nominative /
 *   accusative ("Claude Code", "Codex"…).
 *   `t("{Agent} je u toho · {when}", { ...agentVars(a), when })`, `t("Napiš {agent3}…", agentVars(a))`.
 * English fills the same places with the name unchanged; generic is "the agent" ("The agent").
 *
 * Unknown has two tiers: `short` (chips, buttons, placeholders, headings) words it like generic; `long` (instructions,
 * onboarding sentences) enumerates — "Claudovi, Codexu nebo jinému agentovi, kterého používáš". The program of a
 * generic or unknown agent is always the enumeration ("Claude Code, Codex nebo jiného agenta, kterého používáš").
 * Never put the long tier into a chip, a button or a placeholder.
 */
import { getLang } from "./i18n.ts";

export type Agent = { kind: "named"; name: string } | { kind: "generic"; plural?: boolean } | { kind: "unknown" };
export type Tier = "short" | "long";

/** The longest name stored (`projects.agent`). */
export const AGENT_MAX = 24;
const NAME_RE = /^[\p{L}\p{M}\p{Nd} ._+-]*$/u;

/**
 * A name the client sent (`POST /heartbeat {agent}`): trimmed, inner whitespace collapsed; letters (accented too),
 * digits, space and `.-_+`, at most 24 characters. Anything else — another type, other characters, longer — is "".
 */
export function cleanAgent(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.normalize("NFC").replace(/\s+/g, " ").trim();
  return s.length <= AGENT_MAX && NAME_RE.test(s) ? s : "";
}

export const CLAUDE: Agent = { kind: "named", name: "Claude" };
/** Before any agent is known (adding a project, connecting a folder). */
export const UNKNOWN: Agent = { kind: "unknown" };

/** The agent of a project (see the top of this file). */
export function agentOf(p: { agent?: string | null; heartbeatAt: string | null }): Agent {
  if (p.agent) return { kind: "named", name: p.agent };
  if (p.agent === "") return { kind: "generic" };
  return p.heartbeatAt ? CLAUDE : { kind: "unknown" };
}

const key = (name: string) => name.toLocaleLowerCase("en");

/**
 * The agent for a text about several projects (Přehled's headings, Nastavení): the named agent all projects not
 * removed resolve to; otherwise generic — plural when two or more projects have an agent. Projects never connected
 * (unknown) do not count.
 */
export function agentOfAll(projects: { agent?: string | null; heartbeatAt: string | null; archived?: boolean }[]): Agent {
  const known = projects.filter((p) => !p.archived).map(agentOf).filter((a) => a.kind !== "unknown");
  const first = known[0];
  if (first?.kind === "named" && known.every((a) => a.kind === "named" && key(a.name) === key(first.name))) return first;
  return { kind: "generic", plural: known.length > 1 };
}

/** Czech forms: nominative, genitive, dative, accusative, instrumental. */
type Forms = [string, string, string, string, string];
const KNOWN: Record<string, { cs: Forms; program: string }> = {
  claude: { cs: ["Claude", "Clauda", "Claudovi", "Clauda", "Claudem"], program: "Claude Code" },
  codex: { cs: ["Codex", "Codexu", "Codexu", "Codex", "Codexem"], program: "Codex" },
};
const GENERIC: Forms = ["agent", "agenta", "agentovi", "agenta", "agentem"];
const GENERIC_PL: Forms = ["agenti", "agentů", "agentům", "agenty", "agenty"];
const YOURS = "kterého používáš";
const ANY: Forms = [
  `Claude, Codex nebo jiný agent, ${YOURS}`,
  `Clauda, Codexu nebo jiného agenta, ${YOURS}`,
  `Claudovi, Codexu nebo jinému agentovi, ${YOURS}`,
  `Clauda, Codex nebo jiného agenta, ${YOURS}`,
  `Claudem, Codexem nebo jiným agentem, ${YOURS}`,
];
const ANY_PROGRAM: [string, string] = [`Claude Code, Codex nebo jiný agent, ${YOURS}`, `Claude Code, Codex nebo jiného agenta, ${YOURS}`];
const ANY_EN = "Claude, Codex or whichever agent you use";
const ANY_PROGRAM_EN = "Claude Code, Codex or whichever agent you use";

export type AgentVars = {
  agent: string; agent2: string; agent3: string; agent4: string; agent7: string;
  Agent: string; Agent2: string; Agent3: string; Agent4: string; Agent7: string;
  program: string; program4: string; Program: string; Program4: string;
};

const cap = (s: string) => s.charAt(0).toLocaleUpperCase("cs") + s.slice(1);

/** The words of `a` in the current language for the placeholders above; `tier` "long" only in instruction sentences. */
export function agentVars(a: Agent, tier: Tier = "short"): AgentVars {
  const en = getLang() === "en";
  const known = a.kind === "named" ? KNOWN[key(a.name)] : undefined;
  const any = a.kind === "unknown" && tier === "long";
  let f: Forms;
  const same = (s: string): Forms => [s, s, s, s, s];
  if (a.kind === "named") f = known ? (en ? same(known.cs[0]) : known.cs) : same(a.name);
  else if (any) f = en ? same(ANY_EN) : ANY;
  else if (en) f = same(a.kind === "generic" && a.plural ? "the agents" : "the agent");
  else f = a.kind === "generic" && a.plural ? GENERIC_PL : GENERIC;
  const named = a.kind === "named" ? (known?.program ?? a.name) : null;
  const program: [string, string] = named ? [named, named] : en ? [ANY_PROGRAM_EN, ANY_PROGRAM_EN] : ANY_PROGRAM;
  return {
    agent: f[0], agent2: f[1], agent3: f[2], agent4: f[3], agent7: f[4],
    Agent: cap(f[0]), Agent2: cap(f[1]), Agent3: cap(f[2]), Agent4: cap(f[3]), Agent7: cap(f[4]),
    program: program[0], program4: program[1], Program: cap(program[0]), Program4: cap(program[1]),
  };
}
