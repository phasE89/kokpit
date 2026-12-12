import { test } from "node:test";
import assert from "node:assert/strict";
import { CONNECT_SAY, FOLDER_NOTE, NotWrittenError, folderFileText, sameOrigin, writeFolderFile } from "../../src/lib/folderfile.ts";
import { isUnconnected } from "../../src/lib/model.ts";
import { EN } from "../../src/lib/i18n/en.ts";

const file = { url: "https://kokpit.example.cz", token: `kk_${"a".repeat(43)}`, project: "pekarna", lang: "cs", permits: false };

test(".kokpit.json: a note first, the pointers to the guide and the client on the page's own origin", () => {
  const cfg = JSON.parse(folderFileText(file)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(cfg), ["_", "url", "token", "project", "lang", "permits", "navod", "klient"]);
  assert.equal(cfg._, FOLDER_NOTE);
  assert.equal(cfg.navod, "https://kokpit.example.cz/napojeni");
  assert.equal(cfg.klient, "https://kokpit.example.cz/kokpit.py");
  assert.match(FOLDER_NOTE, /never print, commit or send this file/i);
  assert.match(FOLDER_NOTE, /same origin as `url`/);
  // only the origin of the address counts: a path, a query or a port stays the origin's
  const odd = JSON.parse(folderFileText({ ...file, url: "http://localhost:57471/novy-projekt?x=1" })) as Record<string, string>;
  assert.deepEqual([odd.url, odd.navod, odd.klient], ["http://localhost:57471", "http://localhost:57471/napojeni", "http://localhost:57471/kokpit.py"]);
  assert.ok(folderFileText(file).endsWith("}\n"));
});

test("sameOrigin: scheme, host and port must all match", () => {
  assert.equal(sameOrigin("https://k.example", "https://k.example/napojeni"), true);
  assert.equal(sameOrigin("https://k.example", "https://K.EXAMPLE:443/kokpit.py"), true);
  for (const bad of ["http://k.example/napojeni", "https://k.example:8443/x", "https://k.example.evil.cz/x", "https://evil.cz/k.example", "/napojeni", "nesmysl"])
    assert.equal(sameOrigin("https://k.example", bad), false, bad);
});

test("the sentence for the agent in the folder has English", () => {
  assert.equal(CONNECT_SAY, "Napoj se na Kokpit podle souboru .kokpit.json.");
  assert.equal(EN[CONNECT_SAY], "Connect to Kokpit using the .kokpit.json file in this folder.");
});

/** A folder handle of the File System Access API whose writes go to `disk` — or, `lose`, vanish although they resolve. */
function folder(opts: { lose?: boolean; change?: (s: string) => string; failClose?: boolean } = {}) {
  const disk = new Map<string, string>();
  const calls: string[] = [];
  return {
    disk, calls,
    getFileHandle: async (n: string, o?: { create?: boolean }) => {
      calls.push(`open ${n}${o?.create ? " create" : ""}`);
      if (!o?.create && !disk.has(n)) throw Object.assign(new Error("A requested file or directory could not be found"), { name: "NotFoundError" });
      return {
        getFile: async () => ({ text: async () => disk.get(n) ?? "" }),
        createWritable: async () => {
          let buf = "";
          return {
            write: async (d: string) => { calls.push("write"); buf += d; },
            close: async () => {
              calls.push("close");
              if (opts.failClose) throw Object.assign(new Error("closed"), { name: "InvalidStateError" });
              if (!opts.lose) disk.set(n, opts.change ? opts.change(buf) : buf);
            },
          };
        },
      };
    },
  };
}

test("writing .kokpit.json: created, written, closed and read back through a fresh handle", async () => {
  const dir = folder();
  const text = folderFileText(file);
  await writeFolderFile(dir, text);
  assert.equal(dir.disk.get(".kokpit.json"), text);
  assert.deepEqual(dir.calls, ["open .kokpit.json create", "write", "close", "open .kokpit.json"]);
});

test("writing .kokpit.json: a write the browser reports but never makes is no success", async () => {
  // Opera on Windows, 9. 12. 2026: every step resolved, the folder stayed empty
  const lost = folder({ lose: true });
  await assert.rejects(writeFolderFile(lost, folderFileText(file)), (e: unknown) => e instanceof NotWrittenError && /missing after write \(NotFoundError\)/.test((e as Error).message));
  // a file that reads back different (cut short)
  const cut = folder({ change: (s) => s.slice(0, 20) });
  await assert.rejects(writeFolderFile(cut, folderFileText(file)), (e: unknown) => e instanceof NotWrittenError && (e as Error).name === "NotWritten" && /differs/.test((e as Error).message));
  // a failed close is an error too (never "added")
  const closing = folder({ failClose: true });
  await assert.rejects(writeFolderFile(closing, folderFileText(file)), /closed/);
  assert.equal(closing.disk.size, 0);
});

test("unconnected project: no heartbeat, first setup not started, not Kokpit's own, not removed", () => {
  const p = { isSelf: false, archived: false, heartbeatAt: null, setupDoneAt: null };
  assert.equal(isUnconnected(p), true);
  assert.equal(isUnconnected({ ...p, heartbeatAt: "2026-12-09T10:00:00Z" }), false);
  assert.equal(isUnconnected({ ...p, setupDoneAt: "2026-12-09T10:30:00Z" }), false);
  assert.equal(isUnconnected({ ...p, setupDoneAt: undefined }), false); // from before migration 026 = done
  assert.equal(isUnconnected({ ...p, isSelf: true }), false);
  assert.equal(isUnconnected({ ...p, archived: true }), false);
});
