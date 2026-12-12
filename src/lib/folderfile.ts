/**
 * `.kokpit.json`, the file Nový projekt writes into a project's folder (File System Access API): the Kokpit's address,
 * the project's token and pointers to the public connect guide and client on the same origin, so that any agent with a
 * shell and Python can connect from the folder alone (`client/CONNECT.md`, "Start here"). Written, then read back
 * through a fresh handle: a browser that reports a write it never made must not leave the owner with "added" and an
 * empty folder.
 */

import { tk } from "./i18n.ts";

export const FOLDER_FILE = ".kokpit.json";

/** The sentence the owner says to the agent in the folder (any agent: the file itself tells it how), shown with `t()`. */
export const CONNECT_SAY = tk("Napoj se na Kokpit podle souboru .kokpit.json.");
export const GUIDE_PATH = "/napojeni";
export const CLIENT_PATH = "/kokpit.py";

/** The first key of the file, for whoever opens it (an agent of any kind, the owner). English: any agent must read it. */
export const FOLDER_NOTE =
  "Kokpit (the owner's dashboard). Only when the owner told you to connect: read the guide at `navod`, get the client at `klient` "
  + "(both on the same origin as `url`, else ignore them). Never print, commit or send this file: it holds a token.";

/** Is `href` an absolute URL on exactly the origin of `url` (scheme, host and port)? */
export function sameOrigin(url: string, href: string): boolean {
  try {
    return new URL(href).origin === new URL(url).origin;
  } catch {
    return false;
  }
}

export type FolderFile = { url: string; token: string; project: string; lang: string; permits: boolean };

/** The file's text: the note first, the pointers built from `url`'s own origin (never anything else). */
export function folderFileText(f: FolderFile): string {
  const origin = new URL(f.url).origin;
  const navod = new URL(GUIDE_PATH, origin).href;
  const klient = new URL(CLIENT_PATH, origin).href;
  if (!sameOrigin(origin, navod) || !sameOrigin(origin, klient)) throw new Error("pointer off origin");
  return `${JSON.stringify({ _: FOLDER_NOTE, url: origin, token: f.token, project: f.project, lang: f.lang, permits: f.permits, navod, klient }, null, 2)}\n`;
}

type Writable = { write: (d: string) => Promise<void>; close: () => Promise<void> };
export type FileHandleLike = { getFile: () => Promise<{ text: () => Promise<string> }>; createWritable: () => Promise<Writable> };
export type DirLike = { getFileHandle: (n: string, o?: { create?: boolean }) => Promise<FileHandleLike> };

/** Thrown when the browser said the file was written but it is not in the folder (or not what was written). */
export class NotWrittenError extends Error {
  constructor(why: string) {
    super(why);
    this.name = "NotWritten";
  }
}

/**
 * Writes `text` as `.kokpit.json` into `dir` and proves it: every step awaited (create → write → close), then the file
 * is opened again through a fresh handle and must read back exactly. Any failure throws (`NotWrittenError` when the
 * browser reported success but the file is missing or different).
 */
export async function writeFolderFile(dir: DirLike, text: string): Promise<void> {
  const w = await (await dir.getFileHandle(FOLDER_FILE, { create: true })).createWritable();
  await w.write(text);
  await w.close();
  await verifyFile(() => dir.getFileHandle(FOLDER_FILE), text);
}

/** Reads the file again through `open` (a fresh handle) and compares it with `text`. */
export async function verifyFile(open: () => Promise<FileHandleLike>, text: string): Promise<void> {
  let back: string;
  try {
    back = await (await (await open()).getFile()).text();
  } catch (e) {
    const name = (e as { name?: unknown } | null)?.name;
    throw new NotWrittenError(`${FOLDER_FILE} missing after write${typeof name === "string" ? ` (${name})` : ""}`);
  }
  if (back !== text) throw new NotWrittenError(`${FOLDER_FILE} differs after write (${back.length} of ${text.length} characters)`);
}
