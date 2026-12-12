/** Route handlers: send the push events of a successful write after the response (never delays the session's API call). */
import "server-only";
import { after } from "next/server";
import type { Sql } from "../db.ts";
import type { Project } from "../model.ts";
import type { PushEvent } from "./events.ts";
import { sendPush } from "./send.ts";

export function pushAfter(sql: Sql, project: Project, events: PushEvent[]): void {
  if (!events.length) return;
  after(async () => {
    try { await sendPush(sql, project, events); } catch (e) { console.error("push error", (e as Error).message); }
  });
}
