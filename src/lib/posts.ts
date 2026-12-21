/**
 * Posts for a social network (kind 'post', the Příspěvky tab, migration 034). 18. 12. 2026, the owner: "tab FB, kde
 * budou všechny plánovaný příspěvky a čísla". A session writes each post as an item: its state, the network, the text,
 * pictures, the day (`due`) and time (`body.cas`) it goes out, the link once it is out, and its numbers (reach…).
 * Approving a post is an ordinary decision of the session ("Zveřejnit" / "Neposílat"), named by `body.schvaleni`: the
 * card leads to it, so the answer travels the way every answer does. Followers and reach over time go to Čísla.
 * Pure functions; the page part is src/components/app/Prispevky.tsx.
 */
import type { Item } from "./model.ts";
import { POST_STAV, type PostStav } from "./validate.ts";
import { dayDiff, dayLong } from "./time.ts";
import { t, tk } from "./i18n.ts";

export const POST_STAV_LABEL: Record<PostStav, string> = {
  navrh: tk("Rozepsaný"),
  ceka: tk("Čeká na tvé schválení"),
  naplanovano: tk("Naplánovaný"),
  zverejneno: tk("Zveřejněný"),
};

/** The tab's groups, in this order: what waits on him, what is coming, what is out. */
export type PostGroupKey = "ceka" | "pripravene" | "zverejnene";
export const POST_GROUP_LABEL: Record<PostGroupKey, string> = {
  ceka: tk("Čeká na tvé schválení"),
  pripravene: tk("Naplánované"),
  zverejnene: tk("Zveřejněné"),
};

export type PostImage = { popis: string; asset: string; w?: number; h?: number };
export type PostNumber = { label: string; value: string; note: string | null };
export type Post = {
  stav: PostStav;
  sit: string | null;
  /** the name in the post's head (the page's name); null = the project's */
  autor: string | null;
  /** a video post: its link (the pictures are its stills; a tap opens it) */
  video: string | null;
  text: string | null;
  /** the text was cut for the first load (the detail loads it whole) */
  textCut: boolean;
  obrazky: PostImage[];
  cas: string | null;
  odkaz: string | null;
  schvaleni: string | null;
  cisla: PostNumber[];
  zmereno: string | null;
  poznamka: string | null;
};

const ASSET_ID = /^[0-9a-f-]{36}$/;
/** The pixel size the server put on a picture (`_w`, `_h`), so the feed keeps its shape before it loads. */
const size = (x: Record<string, unknown>) =>
  typeof x._w === "number" && typeof x._h === "number" && x._w > 0 && x._h > 0 ? { w: x._w, h: x._h } : {};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

export function postOf(it: Pick<Item, "body">): Post {
  const b = it.body;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const stav = POST_STAV.includes(b.stav as PostStav) ? (b.stav as PostStav) : "naplanovano";
  return {
    stav,
    sit: str(b.sit),
    autor: str(b.autor),
    video: typeof b.video === "string" && b.video.startsWith("https://") ? b.video : null,
    text: str(b.text),
    textCut: b._textCut === true,
    obrazky: arr(b.obrazky).map(obj).filter((x) => typeof x.asset === "string" && ASSET_ID.test(x.asset))
      .map((x) => ({ popis: str(x.popis) ?? "", asset: String(x.asset), ...size(x) })),
    cas: typeof b.cas === "string" && /^\d{2}:\d{2}$/.test(b.cas) ? b.cas : null,
    odkaz: typeof b.odkaz === "string" && b.odkaz.startsWith("https://") ? b.odkaz : null,
    schvaleni: str(b.schvaleni),
    cisla: arr(b.cisla).map(obj).filter((x) => str(x.label) && (typeof x.value === "number" || typeof x.value === "string"))
      .map((x) => ({ label: String(x.label), value: typeof x.value === "number" ? x.value.toLocaleString("cs-CZ") : String(x.value), note: str(x.note) })),
    zmereno: str(b.zmereno),
    poznamka: str(b.poznamka),
  };
}

const at = (it: Item) => `${it.due ?? "9999-12-31"} ${typeof it.body.cas === "string" ? it.body.cas : "99:99"}`;

export type PostGroup = { key: PostGroupKey; label: string; items: Item[] };

/**
 * The posts by group: waiting for his approval and the coming ones soonest first, the published newest first.
 * Taken down (`dropped`) = gone. A post closed (`done`) without having been published is gone too.
 */
export function postGroups(items: Item[]): PostGroup[] {
  const posts = items.filter((i) => i.kind === "post" && i.status !== "dropped");
  const stav = (i: Item) => postOf(i).stav;
  const live = posts.filter((i) => i.status !== "done");
  const groups: PostGroup[] = [
    { key: "ceka", label: t(POST_GROUP_LABEL.ceka), items: live.filter((i) => stav(i) === "ceka").sort((a, b) => at(a).localeCompare(at(b))) },
    { key: "pripravene", label: t(POST_GROUP_LABEL.pripravene), items: live.filter((i) => stav(i) === "naplanovano" || stav(i) === "navrh").sort((a, b) => at(a).localeCompare(at(b))) },
    { key: "zverejnene", label: t(POST_GROUP_LABEL.zverejnene), items: posts.filter((i) => stav(i) === "zverejneno").sort((a, b) => at(b).localeCompare(at(a))) },
  ];
  return groups.filter((g) => g.items.length);
}

/** A post of his own profile, not of the page: the session says so in the title ("… — tvůj profil"). */
export const ownProfile = (title: string) => /tv[ůu]j profil|your profile/i.test(title);

export type Reactions = { like: string | null; comment: string | null; share: string | null; rest: PostNumber[] };

/** A post's numbers as Facebook shows them: reactions, comments and shares under the post, the rest (reach…) aside. */
export function reactionsOf(cisla: PostNumber[]): Reactions {
  const r: Reactions = { like: null, comment: null, share: null, rest: [] };
  for (const c of cisla) {
    const k = c.label.toLowerCase();
    if (r.like === null && /reakc|líbí|like|lajk|palc/.test(k)) r.like = c.value;
    else if (r.comment === null && /koment|comment/.test(k)) r.comment = c.value;
    else if (r.share === null && /sdíl|share/.test(k)) r.share = c.value;
    else r.rest.push(c);
  }
  return r;
}

export type TextPart = { text: string; href?: string; tag?: boolean };

/** A post's text in parts, so links and #hashtags are blue as on Facebook: web addresses (with or without https://). */
export function textParts(s: string): TextPart[] {
  const re = /(https?:\/\/[^\s]+|\b(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:cz|sk|com|eu|org|net|de|at|pl|hu|io|app|info)\b(?:\/[^\s]*)?|#[\p{L}\d_]+)/giu;
  const out: TextPart[] = [];
  let last = 0;
  for (const m of s.matchAll(re)) {
    let hit = m[0];
    const tail = /[.,!?:;)»“"]+$/.exec(hit)?.[0] ?? "";
    if (tail && !hit.startsWith("#")) hit = hit.slice(0, -tail.length);
    const at = m.index ?? 0;
    if (s[at - 1] === "@" || /[\p{L}\d]/u.test(s[at - 1] ?? "")) continue; // part of an e-mail or a word
    if (at > last) out.push({ text: s.slice(last, at) });
    if (hit.startsWith("#")) out.push({ text: hit, tag: true });
    else out.push({ text: hit, href: /^https?:\/\//i.test(hit) ? hit : `https://${hit}` });
    last = at + hit.length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** When a coming post goes out, for the feed's days and its filter: passed, today, tomorrow, later (or no day yet). */
export type PostWhen = "late" | "dnes" | "zitra" | "pozdeji";
export type PostDay = { key: string; label: string; when: PostWhen | "vydane"; items: Item[] };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The feed by day (zakladatel 21. 12. 2026: "příspěvky na leden, pak najednou na dnešek, pak na zítřek, není to
 * přehledný"): what is still to go out soonest first, under "Čas už prošel", "Dnes", "Zítra", then each day ("Středa
 * 24. 12."), the ones without a day last; a post waiting for approval sits on its own day. Then the published, newest
 * first, under one heading. Taken down = gone; closed without having been published = gone.
 */
export function postDays(items: Item[], today: string): { coming: PostDay[]; out: PostDay[] } {
  const posts = items.filter((i) => i.kind === "post" && i.status !== "dropped");
  const coming = posts.filter((i) => i.status !== "done" && postOf(i).stav !== "zverejneno").sort((a, b) => at(a).localeCompare(at(b)));
  const days: PostDay[] = [];
  for (const it of coming) {
    const d = it.due ? dayDiff(today, it.due) : null;
    const when: PostWhen = d === null ? "pozdeji" : d < 0 ? "late" : d === 0 ? "dnes" : d === 1 ? "zitra" : "pozdeji";
    const key = d === null ? "bez-data" : d < 0 ? "late" : (it.due as string);
    const label = d === null ? t("Bez data") : d < 0 ? t("Čas už prošel") : d === 0 ? t("Dnes") : d === 1 ? t("Zítra") : cap(dayLong(it.due as string, today));
    const last = days.find((x) => x.key === key);
    if (last) last.items.push(it); else days.push({ key, label, when, items: [it] });
  }
  // the ones without a day go last
  days.sort((a, b) => Number(a.key === "bez-data") - Number(b.key === "bez-data"));
  const published = posts.filter((i) => postOf(i).stav === "zverejneno").sort((a, b) => at(b).localeCompare(at(a)));
  return { coming: days, out: published.length ? [{ key: "zverejnene", label: t(POST_GROUP_LABEL.zverejnene), when: "vydane", items: published }] : [] };
}

/** How many posts wait for his approval (the tab's count). */
export const postsWaiting = (items: Item[]) => items.filter((i) => i.kind === "post" && i.status === "open" && postOf(i).stav === "ceka").length;

/**
 * The open decision a post waiting for approval leads to (`body.schvaleni` = its key), or null — then the card says
 * that it waits, without a button.
 */
export function approvalOf(post: Item, items: Item[]): Item | null {
  const key = postOf(post).schvaleni;
  if (!key) return null;
  return items.find((i) => i.kind === "decision" && i.key === key && i.status === "open") ?? null;
}

/** A planned post whose time has passed and that the session has not marked as published: it says so. */
export function postLate(post: Item, today: string): boolean {
  const p = postOf(post);
  return post.status === "open" && (p.stav === "naplanovano" || p.stav === "ceka") && !!post.due && dayDiff(today, post.due) < 0;
}
