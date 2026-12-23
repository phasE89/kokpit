"use client";
/** Kind of an item as an icon and a word (the word for screen readers, tooltips and the detail header). */
import { IconCalendar, IconDecision, IconDone, IconFlagPlan, IconIdea, IconLog, IconMegaphone, IconReply, IconStep, IconTicket, IconTile, IconTodo } from "../Icons";
import type { Item } from "@/lib/model";
import { t } from "@/lib/i18n";

export type KindKey = "decision" | "step" | "reply" | "todo" | "event" | "tile" | "log" | "plan" | "done" | "idea" | "ticket" | "post" | "social";

export function kindOf(it: Pick<Item, "kind" | "body" | "status">): { k: KindKey; label: string } {
  if (it.kind === "decision") {
    const d = it.body.druh;
    if (d === "krok") return { k: "step", label: t("Krok pro tebe") };
    if (d === "odpověď") return { k: "reply", label: t("Odpověď ke schválení") };
    return { k: "decision", label: t("Rozhodnutí") };
  }
  if (it.kind === "todo") return { k: "todo", label: t("Úkol") };
  if (it.kind === "event") return { k: "event", label: t("Termín") };
  if (it.kind === "tile") return { k: "tile", label: t("Stav") };
  if (it.kind === "plan") return { k: "plan", label: t("Plán") };
  if (it.kind === "idea") return { k: "idea", label: t("Návrh") };
  if (it.kind === "ticket") return { k: "ticket", label: t("Ticket") };
  if (it.kind === "post") return { k: "post", label: t("Příspěvek") };
  if (it.kind === "thread") return { k: "social", label: t("Konverzace") };
  if (it.kind === "group") return { k: "social", label: t("Skupina") };
  if (it.kind === "comment") return { k: "social", label: t("Komentář") };
  if (it.kind === "lead") return { k: "social", label: t("Poptávka") };
  return { k: "log", label: t("Záznam") };
}

const ICON = { social: IconMegaphone, post: IconMegaphone, ticket: IconTicket, idea: IconIdea, decision: IconDecision, step: IconStep, reply: IconReply, todo: IconTodo, event: IconCalendar, tile: IconTile, log: IconLog, plan: IconFlagPlan, done: IconDone };

export function KindIcon({ kind, size = 18 }: { kind: KindKey; size?: number }) {
  const I = ICON[kind];
  return <I size={size} />;
}
