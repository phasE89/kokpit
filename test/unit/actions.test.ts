/**
 * The owner's server actions and quiet polls (src/lib/quiet.ts): every action wakes the projects' watchers unless it
 * is listed here as one that only reads. A new action that writes can therefore never leave a watcher on an old answer;
 * taking an action out of the waking ones means adding it to this list — after checking that it changes nothing a
 * watcher is told (`GET /api/v1/pending`: answered decisions and ideas, tasks and messages for the session, the
 * project's work settings, the language of Kokpit's own words).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const READS = [
  "auditAction", "connectRequestAction", "detailAction", "historyAction", "ideasAction", "itemFullAction", "logAction",
  "mailDaysAction", "messagesAction", "numbersBoardAction", "permitsAction", "secondFactorAction", "threadAction", "workSettingsAction",
];

test("owner actions: only the listed read-only ones leave the watchers asleep", () => {
  const src = readFileSync(new URL("../../src/app/actions.ts", import.meta.url), "utf8");
  const parts = src.split(/\n(?=export async function )/).slice(1);
  const names = parts.map((p) => /^export async function (\w+)/.exec(p)![1]);
  assert.ok(names.length > 40, "the actions were found");
  const asleep = parts.filter((p) => /,\s*false,\s*false\)/.test(p.slice(0, p.indexOf("\n}\n") + 1))).map((p) => /^export async function (\w+)/.exec(p)![1]);
  assert.deepEqual(asleep.sort(), [...READS].sort());
  // what the owner does most must wake: an answer, a message, a task, the work settings
  for (const must of ["answerAction", "answerIdeaAction", "sendMessageAction", "addTodoAction", "setTodoAction", "setWorkSettingsAction", "regenerateTokenAction", "setAppearanceAction"])
    assert.ok(names.includes(must) && !asleep.includes(must), must);
  // the wake itself: after the owner is verified, also when the action failed, by default
  assert.match(src, /async function run<T extends object>\(fn: \(ip: string\) => Promise<T>, write = true, wakes = true\)/);
  assert.match(src, /finally \{\s*if \(owner && wakes\) await wakeAll\(\);/);
});
