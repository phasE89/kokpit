/**
 * The folder picked on Nový projekt survives a reload of the page (a new build loaded by itself or by the flow, a
 * refresh by hand): its handle is kept in IndexedDB (a `FileSystemDirectoryHandle` can be stored there, nothing about
 * it is readable without a new permission). One record, forgotten on success, on „Vybrat jinou“, on leaving Nový
 * projekt, and ignored after 15 minutes. Without IndexedDB nothing is kept and the page works as before.
 *
 * A mark in session storage says the browser's folder window was open: a page that starts with it still set was
 * reloaded while the window was open (the pick never reached the page), and says so instead of nothing.
 */

export const KEEP_MS = 15 * 60_000;
export const PICKING_MS = 10 * 60_000;

export type Kept<H> = { handle: H; permits: boolean };

/** A stored record that may be used now: a directory handle, kept less than KEEP_MS ago (not from the future). */
export function keptUsable(v: unknown, now: number): v is { handle: { kind: "directory"; name: string }; permits?: unknown; at: number } {
  if (!v || typeof v !== "object") return false;
  const r = v as { handle?: unknown; at?: unknown };
  const h = r.handle as { kind?: unknown; name?: unknown } | null | undefined;
  if (!h || typeof h !== "object" || h.kind !== "directory" || typeof h.name !== "string") return false;
  return typeof r.at === "number" && r.at <= now + 60_000 && now - r.at < KEEP_MS;
}

/** The picking mark (ms since epoch, as stored) still means "reloaded while the window was open". */
export function pickingInterrupted(mark: string | null, now: number): boolean {
  const at = mark ? Number(mark) : NaN;
  return Number.isFinite(at) && at <= now + 60_000 && now - at < PICKING_MS;
}

const DB = "kokpit";
const STORE = "slozka";
const KEY = "vybrana";
const PICKING = "kokpit-vyber-slozky";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** One request in its own transaction; null on any failure. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<{ value: T } | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        let value = undefined as T;
        req.onsuccess = () => { value = req.result; };
        tx.oncomplete = () => resolve({ value });
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null); // DataCloneError (a handle that cannot be stored) and the like
      }
    });
  } finally {
    db.close();
  }
}

/** Keeps the picked folder; false = not kept (no IndexedDB, or the handle cannot be stored). */
export async function keepFolder(handle: object, permits: boolean): Promise<boolean> {
  return !!(await run("readwrite", (s) => s.put({ handle, permits, at: Date.now() }, KEY)));
}

/** The folder kept less than 15 minutes ago, or null. */
export async function readKeptFolder<H>(): Promise<Kept<H> | null> {
  const r = await run("readonly", (s) => s.get(KEY) as IDBRequest<unknown>);
  const v = r?.value;
  if (!keptUsable(v, Date.now())) {
    if (v !== undefined) void forgetKeptFolder();
    return null;
  }
  return { handle: v.handle as H, permits: v.permits === true };
}

export async function forgetKeptFolder(): Promise<void> {
  await run("readwrite", (s) => s.delete(KEY));
}

/** The browser's folder window opens (true) or has closed (false). */
export function markPicking(on: boolean): void {
  try {
    if (on) window.sessionStorage.setItem(PICKING, String(Date.now())); else window.sessionStorage.removeItem(PICKING);
  } catch { /* no storage: nothing to say after a reload */ }
}

/** Was the page reloaded while the folder window was open? Reads the mark once (and clears it). */
export function takePickingInterrupted(): boolean {
  try {
    const mark = window.sessionStorage.getItem(PICKING);
    if (mark === null) return false;
    window.sessionStorage.removeItem(PICKING);
    return pickingInterrupted(mark, Date.now());
  } catch {
    return false;
  }
}
