/** Wording of a Claude limit event (pure; the page and the push use the same words). */
import { t, tk } from "./i18n.ts";
import { resetText } from "./usage.ts";

export type LimitView = { kind: "exhausted" | "restored" | "warning"; window: "five_hour" | "week"; resetsAt: string | null; resolvedAt?: string | null };

const WIN: Record<LimitView["window"], string> = { five_hour: "5 h", week: tk("týden") };

/** "Limit Claude vyčerpán (5 h) · obnoví se v 18:00", "Limit Claude obnoven (týden)", "Limit Claude na 90 % (5 h) · …". */
export function limitText(e: LimitView, now: string): string {
  const reset = e.resetsAt && Date.parse(e.resetsAt) > Date.parse(now) ? ` · ${t("obnoví se {when}", { when: resetText(e.resetsAt, now) })}` : "";
  const win = t(WIN[e.window]);
  if (e.kind === "restored") return t("Limit Claude obnoven ({win})", { win });
  if (e.kind === "warning") return `${t("Limit Claude na 90\u00a0% ({win})", { win })}${e.resolvedAt ? "" : reset}`;
  return `${t("Limit Claude vyčerpán ({win})", { win })}${e.resolvedAt ? ` · ${t("už obnoven")}` : reset}`;
}
