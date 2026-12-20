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
import { dayDiff } from "./time.ts";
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

export type PostImage = { popis: string; asset: string };
export type PostNumber = { label: string; value: string; note: string | null };
export type Post = {
  stav: PostStav;
  sit: string | null;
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
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

export function postOf(it: Pick<Item, "body">): Post {
  const b = it.body;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const stav = POST_STAV.includes(b.stav as PostStav) ? (b.stav as PostStav) : "naplanovano";
  return {
    stav,
    sit: str(b.sit),
    text: str(b.text),
    textCut: b._textCut === true,
    obrazky: arr(b.obrazky).map(obj).filter((x) => typeof x.asset === "string" && ASSET_ID.test(x.asset))
      .map((x) => ({ popis: str(x.popis) ?? "", asset: String(x.asset) })),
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
