/** The sound of a new message (migration 035): the file is the owner's only, checked by content; the poll's `newest`. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { getSql } from "../../src/lib/db.ts";
import { KokpitError } from "../../src/lib/errors.ts";
import { COOKIE, signSession } from "../../src/lib/auth/session.ts";
import { createProject, setArchived } from "../../src/lib/data/projects.ts";
import { unreadByProject } from "../../src/lib/data/messages.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";
import { setAskTone, setSoundFile } from "../../src/lib/data/sound.ts";
import { SOUND_MAX } from "../../src/lib/sound.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let cookie = "";
const wav = new Uint8Array(Buffer.concat([Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1"), Buffer.alloc(40)]));

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "zvuk", name: "Projekt Zvuk", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  const [s] = await sql`select session_epoch from settings`;
  cookie = `${COOKIE}=${await signSession(process.env.KOKPIT_SESSION_SECRET as string, process.env.KOKPIT_PASSWORD_HASH, Number(s.session_epoch))}`;
});
after(async () => {
  await setSoundFile(sql, null, null);
  await setSoundFile(sql, null, null, "ceka");
  await setAskTone(sql, "zvonek");
  await sql.end();
});

test("sound: the owner's file is stored, served to him only, and taken back", async () => {
  await setSoundFile(sql, null, null);
  assert.equal((await loadDashboard(sql)).soundHash, null);
  assert.equal((await fetch(`${BASE}/media/zvuk`, { headers: { cookie } })).status, 404);
  const is = (code: string) => (e: unknown) => e instanceof KokpitError && e.code === code;
  await assert.rejects(setSoundFile(sql, new Uint8Array(Buffer.from("<svg>")), null), is("sound_type"));
  await assert.rejects(setSoundFile(sql, new Uint8Array(SOUND_MAX + 1), null), is("sound_too_large"));
  const hash = await setSoundFile(sql, wav, null);
  assert.equal((await loadDashboard(sql)).soundHash, hash);
  const r = await fetch(`${BASE}/media/zvuk?v=${hash}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "audio/wav");
  assert.match(r.headers.get("cache-control") ?? "", /^private/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), wav);
  assert.equal((await fetch(`${BASE}/media/zvuk?v=${hash}`, { headers: { cookie, "if-none-match": r.headers.get("etag") as string } })).status, 304);
  assert.equal((await fetch(`${BASE}/media/zvuk`, { redirect: "manual" })).status, 303, "not signed in");
  assert.equal((await fetch(`${BASE}/media/zvuk`, { redirect: "manual", headers: { authorization: `Bearer ${A.token}` } })).status, 303, "nor a project's token");
});

test("sound: `newest` moves with an agent's message, also one already read; archived projects do not count", async () => {
  assert.equal((await unreadByProject(sql)).newest, "");
  const say = async () => {
    const r = await fetch(`${BASE}/api/v1/messages`, { method: "POST", headers: { "x-real-ip": "10.61.0.1", authorization: `Bearer ${A.token}`, "content-type": "application/json" }, body: JSON.stringify({ text: "Hotovo." }) });
    assert.equal(r.status, 201);
  };
  await say();
  const one = (await unreadByProject(sql)).newest;
  assert.ok(!Number.isNaN(Date.parse(one)));
  await sql`update projects set messages_seen_at = now() + interval '1 hour' where id = ${A.id}`;
  await say();
  const two = await unreadByProject(sql);
  assert.ok(two.newest > one);
  assert.equal(two.unread[A.id], 0);
  const poll = await (await fetch(`${BASE}/novinky?cist=1`, { headers: { cookie } })).json() as { newest: string };
  assert.equal(poll.newest, two.newest);
  await setArchived(sql, A.id, true, null);
  assert.equal((await unreadByProject(sql)).newest, "");
});

test("sound: what waits on him has its own file and built-in tone; `newestAsk` moves with a question and a decision only", async () => {
  await setAskTone(sql, "zvonek");
  const main = await setSoundFile(sql, wav, null);
  const other = new Uint8Array([...wav, 1, 2]);
  const ask = await setSoundFile(sql, other, null, "ceka");
  await setAskTone(sql, "tukani");
  const d = await loadDashboard(sql);
  assert.deepEqual([d.soundHash, d.askSound], [main, { tone: "tukani", hash: ask }]);
  assert.deepEqual(new Uint8Array(await (await fetch(`${BASE}/media/zvuk?v=${ask}`, { headers: { cookie } })).arrayBuffer()), other);
  assert.deepEqual(new Uint8Array(await (await fetch(`${BASE}/media/zvuk?v=${main}`, { headers: { cookie } })).arrayBuffer()), wav);
  await assert.rejects(sql`update settings set ask_tone = 'fanfara'`);

  await setArchived(sql, A.id, false, null);
  const call = async (method: string, path: string, body: unknown) => {
    const r = await fetch(`${BASE}/api/v1${path}`, { method, headers: { "x-real-ip": "10.61.0.2", authorization: `Bearer ${A.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.ok(r.ok, `${path} ${r.status}`);
  };
  await call("POST", "/messages", { text: "Jen zpráva." });
  const none = await unreadByProject(sql);
  assert.equal(none.newestAsk, "");
  await call("POST", "/messages", { text: "Pustit to?", odpovedi: ["Ano", "Ne"] });
  const q = await unreadByProject(sql);
  assert.equal(q.newestAsk, q.newest);
  await call("PUT", "/items", [{ key: "d1", kind: "decision", title: "Co s tím?", body: { options: [{ id: "a", label: "A" }] } }]);
  const dec = await unreadByProject(sql);
  assert.ok(dec.newestAsk > q.newestAsk);
  assert.equal(dec.newest, q.newest, "a decision is no message");
});
