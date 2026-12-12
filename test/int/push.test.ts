/**
 * Push: subscriptions only with Martin's session (same origin), a session's writes reach a (fake) push service
 * encrypted and only for what waits on Martin, the 2-minute brake merges, a visible device gets nothing, the
 * per-project switch, a gone subscription (410) is deleted.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createECDH, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { setProjectPush } from "../../src/lib/data/push.ts";
import { setPushMessages } from "../../src/lib/data/limits.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { flushHeld, heldWait } from "../../src/lib/push/send.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";

const ece = createRequire(import.meta.url)("http_ece") as { decrypt: (b: Buffer, p: Record<string, unknown>) => Buffer };
const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let P: { id: string; token: string; name: string };
let cookie = "";
let n = 0;

// a fake push service: records requests, answers with `reply`
type Got = { path: string; headers: Record<string, string | string[] | undefined>; body: Buffer };
const got: Got[] = [];
let reply = 201;
let fake: Server;
let port = 0;
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const authSecret = randomBytes(16).toString("base64url");
const keys = { p256dh: ecdh.getPublicKey().toString("base64url"), auth: authSecret };
const decrypt = (b: Buffer) => JSON.parse(ece.decrypt(b, { version: "aes128gcm", privateKey: ecdh, authSecret }).toString("utf8"));

const martin = (method: string, path: string, body: unknown, extra: Record<string, string> = {}) =>
  fetch(`${BASE}${path}`, { method, redirect: "manual", headers: { cookie, origin: BASE, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
const api = (method: string, path: string, body: unknown) =>
  fetch(`${BASE}/api/v1${path}`, { method, headers: { "x-real-ip": `10.60.0.${++n % 250}`, authorization: `Bearer ${P.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
async function waitFor(count: number, ms = 6000) {
  const end = Date.now() + ms;
  while (got.length < count && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
}
const quiet = () => new Promise((r) => setTimeout(r, 1500));
let subId = "";
const endpoint = () => `http://127.0.0.1:${port}/push/x`;

before(async () => {
  fake = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { got.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) }); res.statusCode = reply; res.end(); });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
  port = (fake.address() as { port: number }).port;
  await sql`delete from projects`;
  await sql`delete from push_subscriptions`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "iota", name: "Projekt Iota", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  P = { id: a.project.id, token: a.token, name: "Projekt Iota" };
  const [s] = await sql`select session_epoch from settings`;
  cookie = `${COOKIE}=${await signSession(process.env.KOKPIT_SESSION_SECRET as string, process.env.KOKPIT_PASSWORD_HASH, Number(s.session_epoch))}`;
});
after(async () => { fake.close(); await sql.end(); });
beforeEach(async () => { got.length = 0; reply = 201; await sql`delete from push_throttle`; await sql`update push_subscriptions set visible_until = null`; });

test("subscriptions: only Martin, same origin, a push service address", async () => {
  const sub = { endpoint: endpoint(), keys, label: "Test" };
  assert.equal((await fetch(`${BASE}/push/odber`, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify(sub) })).status, 401);
  // a project token is not a session
  assert.equal((await fetch(`${BASE}/push/odber`, { method: "POST", redirect: "manual", headers: { authorization: `Bearer ${P.token}`, "content-type": "application/json" }, body: JSON.stringify(sub) })).status, 401);
  assert.equal((await martin("POST", "/push/odber", sub, { origin: "https://evil.example" })).status, 403);
  assert.equal((await martin("POST", "/push/odber", { ...sub, endpoint: "ftp://x.example/a" })).status, 400);
  assert.equal((await martin("POST", "/push/odber", { ...sub, keys: { p256dh: "x", auth: "y" } })).status, 400);
  const r = await martin("POST", "/push/odber", sub);
  assert.equal(r.status, 200);
  subId = (await r.json()).id;
  assert.match(subId, /^[0-9a-f-]{36}$/);
  // the same device again = the same row
  assert.equal((await (await martin("POST", "/push/odber", sub)).json()).id, subId);
  const [{ c }] = await sql`select count(*)::int as c from push_subscriptions`;
  assert.equal(c, 1);
  // the service worker is public (no data), the API of a project cannot touch subscriptions
  assert.equal((await fetch(`${BASE}/sw.js`, { redirect: "manual" })).status, 200);
  assert.equal((await fetch(`${BASE}/api/v1/push`, { headers: { authorization: `Bearer ${P.token}` } })).status, 404);
});

test("a new decision → one encrypted notification without content; the brake merges the next ones", async () => {
  const r = await api("PUT", "/items", [{ key: "d-1", kind: "decision", title: "Tajný název rozhodnutí", body: { options: [{ id: "a", label: "A" }] } }]);
  assert.equal(r.status, 200);
  const id = (await r.json()).results[0].id;
  await waitFor(1);
  assert.equal(got.length, 1);
  const h = got[0].headers;
  assert.equal(h["content-encoding"], "aes128gcm");
  assert.match(String(h.authorization), /^vapid t=.+, k=.+/);
  assert.ok(Number(h.ttl) > 0);
  assert.ok(!got[0].body.toString("latin1").includes("rozhodnut"), "payload is encrypted");
  assert.deepEqual(decrypt(got[0].body), { title: "Projekt Iota: nové rozhodnutí", url: `/p/iota?d=${id}`, tag: "iota" });
  // within 2 minutes: nothing, counted
  await api("PUT", "/items", [{ key: "d-2", kind: "decision", title: "Druhé" }]);
  await api("POST", "/messages", { text: "Mám to pustit?", odpovedi: ["Ano", "Ne"] });
  await quiet();
  assert.equal(got.length, 1);
  const [t] = await sql`select held from push_throttle`;
  assert.equal(t.held, 2);
  // after the window: the next one carries the count
  await sql`update push_throttle set last_at = now() - interval '3 minutes'`;
  await api("PUT", "/items", [{ key: "t-1", kind: "todo", owner: "martin", title: "Spěchá", priority: 2 }]);
  await waitFor(2);
  assert.equal(got.length, 2);
  assert.deepEqual(decrypt(got[1].body), { title: "Projekt Iota: 3 nové věci", url: "/p/iota", tag: "iota" });
});

test("only what waits on Martin", async () => {
  await api("PUT", "/items", [
    { key: "c-1", kind: "todo", owner: "claude", title: "Claude dělá", priority: 2 },
    { key: "tile-1", kind: "tile", title: "Dlaždice" },
    { key: "log-1", kind: "log", title: "Záznam" },
    { key: "u-ok", kind: "todo", owner: "martin", title: "Obyčejný úkol" },
  ]);
  await quiet();
  assert.equal(got.length, 0);
  // a plain message: not when Martin switched messages off (migration 029)
  await setPushMessages(sql, false);
  await api("POST", "/messages", { text: "Jen info." });
  await quiet();
  assert.equal(got.length, 0);
  assert.equal((await sql`select count(*)::int as c from push_throttle`)[0].c, 0, "a message nobody wants is not counted either");
  // a message with answers asks; the push names the project's agent (migration 028)
  await sql`update projects set agent = 'Codex' where slug = 'iota'`;
  await api("POST", "/messages", { text: "Pustit?", odpovedi: ["Ano"] });
  await waitFor(1);
  assert.deepEqual(decrypt(got[0].body), { title: "Projekt Iota: Codex se ptá", url: "/p/iota/zpravy", tag: "iota" });
  await sql`update projects set agent = null where slug = 'iota'`;
  // urgent through /set
  await sql`delete from push_throttle`;
  await api("PUT", "/items", [{ key: "e-1", kind: "event", title: "Termín" }]);
  await api("POST", "/items/e-1/set", { priority: 2 });
  await waitFor(2);
  assert.equal(decrypt(got[1].body).title, "Projekt Iota: spěchá");
  await setPushMessages(sql, true);
});

test("a plain message from the session is pushed when Martin wants messages; what the brake held goes out when the window ends", async () => {
  assert.equal((await loadDashboard(sql)).pushMessages, true);
  // a project that sent a heartbeat before clients named their agent: Claude (a project never heard from: "od agenta")
  await sql`update projects set heartbeat_at = now() where slug = 'iota'`;
  await api("POST", "/messages", { text: "Jdu na to. Tajný obsah zprávy." });
  await waitFor(1);
  assert.deepEqual(decrypt(got[0].body), { title: "Projekt Iota: zpráva od Clauda", url: "/p/iota/zpravy", tag: "iota" });
  // a minute later the answer: held by the brake …
  await api("POST", "/messages", { text: "Hotovo." });
  await quiet();
  assert.equal(got.length, 1);
  const project = { id: P.id, name: P.name, slug: "iota", agent: null, heartbeatAt: new Date().toISOString() } as never;
  const last = [{ kind: "msg" as const, itemId: "x" }];
  assert.ok((await heldWait(sql, P.id)) > 60_000, "the server waits for the end of the window");
  assert.deepEqual(Object.values(await flushHeld(sql, project, last)), ["held"], "the window is not over: nothing yet");
  // … and sent once the window is over, worded as the one message it is
  await sql`update push_throttle set last_at = now() - interval '3 minutes'`;
  assert.equal(await heldWait(sql, P.id), 0);
  assert.deepEqual(Object.values(await flushHeld(sql, project, last)), ["sent"]);
  await waitFor(2);
  assert.equal(decrypt(got[1].body).title, "Projekt Iota: zpráva od Clauda");
  assert.equal((await sql`select held from push_throttle`)[0].held, 0);
  // nothing held: a second flush sends nothing and does not start a new window
  const [{ last_at: before }] = await sql`select last_at from push_throttle`;
  assert.deepEqual(Object.values(await flushHeld(sql, project, last)), ["none"]);
  assert.equal(String((await sql`select last_at from push_throttle`)[0].last_at), String(before));
  // held while Martin opened Kokpit on the device: he is looking, nothing is sent later and nothing is counted on
  await sql`update push_throttle set held = 2, last_at = now() - interval '3 minutes'`;
  assert.equal((await martin("POST", "/push/videt", { id: subId, visible: true })).status, 200);
  assert.deepEqual(Object.values(await flushHeld(sql, project, last)), ["visible"]);
  assert.equal((await sql`select held from push_throttle`)[0].held, 0);
  assert.equal(got.length, 2);
  await sql`update projects set heartbeat_at = null where slug = 'iota'`;
});

test("Kokpit visible on the device → nothing; the project switch; a gone subscription is deleted", async () => {
  assert.equal((await martin("POST", "/push/videt", { id: subId, visible: true })).status, 200);
  await api("PUT", "/items", [{ key: "d-3", kind: "decision", title: "Vidí to" }]);
  await quiet();
  assert.equal(got.length, 0);
  assert.equal((await martin("POST", "/push/videt", { id: subId, visible: false })).status, 200);
  assert.equal((await martin("POST", "/push/videt", { id: "00000000-0000-0000-0000-000000000000", visible: true })).status, 404);

  await setProjectPush(sql, P.id, false, null);
  await api("PUT", "/items", [{ key: "d-4", kind: "decision", title: "Vypnuto" }]);
  await quiet();
  assert.equal(got.length, 0);
  await setProjectPush(sql, P.id, true, null);

  reply = 410;
  await api("PUT", "/items", [{ key: "d-5", kind: "decision", title: "Pryč" }]);
  await waitFor(1);
  await quiet();
  const [{ c }] = await sql`select count(*)::int as c from push_subscriptions`;
  assert.equal(c, 0);
});

test("turning a device off deletes it", async () => {
  const r = await martin("POST", "/push/odber", { endpoint: endpoint(), keys, label: "Test" });
  const id = (await r.json()).id;
  assert.equal((await martin("DELETE", "/push/odber", { id })).status, 200);
  const [{ c }] = await sql`select count(*)::int as c from push_subscriptions`;
  assert.equal(c, 0);
});
