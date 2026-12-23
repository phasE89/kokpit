"use server";
/**
 * Martin's server actions. Each one checks the session itself (`assertMartin()`), whatever the proxy did — a server
 * action can be invoked through any page URL. After a write `refresh()` makes the response carry the fresh page.
 */
import { requestLocale } from "@/lib/data/locale";
import { t } from "@/lib/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getSql } from "@/lib/db";
import { headers } from "next/headers";
import { assertMartin, login, logout, logoutEverywhere, renewSession, requestIp } from "@/lib/auth/server";
import { beginSecondFactor, confirmSecondFactor, disableSecondFactor, newRecoveryCodes, secondFactorState, type SecondFactorState } from "@/lib/data/secondFactor";
import { qrRows } from "@/lib/qr";
import { addTodo, answerDecision, deleteTodo, editTodo, errorText, setTodoState } from "@/lib/data/board";
import { setAppearance } from "@/lib/data/appearance";
import { projectMailDays } from "@/lib/data/items";
import { closeWaiting, listProgress } from "@/lib/data/progress";
import { markVisit } from "@/lib/data/visit";
import type { Progress } from "@/lib/progress";
import { getAnalyses, getBoard } from "@/lib/data/numbersBoard";
import type { Analysis, Board } from "@/lib/board";
import type { MailDay } from "@/lib/calendar";
import { recentLimits, setLimitWarn, setPushMessages, type LimitEvent } from "@/lib/data/limits";
import { wakeAll } from "@/lib/quiet";
import { createProject, freeColor, finishSetup, listWorkSettings, setNowTickets, setWorkSettings, setProjectTabs, moveProject, regenerateToken, setArchived, setIcon, setLogo, setPrimaryMetric, updateProject } from "@/lib/data/projects";
import { auditList, type AuditEntry } from "@/lib/data/audit";
import { connectSelf } from "@/lib/data/self";
import type { Sql } from "@/lib/db";
import { approveConnect, freeSlug, getConnect, refuseConnect, type ConnectRequest } from "@/lib/data/connect";
import { cleanLine } from "@/lib/text";
import { itemDetail, itemFull, projectHistory, projectIdeas, projectLog, type TrailEntry } from "@/lib/data/load";
import { itemThread, listMessages, markMessagesRead, openQuestions, postMartinMessage, seenMessages, unreadByProject, unreadMessages } from "@/lib/data/messages";
import type { Item, Series } from "@/lib/model";
import { validateProject } from "@/lib/validate";
import { KokpitError } from "@/lib/errors";
import { uploadMartinAsset } from "@/lib/data/assets";
import { setAskTone, setSoundFile } from "@/lib/data/sound";
import { isAskTone, isSoundSlot, type SoundSlot } from "@/lib/sound";
import { ASSET_MAX_INPUT } from "@/lib/images";
import { setProjectPush } from "@/lib/data/push";
import { answerPermit, listPermits, setRemotePermits } from "@/lib/data/permits";
import { agentWords } from "@/lib/data/projects";
import { isPermitAnswer, type PermitView } from "@/lib/permits";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; stale?: boolean; auth?: boolean };

/**
 * `write` = the page data changed (a fresh page goes back with the answer). `wakes` = something a watcher is told may
 * have changed — an answer, a message, a task, the work settings, a token, the language: every project's next
 * `GET /pending` goes to the database again (src/lib/quiet.ts), also when the action failed half way. It is the default
 * on purpose: an action that only READS says so (`wakes` false, see `READS` in test/unit/actions.test.ts); a new action
 * that forgets costs one query per project, never a message that waits an hour for its watcher.
 */
async function run<T extends object>(fn: (ip: string) => Promise<T>, write = true, wakes = true): Promise<Result<T>> {
  let owner = false;
  try {
    try { await requestLocale(getSql()); } catch { /* no database: fn says so */ }
    await assertMartin();
    owner = true;
    const out = await fn(await requestIp());
    if (write) refresh();
    return { ok: true, ...out };
  } catch (e) {
    const msg = errorText(e);
    return { ok: false, error: msg, stale: e instanceof KokpitError && e.code === "stale", auth: e instanceof KokpitError && e.status === 401 };
  } finally {
    if (owner && wakes) await wakeAll();
  }
}

export async function loginAction(_prev: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const pw = form.get("heslo");
  const code = form.get("kod"); // the second factor, while it is on (LoginForm)
  let err: string | null;
  try { await requestLocale(getSql()); } catch { /* no database: login says so */ }
  try {
    err = await login(typeof pw === "string" ? pw : "", typeof code === "string" ? code : null);
  } catch (e) {
    console.error(e);
    err = t("Přihlášení teď nejde (server nebo databáze). Zkus to za chvíli.");
  }
  if (err) return { error: err };
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  await logout();
  redirect("/prihlaseni");
}

export async function logoutAllAction(): Promise<Result> {
  try {
    try { await requestLocale(getSql()); } catch { /* no database: logoutEverywhere says so */ }
    await assertMartin();
    await logoutEverywhere();
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
  redirect("/prihlaseni");
}

/** Nastavení → Druhý faktor: is it on, since when, how many recovery codes are left. */
export async function secondFactorAction(): Promise<Result<{ state: SecondFactorState }>> {
  return run(async () => ({ state: await secondFactorState(getSql()) }), false, false);
}

/** Step one of turning it on: the secret for the app, shown once — as text, as a link for the phone and as a QR code. */
export async function secondFactorBeginAction(): Promise<Result<{ secret: string; uri: string; qr: string[] }>> {
  return run(async () => {
    const h = await headers();
    const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim().replace(/:\d+$/, "");
    const { secret, uri } = await beginSecondFactor(getSql(), host);
    return { secret, uri, qr: qrRows(uri) };
  }, false);
}

/** Step two: a code from the app turns it on. Every other session ends; this browser gets a new one. Recovery codes once. */
export async function secondFactorConfirmAction(code: string): Promise<Result<{ codes: string[]; state: SecondFactorState }>> {
  return run(async (ip) => {
    const sql = getSql();
    const { codes, epoch } = await confirmSecondFactor(sql, code, ip);
    await renewSession(epoch);
    return { codes, state: await secondFactorState(sql) };
  }, false);
}

/** Off — with a code from the app or a recovery code. */
export async function secondFactorOffAction(code: string): Promise<Result<{ state: SecondFactorState }>> {
  return run(async (ip) => {
    const sql = getSql();
    await disableSecondFactor(sql, code, ip);
    return { state: await secondFactorState(sql) };
  }, false);
}

/** Ten new recovery codes (the old ones stop working) — with a code from the app or a recovery code. */
export async function secondFactorCodesAction(code: string): Promise<Result<{ codes: string[]; state: SecondFactorState }>> {
  return run(async (ip) => {
    const sql = getSql();
    const codes = await newRecoveryCodes(sql, code, ip);
    return { codes, state: await secondFactorState(sql) };
  }, false);
}

/** `settings`: the message settings sent with the answer (`{model?}`, src/lib/msgsettings.ts). */
export async function answerAction(id: string, answer: string | null, note: string | null, seen: string, settings: { model?: string | null; effort?: string | null } | null = null) {
  return run(async (ip) => answerDecision(getSql(), id, answer, note, seen, ip, settings));
}

/**
 * An idea's answer. Ideas are not part of the page data (they load with the Návrhy tab), so no `refresh()`: a fresh
 * page in the response would remount the app whenever the address changed in the browser (pushState) since the
 * page was rendered — and with it the open "Projít" mode.
 */
export async function answerIdeaAction(id: string, answer: string | null, note: string | null, seen: string, settings: { model?: string | null; effort?: string | null } | null = null) {
  return run(async (ip) => {
    const sql = getSql();
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new KokpitError(404, "not_found", t("Položka tu už není."));
    const [r] = await sql`select kind from items where id = ${id}`;
    if (!r || r.kind !== "idea") throw new KokpitError(404, "not_found", t("Položka tu už není."));
    return answerDecision(sql, id, answer, note, seen, ip, settings);
  }, false);
}

export async function addTodoAction(projectId: string, input: { title: string; owner: string; area: string | null; due: string | null; note: string | null; model?: string | null; effort?: string | null }) {
  return run(async (ip) => addTodo(getSql(), projectId, input, ip));
}

export async function setTodoAction(id: string, state: "done" | "open" | "dropped") {
  return run(async (ip) => setTodoState(getSql(), id, state, ip));
}

export async function editTodoAction(id: string, input: { title: string; owner: string; area: string | null; due: string | null; note: string | null; model?: string | null; effort?: string | null }) {
  return run(async (ip) => editTodo(getSql(), id, input, ip));
}

type ProjectForm = { slug: string; name: string; color: string; color2: string; description: string; areas: string; links: string };

export async function createProjectAction(input: ProjectForm) {
  return run(async (ip) => {
    const v = validateProject(input);
    if (!v.project) throw new KokpitError(400, "invalid_project", v.error ?? t("Projekt není v pořádku."));
    const { project, token } = await createProject(getSql(), v.project, ip);
    return { slug: project.slug, token };
  });
}

/** A project named after a folder the owner picked on the page (the page then writes its file into that folder). */
export async function createFolderProjectAction(folderName: string) {
  return run(async (ip) => {
    const sql = getSql();
    const name = cleanLine(folderName).slice(0, 80);
    if (!name) throw new KokpitError(400, "invalid_project", t("Název: 1–80 znaků."));
    const { project, token } = await createProject(sql, { slug: await freeSlug(sql, name), name, color: await freeColor(sql), color2: null, description: "", areas: [], links: [] }, ip);
    return { id: project.id, slug: project.slug, token };
  });
}

/** Kokpit's own folder picked on the page: a new token for the project "Kokpit" (the page writes it into the folder). */
export async function connectSelfFolderAction() {
  return run(async (ip) => {
    const r = await getSql().begin((tx) => connectSelf(tx as unknown as Sql, ip));
    return { slug: r.slug, token: r.token as string };
  });
}

/** The request of a connect link (kokpit.py connect), for the page that confirms it. */
export async function connectRequestAction(id: string): Promise<Result<{ request: ConnectRequest | null }>> {
  return run(async () => ({ request: await getConnect(getSql(), id) }), false, false);
}

/**
 * `permits`: the owner ticked "Povolovat příkazy tohoto projektu z Kokpitu" — the client stores it (default off).
 * `into`: attach the folder to this project (one no session has connected to yet) instead of adding a new one.
 */
export async function approveConnectAction(id: string, permits = false, into: string | null = null) {
  return run(async (ip) => approveConnect(getSql(), id, ip, permits === true, typeof into === "string" ? into : null));
}

export async function refuseConnectAction(id: string) {
  return run(async () => { await refuseConnect(getSql(), id); return {}; }, false);
}

export async function updateProjectAction(id: string, input: ProjectForm) {
  return run(async (ip) => {
    const v = validateProject(input);
    if (!v.project) throw new KokpitError(400, "invalid_project", v.error ?? t("Projekt není v pořádku."));
    const p = await updateProject(getSql(), id, v.project, ip);
    return { slug: p.slug };
  });
}

export async function archiveProjectAction(id: string, archived: boolean) {
  return run(async (ip) => { await setArchived(getSql(), id, archived, ip); return {}; });
}

export async function moveProjectAction(id: string, dir: -1 | 1) {
  return run(async (ip) => { await moveProject(getSql(), id, dir === -1 ? -1 : 1, ip); return {}; });
}

export async function regenerateTokenAction(id: string) {
  return run(async (ip) => ({ token: await regenerateToken(getSql(), id, ip) }));
}

export async function primaryMetricAction(id: string, key: string | null) {
  return run(async () => { await setPrimaryMetric(getSql(), id, key); return {}; });
}

export async function auditAction(): Promise<Result<{ entries: AuditEntry[] }>> {
  return run(async () => ({ entries: await auditList(getSql()) }), false, false);
}

/** On demand: full body of an item (decision details, full note). */
export async function detailAction(id: string): Promise<Result<{ body: Record<string, unknown> }>> {
  return run(async () => ({ body: await itemDetail(getSql(), id) }), false, false);
}

/** On demand: the project's log (Záznam). */
export async function logAction(projectId: string): Promise<Result<{ items: Item[] }>> {
  return run(async () => ({ items: await projectLog(getSql(), projectId) }), false, false);
}

/** On demand: the project's number history (Čísla). */
export async function historyAction(projectId: string): Promise<Result<{ series: Series[] }>> {
  return run(async () => ({ series: await projectHistory(getSql(), projectId) }), false, false);
}

/** On demand: one item in full with its trail (detail panel). */
export async function itemFullAction(id: string): Promise<Result<{ item: Item; trail: TrailEntry[] }>> {
  return run(async () => itemFull(getSql(), id), false, false);
}

export async function deleteTodoAction(id: string) {
  return run(async (ip) => deleteTodo(getSql(), id, ip));
}

/**
 * Logo upload (multipart: field "logo"); the type is checked by the file's bytes on the server. `by: "folder"` = the logo
 * the page found in the folder it just added (its session may still replace it; the owner's own upload it never does).
 */
export async function uploadLogoAction(projectId: string, form: FormData, by: "owner" | "folder" = "owner") {
  return run(async (ip) => {
    const f = form.get("logo");
    if (!(f instanceof File) || f.size === 0) throw new KokpitError(400, "logo_empty", t("Vyber soubor s logem."));
    return { hash: await setLogo(getSql(), projectId, new Uint8Array(await f.arrayBuffer()), ip, by === "folder" ? "folder" : "owner") };
  });
}

/** The project's emoji icon (one emoji, `src/lib/icon.ts`); null clears it. */
export async function setIconAction(projectId: string, icon: string | null) {
  return run(async (ip) => ({ icon: await setIcon(getSql(), projectId, icon, ip) }));
}

export async function removeLogoAction(projectId: string) {
  return run(async (ip) => { await setLogo(getSql(), projectId, null, ip); return {}; });
}

/** On demand: the project's ideas (Návrhy). */
export async function ideasAction(projectId: string): Promise<Result<{ items: Item[] }>> {
  return run(async () => ({ items: await projectIdeas(getSql(), projectId) }), false, false);
}

// Messages (Zprávy). None of these refreshes the page: the tab keeps its own list (a refreshed page would also remount
// the app after a client-side address change).

/** Messages of a project, and the Claude limit events of the last 14 days (shown as quiet system lines in Zprávy). */
/**
 * Zprávy: a page of messages (or what is newer than `after` — the poll) and the recent limit events. `open` = ids of
 * Martin's messages the tab still shows as waiting: `seen` says which of them the session has read since (the 👍).
 */
export async function messagesAction(projectId: string, opt: { before?: string | null; after?: string | null; open?: string[] | null } = {}): Promise<Result<{ items: Item[]; more: boolean; limits: LimitEvent[]; seen: { id: string; at: string }[]; asks: { id: string; at: string }[]; unread?: number }>> {
  return run(async () => {
    const sql = getSql();
    const first = !opt.before && !opt.after;
    // `unread` (the newest page only): how many of the session's messages he has not seen — counted before the list is
    // read, so the page marks them as new whatever the page data (minutes old) says
    const unread = first ? await unreadMessages(sql, projectId) : undefined;
    const list = await listMessages(sql, projectId, { before: opt.before, after: opt.after });
    const seen = opt.open?.length ? await seenMessages(sql, projectId, opt.open) : [];
    // `asks`: the session's questions that still wait on him, whole project (also older than the loaded page)
    return { ...list, limits: await recentLimits(sql), seen, asks: await openQuestions(sql, projectId), ...(first ? { unread } : {}) };
  }, false, false);
}

/** Show (and push) the 90 % warning of a Claude limit too (default off: only "vyčerpán" and "obnoven"). */
export async function setLimitWarnAction(on: boolean) {
  return run(async () => { await setLimitWarn(getSql(), !!on); return {}; }, false);
}

/** Push for a plain message from a session too (default on); off = only what waits on the owner. */
/** Nastavení → Zvuk (migrations 035, 036): the owner's own file for one of the two sounds (null = back to the built-in one). */
export async function uploadSoundAction(slot: SoundSlot, form: FormData | null) {
  return run(async (ip) => {
    if (!isSoundSlot(slot)) throw new KokpitError(400, "sound_slot", t("Takový zvuk tu není."));
    if (!form) return { hash: await setSoundFile(getSql(), null, ip, slot) };
    const f = form.get("sound");
    if (!(f instanceof File) || f.size === 0) throw new KokpitError(400, "sound_empty", t("Vyber soubor se zvukem."));
    return { hash: await setSoundFile(getSql(), new Uint8Array(await f.arrayBuffer()), ip, slot) };
  });
}

export async function setAskToneAction(tone: string) {
  return run(async () => {
    if (!isAskTone(tone)) throw new KokpitError(400, "sound_tone", t("Takový zvuk tu není."));
    await setAskTone(getSql(), tone);
    return {};
  });
}

export async function setPushMessagesAction(on: boolean) {
  return run(async () => { await setPushMessages(getSql(), !!on); return {}; }, false);
}

/**
 * `souvisi`: the key of the item the message is about (written in its detail) — the thread of that item.
 * `settings`: the message settings (`{model?}` — who should do it; src/lib/msgsettings.ts), missing = Auto.
 * `odpovedNa`: the id of the message this one answers (a message of the same project), or null.
 */
export async function sendMessageAction(projectId: string, text: string, images: string[] = [], souvisi: string | null = null, settings: { model?: string | null; effort?: string | null } | null = null, odpovedNa: string | null = null): Promise<Result<{ item: Item }>> {
  return run(async (ip) => ({ item: await postMartinMessage(getSql(), projectId, text, ip, images, souvisi, settings, odpovedNa) }), false);
}

/** Messages about one item (its detail's thread). */
export async function threadAction(projectId: string, key: string): Promise<Result<{ items: Item[] }>> {
  return run(async () => ({ items: await itemThread(getSql(), projectId, key) }), false, false);
}

/** One image for a message (form field "file"); the browser has already shrunk big photos below the 4 MB request limit. */
export async function uploadMessageImageAction(projectId: string, form: FormData): Promise<Result<{ asset: string }>> {
  return run(async (ip) => {
    const f = form.get("file");
    if (!(f instanceof File)) throw new KokpitError(400, "asset_empty", t("Soubor chybí."));
    if (f.size > ASSET_MAX_INPUT) throw new KokpitError(413, "asset_too_large", t("Obrázek je po zmenšení pořád větší než 4 MB."));
    return uploadMartinAsset(getSql(), projectId, new Uint8Array(await f.arrayBuffer()), ip);
  }, false);
}

/** He has seen the project's messages up to `upTo` (the newest message his page has shown; see markMessagesRead). */
export async function messagesReadAction(projectId: string, upTo: string | null = null): Promise<Result> {
  return run(async () => markMessagesRead(getSql(), projectId, upTo), false);
}

/** Push notifications for a project on or off (Martin's devices all at once). */
export async function setProjectPushAction(projectId: string, on: boolean) {
  return run(async (ip) => { await setProjectPush(getSql(), projectId, !!on, ip); return {}; });
}

/** Which tabs a project shows (Teď always). */
export async function setProjectTabsAction(projectId: string, tabs: string[]) {
  return run(async (ip) => ({ tabs: await setProjectTabs(getSql(), projectId, tabs, ip) }));
}

/** "Zobrazit projekt i tak": the owner ends a project's first setup himself (migration 026) — it can never get stuck. */
export async function finishSetupAction(projectId: string) {
  return run(async (ip) => { await finishSetup(getSql(), projectId, "martin", "martin", ip); return {}; });
}

/** Jira tickets as a panel on Teď. */
export async function setNowTicketsAction(projectId: string, on: boolean) {
  return run(async (ip) => { await setNowTickets(getSql(), projectId, !!on, ip); return {}; });
}

/** The project's work settings (model, effort — `{model?, effort?}`, Auto = null): lasting, for all devices (migration 013). */
export async function setWorkSettingsAction(projectId: string, settings: { model?: string | null; effort?: string | null }) {
  return run(async (ip) => ({ work: await setWorkSettings(getSql(), projectId, settings, ip) }), false);
}

/**
 * Polled every 15 s while the page is visible: the work settings of every project (another device may switch), how the
 * work on Martin's messages is going (016) and every project's unread messages (`unread`, counted at `unreadAt`) — a
 * message in a project he has left shows on it within seconds, not with the page data two minutes later.
 */
export async function workSettingsAction() {
  return run(async () => {
    const sql = getSql();
    const [work, progress, counts] = await Promise.all([listWorkSettings(sql), listProgress(sql), unreadByProject(sql)]);
    return { work, progress, unread: counts.unread, asks: counts.asks, newest: counts.newest, newestAsk: counts.newestAsk, unreadAt: counts.now };
  }, false, false);
}

/** "Vyřízeno": one piece of work that waits on the owner is settled by hand (ceka-na-tebe → hotovo). */
export async function closeWaitingAction(id: string): Promise<Result<{ progress: Progress }>> {
  return run(async (ip) => ({ progress: await closeWaiting(getSql(), id, ip) }), false);
}

/**
 * "Mám přečteno" on Přehled's "Od tvé poslední návštěvy" (migration 024): the mark moves to `seen`, the time of the page
 * data Martin was looking at. The fresh page in the response carries the block counted from the new mark.
 */
export async function markVisitAction(seen: string): Promise<Result<{ mark: string }>> {
  return run(async () => ({ mark: await markVisit(getSql(), seen) }));
}

/**
 * Claude Code permission prompts waiting on the owner (migrations 022, 023) — only those whose hook still asks; polled
 * every few seconds while the page is visible. `now` is the server's time, for "čeká 12 min".
 */
export async function permitsAction(): Promise<Result<{ permits: PermitView[]; now: string }>> {
  return run(async () => ({ permits: await listPermits(getSql()), now: new Date().toISOString() }), false, false);
}

/**
 * The owner allows once / denies one permission prompt. `took` false (with `message` to show) = nobody waits for the
 * answer any more: its hook stopped asking (answered in the terminal, Claude exited), it was withdrawn or answered.
 */
export async function answerPermitAction(id: string, answer: "allow" | "deny"): Promise<Result<{ took: boolean; message?: string }>> {
  return run(async (ip) => {
    if (typeof id !== "string" || !isPermitAnswer(answer)) throw new KokpitError(400, "invalid_answer", t("Odpověď je jen allow nebo deny."));
    const sql = getSql();
    const took = await answerPermit(sql, id, answer, ip);
    if (took) return { took };
    const [r] = await sql`select project_id from permit_requests where id::text = ${id}`;
    return { took, message: t("{Agent} už na odpověď nečeká.", await agentWords(sql, r ? String(r.project_id) : "")) };
  }, false);
}

/** Nastavení: answering Claude's permission prompts from Kokpit on or off (off withdraws what waits). */
export async function setRemotePermitsAction(on: boolean) {
  return run(async (ip) => setRemotePermits(getSql(), on === true, ip));
}

/** Appearance kept with the account (`{look?, theme?, icon?, lang?, menuName?, menuRow?}`, migrations 014, 019) — survives updates and other devices. */
export async function setAppearanceAction(patch: { look?: string; theme?: string; icon?: string; lang?: string; menuName?: string; menuRow?: string }) {
  return run(async (ip) => ({ appearance: await setAppearance(getSql(), patch, ip) }), false);
}

/** Termíny: mass mails per day (tiles of the group "Maily"), for the calendar. */
export async function mailDaysAction(projectId: string): Promise<Result<{ days: Record<string, MailDay[]> }>> {
  return run(async () => {
    if (!/^[0-9a-f-]{36}$/.test(projectId)) return { days: {} };
    return { days: await projectMailDays(getSql(), projectId) };
  }, false, false);
}

/** Čísla · Přehled: the project's board (migration 017), loaded with the tab. */
export async function numbersBoardAction(projectId: string): Promise<Result<{ board: Board | null; analyses: Analysis[] }>> {
  return run(async () => {
    if (!/^[0-9a-f-]{36}$/.test(projectId)) return { board: null, analyses: [] };
    const sql = getSql();
    const [board, analyses] = await Promise.all([getBoard(sql, projectId), getAnalyses(sql, projectId)]);
    return { board, analyses };
  }, false, false);
}

