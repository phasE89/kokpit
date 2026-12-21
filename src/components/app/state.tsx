"use client";
/**
 * Browser state of Kokpit: all projects' items in one optimistic list (a tap redraws at once; the server action's
 * response carries the refreshed page and replaces the optimistic state), errors per item, routing by pushState
 * (no request when switching projects or tabs), a minute clock and gentle refreshing.
 */
import { createContext, startTransition, use, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { addTodoAction, answerAction, answerIdeaAction, answerPermitAction, closeWaitingAction, deleteTodoAction, markVisitAction, editTodoAction, historyAction, ideasAction, itemFullAction, logAction, permitsAction, setTodoAction, setWorkSettingsAction, workSettingsAction, type Result } from "@/app/actions";
import type { PermitAnswer, PermitView } from "@/lib/permits";
import { heardNewest, heardPermits, unlockSound } from "./sound";
import type { Sound } from "@/lib/sound";
import type { TrailEntry } from "@/lib/data/load";
import { LAST_PROJECT_COOKIE, parseRoute, type Dashboard, type Item, type OverviewFeed, type Owner, type ProjectData, type Route, type Series, type Visit } from "@/lib/model";
import { EMPTY_FEED } from "@/lib/overview";
import { pragueDay } from "@/lib/time";
import type { Progress } from "@/lib/progress";
import type { ClaudeUsage } from "@/lib/usage";
import { hasShownDraft } from "@/lib/draft";
import { pingVisible, readPushId } from "@/lib/push/client";
import { newsGate } from "@/lib/newsGate";
import { DEFAULT_SETTINGS, newerWork, type EffortId, type ModelId, type MsgSettings, type WorkSettings } from "@/lib/msgsettings";
import { parseServedBuild, readReloadedFor, versionVerdict, writeReloadedFor, type VersionReason } from "@/lib/version";
import { t } from "@/lib/i18n";

/** `model`: who should do a task for Claude (null = Auto; msgsettings.ts). Missing = the stored one stays (edit). */
export type TodoForm = { title: string; owner: Owner; area: string | null; due: string | null; note: string | null; model?: ModelId | null; effort?: EffortId | null };

type Act =
  | { t: "answer"; id: string; answer: string | null; note: string | null; at: string; model: ModelId | null; effort: EffortId | null }
  | { t: "add"; item: Item }
  | { t: "set"; id: string; state: "done" | "open" | "dropped"; at: string }
  | { t: "edit"; id: string; f: TodoForm }
  | { t: "delete"; id: string };

function reduce(items: Item[], a: Act): Item[] {
  switch (a.t) {
    case "answer":
      return items.map((i) => i.id !== a.id ? i : a.answer === null
        ? { ...i, status: "open", answer: null, answerNote: null, answeredAt: null, model: null, effort: null, pending: true }
        : { ...i, status: "answered", answer: a.answer, answerNote: a.note, answeredAt: a.at, model: a.model, effort: a.effort, pending: true });
    case "add":
      return [...items, a.item];
    case "delete":
      return items.filter((i) => i.id !== a.id);
    case "set":
      return items.map((i) => i.id !== a.id ? i : { ...i, status: a.state, doneAt: a.state === "open" ? null : a.at, pending: true });
    case "edit":
      return items.map((i) => {
        if (i.id !== a.id) return i;
        const body = { ...i.body };
        if (a.f.note) body.poznamka = a.f.note; else delete body.poznamka;
        const model = a.f.owner !== "claude" ? null : a.f.model !== undefined ? a.f.model : i.model ?? null;
        const effort = a.f.owner !== "claude" ? null : a.f.effort !== undefined ? a.f.effort : i.effort ?? null;
        return { ...i, title: a.f.title.trim(), owner: a.f.owner, area: a.f.area, due: a.f.due, body, model, effort, pending: true };
      });
  }
}

type Ctx = {
  now: string;
  today: string;
  projects: ProjectData[];
  /** Non-archived projects with their (optimistic) items. */
  active: ProjectData[];
  items: Item[];
  byId: Map<string, ProjectData>;
  errors: Record<string, string>;
  route: Route;
  go: (path: string, opts?: { replace?: boolean; keepScroll?: boolean }) => void;
  /** `settings`: the message settings sent with the answer (who should do it); missing = Auto. */
  answer: (it: Item, answer: string | null, note: string | null, settings?: MsgSettings) => Promise<boolean>;
  addTodo: (projectId: string, f: TodoForm) => Promise<boolean>;
  setTodo: (id: string, state: "done" | "open" | "dropped") => void;
  editTodo: (id: string, f: TodoForm) => Promise<boolean>;
  refresh: () => void;
  refreshing: boolean;
  loadedAt: string;
  /** On-demand parts (not in the first load). Keys: `${id}:${updatedAt}` for details, project id for log/history. */
  /** Detail panel: value of `?d=` (item id, `den-YYYY-MM-DD`, `plan-<area>`) and how to open/close it. */
  detail: string | null;
  openDetail: (v: string) => void;
  closeDetail: () => void;
  deleteTodo: (id: string) => Promise<boolean>;
  full: Record<string, { item: Item; trail: TrailEntry[] } | "error">;
  loadFull: (it: Pick<Item, "id" | "updatedAt">) => void;
  logs: Record<string, Item[] | "error">;
  loadLog: (projectId: string) => void;
  history: Record<string, Series[] | "error">;
  loadHistory: (projectId: string) => void;
  /** Ideas (Návrhy) per project, loaded with the tab; answering updates them in place and reloads. */
  ideas: Record<string, Item[] | "error">;
  loadIdeas: (projectId: string, force?: boolean) => void;
  answerIdea: (it: Item, answer: string | null, note: string | null, settings?: MsgSettings) => Promise<boolean>;
  /** The project's work settings (model, effort) as they apply now — server state, kept in step every few seconds. */
  work: (projectId: string) => WorkSettings;
  /** Martin switches them (lasting, all devices); false = not saved (the error is under `work-<id>` in `errors`). */
  setWork: (projectId: string, s: MsgSettings) => Promise<boolean>;
  /** Claude's unread messages of a project (0 once the Zprávy tab was opened since this page data loaded). */
  unreadMsgs: (projectId: string) => number;
  markMsgsRead: (projectId: string) => void;
  /** Claude's questions of a project that wait on Martin's answer: the dot on the messages' badge (17. 12. 2026). */
  asksWaiting: (projectId: string) => number;
  /** The open Zprávy tab knows its project's waiting questions first (one answered there is gone at once). */
  noteAsks: (projectId: string, n: number) => void;
  /** Public VAPID key when the server can send push (Nastavení → Upozornění). */
  pushKey: string | null;
  /** Claude plan usage (5 h and week) sent from Martin's computer; null = none came yet (nothing is shown). */
  usage: ClaudeUsage | null;
  /** Show the 90 % warning of a Claude limit too (Nastavení → Upozornění). */
  limitWarn: boolean;
  /** Push for a plain message from a session too (Settings → Upozornění; migration 029). */
  pushMessages: boolean;
  /** The owner's own sound of a new message (Nastavení; migration 035), null = the built-in chime. */
  soundHash: string | null;
  /** What sounds when something waits on him (migration 036). */
  askSound: Sound;
  /** Přehled's small feed (Claude's latest messages, log lines, ideas awaiting review) — comes and refreshes with the page data. */
  feed: OverviewFeed;
  /** "Od tvé poslední návštěvy" (024) as the server counted it; undefined once Martin said "Mám přečteno" here. */
  visit: Visit | undefined;
  /** "Mám přečteno": the block goes at once, the server moves the mark (error under `visit`). */
  markVisited: () => void;
  /** How the work on Martin's messages is going (016), all projects; null until the first answer of the poll. */
  progress: Progress[] | null;
  /** "Vyřízeno" on a piece of work that waits on Martin: shown done at once, the server settles it (error under `wk-<id>`). */
  closeWaiting: (p: Progress) => void;
  /** Martin wrote in the project (or answered the item): the server settled what waited on him — shown at once here too. */
  settleWaiting: (projectId: string, itemId?: string) => void;
  /** A newer build is served and waits for a tap („Je tu nová verze · Načíst“); null = none or loaded by itself. */
  newVersion: string | null;
  /** Reloads for the newer build (`build`, else the one the bar offers). */
  loadNewVersion: (build?: string) => void;
  /**
   * The served build when this page is an older one, else null (same, unknown, a dev build). Asked before a server
   * action whose result must not be lost: against a newer build Next answers it with a hard navigation.
   */
  newerBuild: () => Promise<string | null>;
  /** Claude Code's permission prompts may be answered here (Nastavení; migration 022). */
  remotePermits: boolean;
  /** Prompts waiting on Martin (polled every 3 s while visible) and the ones he just answered (kept a few seconds). */
  permits: PermitCard[];
  /** How many prompts of the project wait on Martin now (the Zprávy badge turns red). */
  permitsWaiting: (projectId: string) => number;
  /** Server time minus this device's time (ms), for how long a prompt has been waiting. */
  permitSkew: number;
  answerPermit: (p: PermitView, answer: PermitAnswer) => void;
  /** An answered card goes away at once (a tap on it, or its ×) — it would leave by itself in a few seconds. */
  dismissPermit: (id: string) => void;
};

/** A permission prompt on the page: waiting, being sent, answered (kept briefly), or refused by the server. */
export type PermitCard = PermitView & { state: "wait" | "sending" | PermitAnswer | "gone"; error?: string };

/** How often the page asks for new permission prompts while visible, and how long an answered card stays. */
const PERMIT_POLL_MS = 3_000;
/** Without the window's focus and with no prompt waiting, the permits poll asks the news string this seldom. */
const PERMIT_IDLE_MS = 15_000;
/** A tab in the background: how often it asks whether anything was written (no database), and how often it reads the
 *  counts itself where it cannot ask that (or while a permission prompt waits — its hook may end without a word). */
const BACK_POLL_MS = 30_000;
const BACK_READ_MS = 60_000;
type BackCounts = { unread: Record<string, number>; asks: Record<string, number>; newest: string; newestAsk: string; unreadAt: string; permits: PermitView[]; now: string };
const isCounts = (v: unknown): v is BackCounts => {
  const o = v as Partial<BackCounts> | null;
  return !!o && typeof o === "object" && !!o.unread && typeof o.unread === "object" && !!o.asks && typeof o.asks === "object"
    && typeof o.newest === "string" && typeof o.newestAsk === "string" && typeof o.unreadAt === "string" && Array.isArray(o.permits) && typeof o.now === "string";
};
/** A push notification reached this device (public/sw.js tells every open window): ask now, not at the next tick. */
const onPush = (fn: () => void): (() => void) => {
  const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
  if (!sw) return () => {};
  const on = (e: MessageEvent) => { if ((e.data as { type?: unknown } | null)?.type === "kokpit-push") fn(); };
  sw.addEventListener("message", on);
  return () => sw.removeEventListener("message", on);
};
/** An answered card stays just long enough to be read: it is only a confirmation, and on the phone it lies over the
 *  thread (10 s until 17. 12. 2026 — the owner: "na mobilu jsem povolil a nemůžu to zmizet"). What he has to read
 *  — nobody waits for the answer any more — stays longer. */
const PERMIT_KEEP_MS = 4_000;
const PERMIT_GONE_MS = 8_000;

/** Cache key of an item's details: a new version of the item (Claude rewrote it) loads them again. */
export const detailKey = (it: Pick<Item, "id" | "updatedAt">) => `${it.id}:${it.updatedAt}`;

const BoardCtx = createContext<Ctx | null>(null);

export function useBoard(): Ctx {
  const c = use(BoardCtx);
  if (!c) throw new Error("useBoard outside BoardProvider");
  return c;
}

/** A text field with something in it has the focus: a refresh now would hand the page new data under the writer. */
function isTyping(el: Element | null): boolean {
  return (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) && el.value.trim() !== "";
}

/** Something is being written or an overlay is open: a new version is offered, never loaded under it. */
function isBusy(): boolean {
  const a = document.activeElement;
  if (a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable)) return true;
  if (a instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "hidden"].includes(a.type)) return true;
  return !!document.querySelector("dialog[open]") || hasShownDraft();
}

/** Parts of the page that live only in memory carry `data-unsaved`: not even Obnovit reloads over them. */
const hasUnsaved = () => !!document.querySelector("[data-unsaved]");

/** This page's build (inlined at build time) — compared with the served one (`/verze`). */
const MY_BUILD = process.env.KOKPIT_BUILD ?? "dev";

/** The served build, or null when it cannot be read (offline, signed out, slower than `ms`). */
async function servedBuild(ms = 5_000): Promise<string | null> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch("/verze", { cache: "no-store", redirect: "manual", signal: ctl.signal, headers: { accept: "application/json" } });
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return parseServedBuild(await r.json());
  } catch {
    return null;
  } finally {
    window.clearTimeout(t);
  }
}

function reloadFor(build: string) {
  writeReloadedFor(build);
  window.location.reload();
}

export function BoardProvider({ data, children }: { data: Dashboard; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const detail = search.get("d");
  const route = useMemo(() => parseRoute(pathname), [pathname]);
  const lastSlug = route.view === "project" ? route.slug : null;
  useEffect(() => {
    if (!lastSlug) return;
    try { document.cookie = `${LAST_PROJECT_COOKIE}=${encodeURIComponent(lastSlug)}; path=/; max-age=31536000; samesite=lax; secure`; } catch { /* no cookies */ }
  }, [lastSlug]);
  const all = useMemo(() => data.projects.flatMap((p) => p.items), [data]);
  const [items, apply] = useOptimistic(all, reduce);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msgsRead, setMsgsRead] = useState<Record<string, string>>({});
  // Unread messages per project as the 15 s poll counted them (`at` = the database's time of the count): newer than the
  // page data they win, so a message in a project he is not looking at shows on it within seconds (the page data
  // comes every 2 minutes, and never while he is typing — owner 15. 12. 2026: "neupozorní mě to na novou zprávu").
  const [liveUnread, setLiveUnread] = useState<{ at: string; n: Record<string, number>; asks: Record<string, number> } | null>(null);
  // when he read a project's messages here (this device's clock): a count asked for before that is old news
  const readAt = useRef<Record<string, number>>({});
  // the waiting questions of a project as its open Zprávy tab last saw them (`src` = the count it stands in for, as
  // with `msgsRead`), and when: a count asked for before that is old news too
  const [asksSeen, setAsksSeen] = useState<Record<string, { src: string; n: number }>>({});
  const asksAt = useRef<Record<string, { t: number; n: number }>>({});
  // Work settings changed here or seen by the poll; the page data (projects[].work) is the base, the newer one wins.
  const [workSeen, setWorkSeen] = useState<Record<string, WorkSettings>>({});
  const [progress, setProgress] = useState<Progress[] | null>(null);
  // settled here, not yet seen by the poll: id → the row's updatedAt when it was settled (a newer server row wins)
  const [settled, setSettled] = useState<Record<string, { seen: string; at: string }>>({});
  const progressShown = useMemo(() => progress && progress.map((p) => {
    const s = settled[p.id];
    return s && p.stav === "ceka-na-tebe" && p.updatedAt === s.seen ? { ...p, stav: "hotovo" as const, updatedAt: s.at, settled: true } : p;
  }), [progress, settled]);
  const [permitList, setPermitList] = useState<PermitView[]>([]);
  const permitsNow = useRef(0); // prompts in the last answer: while one waits, its poll reads every 3 s
  const [permitSkew, setPermitSkew] = useState(0);
  // answered / sending / refused here: shown over the polled list until PERMIT_KEEP_MS after the answer
  const [permitLocal, setPermitLocal] = useState<Record<string, { view: PermitView; state: PermitCard["state"]; error?: string; until: number }>>({});
  const remotePermits = data.remotePermits !== false;
  // the sound of a new message: the first tap or key on the page allows it, a poll that brings a newer message plays it
  const soundHash = data.soundHash ?? null;
  const askTone = data.askSound?.tone ?? "zvonek";
  const askHash = data.askSound?.hash ?? null;
  const askSound = useMemo<Sound>(() => ({ tone: askTone, hash: askHash }), [askTone, askHash]);
  useEffect(() => unlockSound(soundHash, askHash), [soundHash, askHash]);
  // "Mám přečteno" tapped while this mark was shown: hidden until the page data brings a newer one
  const [visitRead, setVisitRead] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [clock, setClock] = useState<{ base: string; ms: number }>({ base: data.now, ms: 0 });
  const now = clock.base === data.now && clock.ms ? new Date(Date.parse(data.now) + clock.ms).toISOString() : data.now;
  const last = useRef(0);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  // Asks for the served build and acts on the verdict (versionVerdict); true = this page is the served build (or nobody
  // knows), so its data may be refreshed. Never `router.refresh()` against another build: Next answers a build mismatch
  // with a hard navigation, which would reload the page under someone who is writing.
  const old = useRef(false);
  const lastCheck = useRef(0);
  const writes = useRef(0); // server actions under way: a reload would cut them off
  // The check under way: an occasion right after it (hidden, then back at once) waits for its answer instead of
  // taking the page for the served build and refreshing it against a newer one.
  const checking = useRef<Promise<boolean> | null>(null);
  const checkVersion = useCallback(async (reason: VersionReason): Promise<boolean> => {
    if (MY_BUILD === "dev") return true;
    if (reason !== "button" && Date.now() - lastCheck.current < 15_000) return checking.current ?? !old.current;
    lastCheck.current = Date.now();
    const check = (async () => {
      const served = await servedBuild();
      if (!served) lastCheck.current = 0; // offline or frozen in the background: the next occasion asks again
      const v = versionVerdict({ mine: MY_BUILD, served, reason, busy: isBusy(), unsaved: writes.current > 0 || hasUnsaved(), reloadedFor: readReloadedFor() });
      if (v === "unknown") return !old.current;
      old.current = v !== "same";
      if (v === "same") { writeReloadedFor(null); setNewVersion(null); }
      else if (v === "bar") setNewVersion(served);
      else if (served) reloadFor(served);
      return !old.current;
    })();
    checking.current = check;
    try { return await check; } finally { if (checking.current === check) checking.current = null; }
  }, []);
  // A device with notifications on tells the server while Kokpit is visible here (nothing is pushed to it meanwhile).
  useEffect(() => {
    if (!readPushId()) return;
    const beat = () => { if (document.visibilityState === "visible") pingVisible(true); };
    const onVis = () => pingVisible(document.visibilityState === "visible");
    beat();
    document.addEventListener("visibilitychange", onVis);
    const iv = setInterval(beat, 60_000);
    return () => { document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, []);
  // Once after loading: a page that is still old after reloading (or came from the back-forward cache) shows the bar.
  useEffect(() => { void checkVersion("tick"); }, [checkVersion]);

  // A new load moves the time of the last refresh.
  useEffect(() => { last.current = Date.now(); }, [data]);
  // Clock: "před 3 min", "Claude je u toho" stay true while the page is open (server time + elapsed).
  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setClock({ base: data.now, ms: Date.now() - start }), 30_000);
    return () => clearInterval(t);
  }, [data.now]);
  // Refresh when coming back to the tab (at most once a minute) and every 2 minutes while visible — only when something
  // was written since the last refresh (src/lib/newsGate.ts; at least every 12 minutes).
  useEffect(() => {
    const gate = newsGate();
    let asking = false;
    const tick = async (force: boolean) => {
      if (document.visibilityState !== "visible" || old.current || asking) return;
      if (!force && Date.now() - last.current < 60_000) return;
      if (force && Date.now() - last.current < 110_000) return;
      // Never refresh under someone who is typing: wait until the field is left (focusout) or sent.
      if (isTyping(document.activeElement)) { deferred = true; return; }
      asking = true;
      try { if (!(await gate.due())) return; } finally { asking = false; }
      if (document.visibilityState !== "visible" || old.current) return;
      if (isTyping(document.activeElement)) { deferred = true; return; }
      deferred = false;
      last.current = Date.now();
      gate.done();
      startRefresh(() => router.refresh());
    };
    let deferred = false;
    // Going away and coming back also ask for a new build: then it loads by itself (nobody is looking at the old one).
    const onVis = () => {
      if (document.visibilityState === "hidden") { lastCheck.current = 0; void checkVersion("hidden"); return; }
      void checkVersion("return").then((ok) => { if (ok) void tick(false); });
    };
    const onLeave = () => { if (deferred) window.setTimeout(() => void tick(false), 0); };
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("focusout", onLeave);
    const iv = setInterval(() => {
      if (document.visibilityState === "visible") void checkVersion("tick").then((ok) => { if (ok) void tick(true); });
    }, 120_000);
    return () => { document.removeEventListener("visibilitychange", onVis); document.removeEventListener("focusout", onLeave); clearInterval(iv); };
  }, [router, checkVersion]);

  /** The counts a poll brought (asked at `asked`): what he has read since is read, whatever the (older) count says. */
  const takeUnread = useCallback((r: { unread: Record<string, number>; asks: Record<string, number>; newest: string; newestAsk: string; unreadAt: string }, asked: number) => {
    heardNewest(r.newest, r.newestAsk, soundHash, askSound);
    const n = Object.fromEntries(Object.entries(r.unread).map(([pid, c]) => [pid, (readAt.current[pid] ?? 0) >= asked ? 0 : c]));
    const at = r.unreadAt;
    const asks = { ...r.asks };
    for (const [pid, seen] of Object.entries(asksAt.current)) if (seen.t >= asked) { if (seen.n) asks[pid] = seen.n; else delete asks[pid]; }
    setLiveUnread((cur) => (cur && cur.at === at ? cur : { at, n, asks }));
  }, [soundHash, askSound]);
  const takePermits = useCallback((list: PermitView[], now: string) => {
    permitsNow.current = list.length;
    heardPermits(list.map((p) => p.createdAt), soundHash, askSound);
    setPermitSkew(Date.parse(now) - Date.now());
    setPermitList((cur) => (JSON.stringify(cur) === JSON.stringify(list) ? cur : list));
  }, [soundHash, askSound]);

  // Work settings switched on another device: one light question at once on coming back and every 15 s while visible
  // (the page data refreshes only every 2 minutes). The newer state wins — a poll never undoes a switch made here.
  // The database only when something was written since (src/lib/newsGate.ts).
  useEffect(() => {
    let off = false;
    let busy = false;
    const gate = newsGate();
    const ask = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        if (!(await gate.due()) || off) return;
        let r: Awaited<ReturnType<typeof workSettingsAction>>;
        const asked = Date.now();
        try { r = await workSettingsAction(); } catch { return; }
        if (off || !r.ok) return;
        gate.done();
        take(r, asked);
      } finally { busy = false; }
    };
    const take = (r: Extract<Awaited<ReturnType<typeof workSettingsAction>>, { ok: true }>, asked: number) => {
      const got = r.work;
      const pr = r.progress;
      takeUnread(r, asked);
      setProgress((cur) => (cur && JSON.stringify(cur) === JSON.stringify(pr) ? cur : pr));
      setWorkSeen((cur) => {
        const out = { ...cur };
        for (const [pid, w] of Object.entries(got)) out[pid] = cur[pid] ? newerWork(cur[pid], w) : w;
        return out;
      });
    };
    const onVis = () => { if (document.visibilityState === "visible") void ask(); };
    document.addEventListener("visibilitychange", onVis);
    const iv = setInterval(() => void ask(), 15_000);
    void ask(); // at once: progress under the messages shows without waiting for the first tick
    const offPush = onPush(() => void ask());
    return () => { off = true; offPush(); document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, [takeUnread]);

  // Permission prompts of Claude Code: a light question every 3 s while the page is visible (and at once on coming
  // back). A prompt has no deadline; the server lists it only while its hook still asks. Nothing while the switch is off.
  // While none waits, the database only when something was written (a new prompt is a session's write), and the news
  // string every 3 s only while the window has the focus (every 15 s otherwise); one that waits is read every 3 s.
  useEffect(() => {
    if (!remotePermits) return;
    let off = false;
    let busy = false;
    let lastNews = 0;
    const gate = newsGate();
    const ask = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        if (!permitsNow.current) {
          if (!document.hasFocus() && Date.now() - lastNews < PERMIT_IDLE_MS) return;
          lastNews = Date.now();
          if (!(await gate.due()) || off) return;
        }
        const r = await permitsAction();
        if (off || !r.ok) return;
        gate.done();
        takePermits(r.permits, r.now);
      } catch { /* offline: the next tick asks again */ } finally { busy = false; }
    };
    const onVis = () => { if (document.visibilityState === "visible") void ask(); };
    document.addEventListener("visibilitychange", onVis);
    const iv = setInterval(() => void ask(), PERMIT_POLL_MS);
    void ask();
    return () => { off = true; document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, [remotePermits, takePermits]);

  // The tab is in the background (he works in another tab or window): the polls above rest, and one light question
  // every 30 s takes their place — `GET /novinky`, a string that moves with every write and costs no database query
  // (src/lib/quiet.ts), so a tab left open for the night keeps a serverless database asleep. Only when it moved are
  // the counts read (`?cist=1`); with them the tab calls for him by its title (`UnreadBadge` in App.tsx). Where that
  // string cannot be asked, and while a permission prompt waits (its hook keeps the database awake anyway and may end
  // without a word), the counts are read once a minute.
  useEffect(() => {
    let off = false;
    let busy = false;
    let stamp: string | null | undefined; // undefined = not asked since the tab went to the background
    let read = 0;                         // when the counts were last read here
    let waiting = 0;                      // permission prompts in that read
    const get = async (url: string): Promise<unknown> => {
      try {
        const r = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "manual" });
        return r.ok && (r.headers.get("content-type") ?? "").includes("json") ? await r.json() : null;
      } catch { return null; }
    };
    const tick = async () => {
      if (off || busy || document.visibilityState === "visible") return;
      busy = true;
      try {
        const s = (await get("/novinky")) as { stamp?: unknown } | null;
        if (off || !s || (s.stamp !== null && typeof s.stamp !== "string")) return;
        const seen = s.stamp;
        const due = Date.now() - read >= BACK_READ_MS;
        if (stamp !== undefined && !(seen !== null && seen !== stamp) && !((seen === null || waiting > 0) && due)) return;
        const asked = Date.now();
        const c = await get("/novinky?cist=1");
        if (off || !isCounts(c)) return; // the next tick asks again: the stamp is taken only with its counts
        stamp = seen;
        read = asked;
        waiting = c.permits.length;
        takeUnread(c, asked);
        takePermits(c.permits, c.now);
      } finally { busy = false; }
    };
    const onVis = () => { if (document.visibilityState === "visible") stamp = undefined; else void tick(); };
    document.addEventListener("visibilitychange", onVis);
    const iv = setInterval(() => void tick(), BACK_POLL_MS);
    const offPush = onPush(() => void tick());
    return () => { off = true; offPush(); document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, [takeUnread, takePermits]);
  // answered cards leave after a few seconds
  const keepCount = Object.keys(permitLocal).length;
  useEffect(() => {
    if (!keepCount) return;
    const iv = setInterval(() => setPermitLocal((cur) => {
      const now = Date.now();
      const next = Object.fromEntries(Object.entries(cur).filter(([, v]) => v.until > now));
      return Object.keys(next).length === Object.keys(cur).length ? cur : next;
    }), 1_000);
    return () => clearInterval(iv);
  }, [keepCount]);
  const permits = useMemo<PermitCard[]>(() => {
    if (!remotePermits) return [];
    const out: PermitCard[] = permitList.map((p) => (permitLocal[p.id] ? { ...p, state: permitLocal[p.id].state, error: permitLocal[p.id].error } : { ...p, state: "wait" }));
    for (const [id, v] of Object.entries(permitLocal)) if (!permitList.some((p) => p.id === id) && v.state !== "wait") out.push({ ...v.view, state: v.state, error: v.error });
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [permitList, permitLocal, remotePermits]);
  const permitsWaiting = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of permits) if (p.state === "wait" || p.state === "sending") n.set(p.projectId, (n.get(p.projectId) ?? 0) + 1);
    return (pid: string) => n.get(pid) ?? 0;
  }, [permits]);

  const byProject = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of items) {
      const l = map.get(i.projectId);
      if (l) l.push(i); else map.set(i.projectId, [i]);
    }
    return map;
  }, [items]);
  const projects = useMemo(() => data.projects.map((p) => ({ ...p, items: byProject.get(p.project.id) ?? [] })), [data.projects, byProject]);
  const active = useMemo(() => projects.filter((p) => !p.project.archived), [projects]);
  const byId = useMemo(() => new Map(projects.map((p) => [p.project.id, p])), [projects]);

  const [full, setFull] = useState<Ctx["full"]>({});
  const [logs, setLogs] = useState<Ctx["logs"]>({});
  const [history, setHistory] = useState<Ctx["history"]>({});
  const [ideas, setIdeas] = useState<Ctx["ideas"]>({});
  const asked = useRef(new Set<string>());
  const once = (k: string, fn: () => Promise<void>) => {
    if (asked.current.has(k)) return;
    asked.current.add(k);
    void fn().catch(() => asked.current.delete(k));
  };
  // A refresh may bring a newer log or history: ask again next time the tab opens.
  useEffect(() => { for (const k of [...asked.current]) if (k.startsWith("log:") || k.startsWith("hist:") || k.startsWith("ideas:")) asked.current.delete(k); }, [data]);

  const clear = (key: string) => setErrors((e) => { if (!(key in e)) return e; const n = { ...e }; delete n[key]; return n; });
  const fail = (key: string, r: Result) => {
    if (r.ok) return;
    if (r.auth) { router.replace("/prihlaseni"); return; }
    setErrors((e) => ({ ...e, [key]: r.error }));
    if (r.stale) { last.current = Date.now(); startRefresh(() => router.refresh()); }
  };
  const run = (key: string, act: Act, call: () => Promise<Result>) => new Promise<boolean>((done) => {
    clear(key);
    startTransition(async () => {
      apply(act);
      let r: Result;
      writes.current++;
      try { r = await call(); } catch { r = { ok: false, error: t("Spojení se serverem selhalo. Zkus to znovu.") }; } finally { writes.current--; }
      fail(key, r);
      done(r.ok);
    });
  });

  const go: Ctx["go"] = (path, opts) => {
    if (path === window.location.pathname) return;
    // the bare "/" would reopen the last project after a reload; "?vyber=1" keeps the overview
    const url = path === "/" ? "/?vyber=1" : path;
    if (opts?.replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    if (!opts?.keepScroll) window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  };

  // the newer of the two counts of unread messages: the 15 s poll's, or the page data's (`unreadSrc` names it, so
  // "read here" holds exactly until a newer count comes)
  const live = liveUnread && Date.parse(liveUnread.at) > Date.parse(data.now) ? liveUnread : null;
  const unreadSrc = live ? live.at : data.now;

  const value: Ctx = {
    now, today: pragueDay(now), projects, active, items, byId, errors, route, go, refreshing, loadedAt: data.now,
    answer: (it, answer, note, settings) => {
      // updated_at from the server data, not the optimistic state — exactly what the page last loaded.
      const seen = all.find((i) => i.id === it.id)?.updatedAt ?? it.updatedAt;
      const model = answer === null ? null : settings?.model ?? null;
      const effort = answer === null ? null : settings?.effort ?? null;
      const ok = run(it.id, { t: "answer", id: it.id, answer, note, at: new Date().toISOString(), model, effort }, () => answerAction(it.id, answer, note, seen, { model, effort }));
      if (answer !== null) void ok.then((yes) => { if (yes) value.settleWaiting(it.projectId, it.id); });
      return ok;
    },
    addTodo: (projectId, f) => {
      const at = new Date().toISOString();
      const item: Item = {
        id: `novy-${at}`, projectId, kind: "todo", key: null, owner: f.owner, area: f.area, grp: null, title: f.title.trim(),
        body: f.note ? { poznamka: f.note } : {}, status: "open", priority: 0, due: f.due, sort: 0, answer: null,
        answerNote: null, answeredAt: null, model: f.owner === "claude" ? f.model ?? null : null, effort: f.owner === "claude" ? f.effort ?? null : null, result: null, doneAt: null, createdBy: "martin", createdAt: at, updatedAt: at, pending: true,
      };
      return run(`novy-${projectId}`, { t: "add", item }, () => addTodoAction(projectId, f));
    },
    setTodo: (id, state) => { void run(id, { t: "set", id, state, at: new Date().toISOString() }, () => setTodoAction(id, state)); },
    editTodo: (id, f) => run(id, { t: "edit", id, f }, () => editTodoAction(id, f)),
    // Obnovit also asks for a new build: a different one is a full reload, not just fresh data.
    refresh: () => startRefresh(async () => {
      if (!(await checkVersion("button"))) return;
      last.current = Date.now();
      startRefresh(() => router.refresh());
    }),
    pushKey: data.pushKey ?? null,
    usage: data.usage ?? null,
    limitWarn: !!data.limitWarn,
    pushMessages: data.pushMessages !== false,
    soundHash,
    askSound,
    feed: data.overview ?? EMPTY_FEED,
    visit: data.visit && (visitRead === null || data.visit.mark !== visitRead) ? data.visit : undefined,
    markVisited: () => {
      if (!data.visit) return;
      clear("visit");
      setVisitRead(data.visit.mark ?? "");
      writes.current++;
      void markVisitAction(data.now)
        .catch((): Result => ({ ok: false, error: t("Spojení se serverem selhalo. Zkus to znovu.") }))
        .then((r) => { if (!r.ok) { setVisitRead(null); fail("visit", r); } })
        .finally(() => { writes.current--; });
    },
    progress: progressShown,
    closeWaiting: (p) => {
      const key = `wk-${p.id}`;
      clear(key);
      setSettled((x) => ({ ...x, [p.id]: { seen: p.updatedAt, at: new Date().toISOString() } }));
      writes.current++;
      void closeWaitingAction(p.id)
        .catch((): Result<{ progress: Progress }> => ({ ok: false, error: t("Spojení se serverem selhalo. Zkus to znovu.") }))
        .then((r) => {
          if (r.ok) { const row = r.progress; setProgress((cur) => cur && cur.map((x) => (x.id === row.id ? row : x))); return; }
          setSettled((x) => { const y = { ...x }; delete y[p.id]; return y; });
          fail(key, r);
        })
        .finally(() => { writes.current--; });
    },
    settleWaiting: (pid, itemId) => {
      const at = new Date().toISOString();
      const hit = (progress ?? []).filter((p) => p.stav === "ceka-na-tebe" && p.projectId === pid && (!itemId || p.itemId === itemId));
      if (hit.length) setSettled((x) => ({ ...x, ...Object.fromEntries(hit.map((p) => [p.id, { seen: p.updatedAt, at }])) }));
    },
    newVersion,
    loadNewVersion: (build) => { const b = build ?? newVersion; if (b) reloadFor(b); },
    newerBuild: async () => {
      if (MY_BUILD === "dev") return null;
      // short: the tap that asks for it still has to count as the owner's for the browser's next question
      const served = await servedBuild(2_500);
      return served && served !== MY_BUILD ? served : null;
    },
    remotePermits,
    permits,
    permitsWaiting,
    permitSkew,
    answerPermit: (p, answer) => {
      const keep = (state: PermitCard["state"], error?: string, ms = PERMIT_KEEP_MS) =>
        setPermitLocal((cur) => ({ ...cur, [p.id]: { view: p, state, error, until: Date.now() + ms } }));
      keep("sending", undefined, 60_000);
      writes.current++;
      void answerPermitAction(p.id, answer)
        .then((r) => {
          if (!r.ok && r.auth) { router.replace("/prihlaseni"); return; }
          if (!r.ok) keep("wait", r.error, 60_000);
          else if (r.took) { keep(answer); setPermitList((cur) => cur.filter((x) => x.id !== p.id)); }
          else { keep("gone", r.message, PERMIT_GONE_MS); setPermitList((cur) => cur.filter((x) => x.id !== p.id)); }
        })
        .catch(() => keep("wait", t("Spojení se serverem selhalo. Zkus to znovu."), 60_000))
        .finally(() => { writes.current--; });
    },
    dismissPermit: (id) => setPermitLocal((cur) => {
      const v = cur[id];
      if (!v || v.state === "wait" || v.state === "sending") return cur; // only what was answered
      const next = { ...cur };
      delete next[id];
      return next;
    }),
    logs, history, full, detail,
    loadFull: (it) => {
      const k = detailKey(it);
      once(`f:${k}`, async () => {
        const r = await itemFullAction(it.id);
        if (!r.ok && r.auth) { router.replace("/prihlaseni"); return; }
        setFull((d) => ({ ...d, [k]: r.ok ? { item: r.item, trail: r.trail } : "error" }));
      });
    },
    openDetail: (v) => {
      const depth = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
      window.history.pushState({ kd: depth + 1 }, "", `${window.location.pathname}?d=${encodeURIComponent(v)}`);
    },
    closeDetail: () => {
      const depth = Number((window.history.state as { kd?: number } | null)?.kd ?? 0);
      if (depth > 0) window.history.go(-depth);
      else window.history.replaceState(null, "", window.location.pathname);
    },
    deleteTodo: (id) => run(id, { t: "delete", id }, () => deleteTodoAction(id)),
    loadLog: (pid) => once(`log:${pid}`, async () => {
      const r = await logAction(pid);
      setLogs((l) => ({ ...l, [pid]: r.ok ? r.items : "error" }));
    }),
    ideas,
    loadIdeas: (pid, force) => {
      if (force) asked.current.delete(`ideas:${pid}`);
      once(`ideas:${pid}`, async () => {
        const r = await ideasAction(pid);
        if (!r.ok && r.auth) { router.replace("/prihlaseni"); return; }
        setIdeas((x) => ({ ...x, [pid]: r.ok ? r.items : "error" }));
      });
    },
    unreadMsgs: (pid) => (msgsRead[pid] === unreadSrc ? 0 : live ? live.n[pid] ?? 0 : byId.get(pid)?.project.unreadMsgs ?? 0),
    markMsgsRead: (pid) => { readAt.current[pid] = Date.now(); setMsgsRead((m) => (m[pid] === unreadSrc ? m : { ...m, [pid]: unreadSrc })); },
    asksWaiting: (pid) => (asksSeen[pid]?.src === unreadSrc ? asksSeen[pid].n : live ? live.asks[pid] ?? 0 : byId.get(pid)?.project.waitingAsks ?? 0),
    noteAsks: (pid, n) => {
      asksAt.current[pid] = { t: Date.now(), n };
      setAsksSeen((m) => (m[pid]?.src === unreadSrc && m[pid].n === n ? m : { ...m, [pid]: { src: unreadSrc, n } }));
    },
    answerIdea: async (it, answer, note, settings) => {
      const model = answer === "udelat" ? settings?.model ?? null : null;
      const effort = answer === "udelat" ? settings?.effort ?? null : null;
      const pid = it.projectId;
      const list = ideas[pid];
      const seen = (Array.isArray(list) ? list.find((i) => i.id === it.id)?.updatedAt : null) ?? it.updatedAt;
      const patch = (x: Item): Item => (x.id !== it.id ? x : answer === null
        ? { ...x, status: "open", answer: null, answerNote: null, answeredAt: null, model: null, effort: null, pending: true }
        : { ...x, status: "answered", answer, answerNote: note, answeredAt: new Date().toISOString(), model, effort, pending: true });
      setIdeas((x) => (Array.isArray(x[pid]) ? { ...x, [pid]: (x[pid] as Item[]).map(patch) } : x));
      clear(it.id);
      let r: Result;
      writes.current++;
      try { r = await answerIdeaAction(it.id, answer, note, seen, { model, effort }); } catch { r = { ok: false, error: t("Spojení se serverem selhalo. Zkus to znovu.") }; } finally { writes.current--; }
      fail(it.id, r);
      if (r.ok && answer !== null) value.settleWaiting(pid, it.id);
      asked.current.delete(`ideas:${pid}`);
      once(`ideas:${pid}`, async () => {
        const rr = await ideasAction(pid);
        if (rr.ok) setIdeas((x) => ({ ...x, [pid]: rr.items }));
      });
      return r.ok;
    },
    work: (pid) => {
      const base = byId.get(pid)?.project.work ?? { ...DEFAULT_SETTINGS, at: null };
      const seen = workSeen[pid];
      return seen ? newerWork(base, seen) : base;
    },
    setWork: async (pid, next) => {
      const before = workSeen[pid];
      // shown at once; the server's answer (its time) replaces it
      setWorkSeen((w) => ({ ...w, [pid]: { ...next, at: new Date(Date.now() + 1000).toISOString() } }));
      clear(`work-${pid}`);
      let r: Result<{ work: WorkSettings }>;
      try { r = await setWorkSettingsAction(pid, next); } catch { r = { ok: false, error: t("Spojení se serverem selhalo. Zkus to znovu.") }; }
      if (r.ok) { const w = r.work; setWorkSeen((x) => ({ ...x, [pid]: w })); return true; }
      setWorkSeen((x) => { const y = { ...x }; if (before) y[pid] = before; else delete y[pid]; return y; });
      fail(`work-${pid}`, r);
      return false;
    },
    loadHistory: (pid) => once(`hist:${pid}`, async () => {
      const r = await historyAction(pid);
      setHistory((h) => ({ ...h, [pid]: r.ok ? r.series : "error" }));
    }),
  };
  return <BoardCtx value={value}>{children}</BoardCtx>;
}
