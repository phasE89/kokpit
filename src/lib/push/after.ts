/**
 * Route handlers: send the push events of a successful write after the response (never delays the session's API call).
 * When the 2-minute brake held something back, the same callback waits for the end of the window and sends it then —
 * so the last message of a quick pair ("on it", then "done" a minute later) is announced too, at most 2 minutes late.
 */
import "server-only";
import { after } from "next/server";
import type { Sql } from "../db.ts";
import type { Project } from "../model.ts";
import type { PushEvent } from "./events.ts";
import { flushHeld, heldWait, sendPush } from "./send.ts";

export function pushAfter(sql: Sql, project: Project, events: PushEvent[]): void {
  if (!events.length) return;
  after(async () => {
    try {
      const out = await sendPush(sql, project, events);
      if (!Object.values(out).includes("held")) return;
      const wait = await heldWait(sql, project.id);
      if (!wait) return;
      await new Promise((r) => setTimeout(r, wait + 500));
      await flushHeld(sql, project, events);
    } catch (e) { console.error("push error", (e as Error).message); }
  });
}
