/**
 * The social-network desk beside Příspěvky (migration 039; the owner 22. 12. 2026): what a session of a project's
 * social networks sends, read for the page.
 *   thread  → Zprávy ze sítí: a conversation with the page and our replies
 *   group   → Skupiny: what we wrote into which group
 *   comment → Komentáře: whom we commented as the page
 *   lead    → Poptávky: somebody in a group looks for an opponent or a tournament
 * Růst has no items of its own: followers by day come from the project's metrics, how posts did from their numbers.
 * Each card is a list on the left and the opened thing on the right (a phone: the list, a tap opens it) — the owner:
 * "hlavně ať to není jeden dlouhý feed … první sloupec seznam kontaktů a když na ně kliknu, vpravo se otevře zpráva".
 */
import type { Item, ItemKind, Metric, Series, Tab } from "./model.ts";
import { reactionsOf, postOf } from "./posts.ts";
import { tk } from "./i18n.ts";

export const SOCIAL_KIND: Partial<Record<Tab, ItemKind>> = { fb: "thread", skupiny: "group", komentare: "comment", poptavky: "lead" };
export const SOCIAL_TABS = ["fb", "skupiny", "komentare", "poptavky"] as const;
export type SocialTab = (typeof SOCIAL_TABS)[number];

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const alive = (items: Item[], kind: ItemKind) => items.filter((i) => i.kind === kind && i.status !== "dropped");
/** Newest first by a moment written as "YYYY-MM-DD[THH:MM…]" (a day alone sorts as its midnight). */
const ts = (v: string | null): number => (v ? Date.parse(v.length === 10 ? `${v}T00:00:00` : v.replace(" ", "T")) || 0 : 0);

// ---- which network (the owner 22. 12. 2026: "nepřidávej další taby, ale do tabu přidej možnost zobrazit FB věci a
// IG věci a defaultně asi oboje") ---------------------------------------------------------------------------------

export type Net = "facebook" | "instagram";
export type NetShow = "vse" | Net;
export const NET_LABEL: Record<Net, string> = { facebook: "Facebook", instagram: "Instagram" };
const IG_RE = /insta|(^|[^a-z])ig([^a-z]|$)/i;
/** The network of an item by its `sit`; none said = Facebook (what the cards began with). */
export const netOf = (sit: unknown): Net => (typeof sit === "string" && IG_RE.test(sit) ? "instagram" : "facebook");
const NET_KINDS: ItemKind[] = ["post", "thread", "comment"];
const netOfMetric = (m: Metric): Net => (IG_RE.test(m.key) || IG_RE.test(m.grp) || IG_RE.test(m.label) ? "instagram" : "facebook");
/** Items of one network; kinds that carry no network (groups, leads, everything else) pass. */
export const byNet = (items: Item[], show: NetShow): Item[] => (show === "vse" ? items : items.filter((i) => !NET_KINDS.includes(i.kind) || netOf(i.body.sit) === show));
/** Does the project have things of both networks (then the switch makes sense)? */
export function bothNets(items: Item[], metrics: Metric[]): boolean {
  const seen = new Set<Net>();
  for (const i of items) if (NET_KINDS.includes(i.kind) && i.status !== "dropped") seen.add(netOf(i.body.sit));
  for (const m of metrics) if (FOLLOW_RE.test(m.key) || FOLLOW_RE.test(m.label)) seen.add(netOfMetric(m));
  return seen.size > 1;
}

// ---- Zprávy ze sítí -----------------------------------------------------------------------------------------------

export type ThreadStav = "ceka" | "odpovezeno" | "uzavreno";
export const THREAD_STAV_LABEL: Record<ThreadStav, string> = { ceka: tk("čeká na odpověď"), odpovezeno: tk("odpovězeno"), uzavreno: tk("uzavřeno") };
export type ThreadMsg = { ours: boolean; at: string | null; text: string };
export type Thread = { id: string; key: string | null; who: string; stav: ThreadStav; net: string | null; link: string | null; note: string | null; msgs: ThreadMsg[]; last: ThreadMsg | null; at: string | null; updatedAt: string };

export function threadOf(it: Item): Thread {
  const b = it.body ?? {};
  const msgs: ThreadMsg[] = (Array.isArray(b.zpravy) ? b.zpravy : []).flatMap((m) => {
    const o = m as Record<string, unknown>;
    const text = str(o?.text);
    return text ? [{ ours: o.kdo === "my", at: str(o.kdy), text }] : [];
  });
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  const stav: ThreadStav = b.stav === "odpovezeno" || b.stav === "uzavreno" ? b.stav : "ceka";
  return { id: it.id, key: it.key, who: it.title, stav, net: str(b.sit), link: str(b.odkaz), note: str(b.poznamka), msgs, last, at: last?.at ?? null, updatedAt: it.updatedAt };
}
/** What waits for an answer first, then by the last message, newest first. */
export function threads(items: Item[]): Thread[] {
  return alive(items, "thread").map(threadOf).sort((a, b) => Number(b.stav === "ceka") - Number(a.stav === "ceka") || ts(b.at) - ts(a.at));
}

// ---- Skupiny ---------------------------------------------------------------------------------------------------

export type GroupPostStav = "plan" | "vyslo" | "smazano";
export const GROUP_POST_LABEL: Record<GroupPostStav, string> = { plan: tk("plán"), vyslo: tk("vyšlo"), smazano: tk("smazáno") };
export type GroupPost = { at: string | null; text: string; stav: GroupPostStav; link: string | null; likes: number | null; comments: number | null; note: string | null };
export type Group = { id: string; key: string | null; name: string; link: string | null; country: string | null; members: number | null; note: string | null; posts: GroupPost[]; likes: number; comments: number; at: string | null; updatedAt: string };

export function groupOf(it: Item): Group {
  const b = it.body ?? {};
  const posts: GroupPost[] = (Array.isArray(b.prispevky) ? b.prispevky : []).flatMap((m) => {
    const o = m as Record<string, unknown>;
    const text = str(o?.text);
    if (!text) return [];
    const stav: GroupPostStav = o.stav === "plan" || o.stav === "smazano" ? o.stav : "vyslo";
    return [{ at: str(o.kdy), text, stav, link: str(o.odkaz), likes: int(o.reakce), comments: int(o.komentare), note: str(o.poznamka) }];
  }).sort((a, b) => ts(b.at) - ts(a.at));
  const sum = (k: "likes" | "comments") => posts.reduce((n, x) => n + (x[k] ?? 0), 0);
  return { id: it.id, key: it.key, name: it.title, link: str(b.odkaz), country: str(b.zeme), members: int(b.clenu), note: str(b.poznamka), posts, likes: sum("likes"), comments: sum("comments"), at: posts[0]?.at ?? null, updatedAt: it.updatedAt };
}
/** The group we wrote into last comes first. */
export const groups = (items: Item[]): Group[] => alive(items, "group").map(groupOf).sort((a, b) => ts(b.at) - ts(a.at) || a.name.localeCompare(b.name, "cs"));

/** "cz" → 🇨🇿 (two regional indicators); null for anything but two letters. */
export function flag(code: string | null): string | null {
  if (!code || !/^[a-z]{2}$/i.test(code)) return null;
  return [...code.toUpperCase()].map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join("");
}

// ---- Komentáře -------------------------------------------------------------------------------------------------

export type Comment = { id: string; key: string | null; whom: string; at: string | null; link: string | null; text: string; likes: number | null; replies: number | null; reply: string | null; note: string | null; updatedAt: string };
export function commentOf(it: Item): Comment {
  const b = it.body ?? {};
  return { id: it.id, key: it.key, whom: it.title, at: str(b.kdy), link: str(b.odkaz), text: str(b.text) ?? "", likes: int(b.reakce), replies: int(b.odpovedi), reply: str(b.odpoved), note: str(b.poznamka), updatedAt: it.updatedAt };
}
export const comments = (items: Item[]): Comment[] => alive(items, "comment").map(commentOf).sort((a, b) => ts(b.at) - ts(a.at));

// ---- Poptávky --------------------------------------------------------------------------------------------------

export type LeadStav = "nove" | "predano" | "vyrizeno";
export const LEAD_STAV_LABEL: Record<LeadStav, string> = { nove: tk("nové"), predano: tk("předáno"), vyrizeno: tk("vyřízeno") };
export type Lead = { id: string; key: string | null; what: string; stav: LeadStav; ours: boolean | null; at: string | null; group: string | null; text: string | null; link: string | null; note: string | null; updatedAt: string };
export function leadOf(it: Item): Lead {
  const b = it.body ?? {};
  const stav: LeadStav = b.stav === "predano" || b.stav === "vyrizeno" ? b.stav : "nove";
  return { id: it.id, key: it.key, what: it.title, stav, ours: typeof b.u_nas === "boolean" ? b.u_nas : null, at: str(b.kdy), group: str(b.skupina), text: str(b.text), link: str(b.odkaz), note: str(b.poznamka), updatedAt: it.updatedAt };
}
const LEAD_ORDER: Record<LeadStav, number> = { nove: 0, predano: 1, vyrizeno: 2 };
export const leads = (items: Item[]): Lead[] => alive(items, "lead").map(leadOf).sort((a, b) => LEAD_ORDER[a.stav] - LEAD_ORDER[b.stav] || ts(b.at) - ts(a.at));

// ---- The number on a card's tab ---------------------------------------------------------------------------------

/**
 * What came to a card since he last opened it (the owner 22. 12. 2026: "když je v kartě nový příspěvek, vizuálně
 * indikovat na tabu, s číslem v kolečku"): items of the card's kind changed after `seenAt`. `seenAt` null = he has
 * never opened the card on this device: everything there counts. Red when one of them waits on us (a conversation
 * without an answer, a new lead).
 */
export function socialNews(items: Item[], tab: SocialTab, seenAt: string | null): { n: number; hot: boolean } {
  const kind = SOCIAL_KIND[tab]!;
  const fresh = alive(items, kind).filter((i) => !seenAt || i.updatedAt > seenAt);
  const hot = fresh.some((i) => (kind === "thread" && threadOf(i).stav === "ceka") || (kind === "lead" && leadOf(i).stav === "nove"));
  return { n: fresh.length, hot };
}

// ---- Růst -------------------------------------------------------------------------------------------------------

export type Growth = {
  /** The followers metrics the project sends, one per network. */
  followers: { net: Net; label: string; value: number; days: string[]; values: number[]; week: number | null }[];
  /** Published posts with numbers, the widest reach first. */
  posts: { id: string; title: string; reach: number | null; likes: number | null; comments: number | null; shares: number | null; share: number }[];
};
const FOLLOW_RE = /sleduj|follow|fanou|fans/i;
const num = (v: string | null): number | null => { if (v === null) return null; const n = Number(String(v).replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")); return Number.isFinite(n) ? n : null; };

export function growthOf(items: Item[], metrics: Metric[], series: Series[], show: NetShow = "vse"): Growth {
  const followers: Growth["followers"] = [];
  for (const m of metrics) {
    if (!(FOLLOW_RE.test(m.key) || FOLLOW_RE.test(m.label))) continue;
    const net = netOfMetric(m);
    // the first followers number of a network (the whole project before its areas, by the metrics' order)
    if ((show !== "vse" && net !== show) || followers.some((f) => f.net === net)) continue;
    const s = series.find((x) => x.key === m.key && x.area === m.area);
    const days = s?.days ?? [], values = s?.values ?? [];
    // against the value seven days before the last one (or the oldest we have, when the history is shorter)
    const back = values.length > 1 ? values[Math.max(0, values.length - 8)] : null;
    followers.push({ net, label: m.label, value: m.value, days, values, week: back === null ? null : m.value - back });
  }
  const posts = byNet(items, show).filter((i) => i.kind === "post" && i.status !== "dropped").flatMap((i) => {
    const p = postOf(i);
    if (!p.cisla.length) return [];
    const r = reactionsOf(p.cisla);
    const reach = p.cisla.find((x) => /dosah|reach/i.test(x.label));
    return [{ id: i.id, title: i.title, reach: num(reach ? String(reach.value) : null), likes: num(r.like), comments: num(r.comment), shares: num(r.share), share: 0 }];
  });
  const top = Math.max(0, ...posts.map((x) => x.reach ?? 0));
  for (const x of posts) x.share = top > 0 && x.reach ? Math.round((x.reach / top) * 100) : 0;
  posts.sort((a, b) => (b.reach ?? -1) - (a.reach ?? -1));
  return { followers, posts };
}
