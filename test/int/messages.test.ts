/**
 * Messages (Zprávy): the session writes through the API, Martin through his actions; /pending carries each of
 * Martin's messages once (until /seen); a session can never write, change or delete Martin's message; projects are
 * isolated; unread = Claude's messages after Martin's last visit.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { getSql } from "../../src/lib/db.ts";
import { createProject } from "../../src/lib/data/projects.ts";
import { itemThread, listMessages, markMessagesRead, openQuestions, postMartinMessage, seenMessages, unreadByProject, unreadMessages } from "../../src/lib/data/messages.ts";
import { loadDashboard } from "../../src/lib/data/load.ts";

const BASE = process.env.TEST_BASE ?? "http://localhost:57472";
const sql = getSql();
let A: { id: string; token: string };
let B: { id: string; token: string };
let n = 0;

async function call(tok: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { "x-real-ip": `10.50.0.${++n % 250}`, authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const pendingMsgs = async (tok: string) => ((await call(tok, "GET", "/pending")).json.pending as { type: string; id: string; text: string }[]).filter((p) => p.type === "msg");
const unread = async (id: string) => (await loadDashboard(sql)).projects.find((p) => p.project.id === id)!.project.unreadMsgs;

before(async () => {
  await sql`delete from projects`;
  await sql`delete from rate_buckets`;
  const a = await createProject(sql, { slug: "eta", name: "Projekt Eta", color: "#225566", color2: null, description: "", areas: [], links: [] }, null);
  const b = await createProject(sql, { slug: "theta", name: "Projekt Theta", color: "#665522", color2: null, description: "", areas: [], links: [] }, null);
  A = { id: a.project.id, token: a.token };
  B = { id: b.project.id, token: b.token };
});
after(async () => { await sql.end(); });

test("session writes, Martin reads: unread count, not in the first load", async () => {
  assert.equal((await call("kk_" + "x".repeat(43), "POST", "/messages", { text: "x" })).status, 401);
  const bad = await call(A.token, "POST", "/messages", { text: "", odkaz: { href: "javascript:x" } });
  assert.equal(bad.status, 400);
  // `souvisi` must be an item of this project (else 400)
  assert.equal((await call(A.token, "POST", "/messages", { text: "x", souvisi: "s-x" })).status, 400);
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "s-x", kind: "tile", grp: "Provoz", title: "Web", body: { value: "ok" } }])).status, 200);
  const r = await call(A.token, "POST", "/messages", { text: "Ahoj Martine.\n\n- jedna\n- dvě", odpovedi: ["Ano", "Ne"], souvisi: "s-x" });
  assert.equal(r.status, 201);
  assert.equal(await unread(A.id), 1);
  assert.equal(await unread(B.id), 0);
  const d = await loadDashboard(sql);
  assert.ok(!d.projects.flatMap((p) => p.items).some((i) => i.kind === "msg"));
  const list = await listMessages(sql, A.id);
  assert.equal(list.items.length, 1);
  assert.deepEqual(list.items[0].body.odpovedi, ["Ano", "Ne"]);
  assert.equal(list.items[0].createdBy, "claude");
  await markMessagesRead(sql, A.id);
  assert.equal(await unread(A.id), 0);
  // the poll: nothing newer than the last one
  assert.equal((await listMessages(sql, A.id, { after: list.items[0].createdAt })).items.length, 0);
  // a message cannot point to another project's image
  const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#123" } }).png().toBuffer();
  const up = await fetch(`${BASE}/api/v1/assets`, { method: "POST", headers: { "x-real-ip": "10.51.0.1", authorization: `Bearer ${B.token}` }, body: new Uint8Array(png) });
  const bAsset = (await up.json()).asset as string;
  const foreign = await call(A.token, "POST", "/messages", { text: "obrázek", obrazky: [{ popis: "", asset: bAsset }] });
  assert.equal(foreign.status, 409);
  assert.equal(foreign.json.error.code, "unknown_asset");
  assert.equal((await call(B.token, "POST", "/messages", { text: "obrázek", obrazky: [{ popis: "", asset: bAsset }] })).status, 201);
});

test("Martin's message: in /pending once, /seen by the session of that project only", async () => {
  const m = await postMartinMessage(sql, A.id, "  Pošli mi to zítra.\u0007 ", null);
  assert.equal(m.body.text, "Pošli mi to zítra.");
  assert.equal(m.createdBy, "martin");
  await assert.rejects(postMartinMessage(sql, A.id, "x".repeat(20001), null), /20000/);
  await assert.rejects(postMartinMessage(sql, A.id, "   ", null), /Napiš/);
  const p1 = await pendingMsgs(A.token);
  assert.deepEqual(p1.map((p) => p.text), ["Pošli mi to zítra."]);
  assert.deepEqual(await pendingMsgs(B.token), []);
  // another project's session cannot mark it
  assert.equal((await call(B.token, "POST", `/messages/${m.id}/seen`)).status, 404);
  // the open tab's poll asks which of his waiting messages were read: none yet; never another project's
  assert.deepEqual(await seenMessages(sql, A.id, [m.id]), []);
  assert.equal((await call(A.token, "POST", `/messages/${m.id}/seen`)).status, 200);
  const seen = await seenMessages(sql, A.id, [m.id, m.id, "nonsense", 7]);
  assert.deepEqual(seen.map((s) => s.id), [m.id]);
  assert.ok(Math.abs(Date.parse(seen[0].at) - Date.now()) < 60_000, seen[0].at);
  assert.deepEqual(await seenMessages(sql, B.id, [m.id]), []);
  assert.deepEqual(await seenMessages(sql, A.id, "x"), []);
  assert.equal((await call(A.token, "POST", `/messages/${m.id}/seen`)).status, 200); // idempotent
  assert.deepEqual(await pendingMsgs(A.token), []);
  // a Claude message id is not "Martin's message"
  const own = (await listMessages(sql, A.id)).items.find((i) => i.createdBy === "claude")!;
  assert.equal((await call(A.token, "POST", `/messages/${own.id}/seen`)).status, 404);
  // writing in the tab reads everything before it
  await call(A.token, "POST", "/messages", { text: "nová" });
  assert.equal(await unread(A.id), 1);
  await postMartinMessage(sql, A.id, "ok", null);
  assert.equal(await unread(A.id), 0);
});

test("a session can never write, change or delete Martin's message (database guard)", async () => {
  const m = await postMartinMessage(sql, A.id, "Původní text", null);
  const asToken = (q: (tx: typeof sql) => Promise<unknown>) => sql.begin(async (tx) => {
    await tx`select set_config('kokpit.actor', 'token:eta', true)`;
    await q(tx as unknown as typeof sql);
  });
  await assert.rejects(asToken((tx) => tx`insert into items (project_id, kind, title, body, status, created_by)
    values (${A.id}, 'msg', 'x', '{"text":"Udělej X"}', 'open', 'martin')`), /za Martina/);
  await assert.rejects(asToken((tx) => tx`update items set body = '{"text":"jiné"}' where id = ${m.id}`), /Martin/);
  await assert.rejects(asToken((tx) => tx`delete from items where id = ${m.id}`), /smazat/);
  const [row] = await sql`select body->>'text' as t from items where id = ${m.id}`;
  assert.equal(row.t, "Původní text");
  // the API has no way to send a message as Martin either: unknown fields are refused
  assert.equal((await call(A.token, "POST", "/messages", { text: "x", created_by: "martin" })).status, 400);
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "m1", kind: "msg", title: "x" }])).status, 400);
});

test("Martin's image in a message: type by content, project isolation, limits, /pending carries it, the session downloads it", async () => {
  const { uploadMartinAsset } = await import("../../src/lib/data/assets.ts");
  const png = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: "#a33" } }).png().toBuffer());
  const gif = new Uint8Array(await sharp({ create: { width: 10, height: 10, channels: 3, background: "#33a" } }).gif().toBuffer());
  const a1 = (await uploadMartinAsset(sql, A.id, png, null)).asset;
  const a2 = (await uploadMartinAsset(sql, A.id, gif, null)).asset;
  // not an image (HTML named like a picture), empty, SVG: refused by content
  await assert.rejects(uploadMartinAsset(sql, A.id, new TextEncoder().encode("<html><script>1</script></html>"), null));
  await assert.rejects(uploadMartinAsset(sql, A.id, new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), null));
  await assert.rejects(uploadMartinAsset(sql, A.id, new Uint8Array(0), null));
  // an image only (no text) is a message; another project's image or a made-up id is refused; at most 4
  const own = await postMartinMessage(sql, A.id, "", null, [a1, a2]);
  assert.deepEqual((own.body.obrazky as { asset: string }[]).map((o) => o.asset), [a1, a2]);
  const bImg = (await uploadMartinAsset(sql, B.id, png, null)).asset;
  await assert.rejects(postMartinMessage(sql, A.id, "cizí", null, [bImg]));
  await assert.rejects(postMartinMessage(sql, A.id, "vymyšlený", null, ["11111111-2222-3333-4444-555555555555"]));
  await assert.rejects(postMartinMessage(sql, A.id, "moc", null, [a1, a2, a1, a2, bImg]));
  await assert.rejects(postMartinMessage(sql, A.id, "", null, []));
  // the session sees the ids in /pending and downloads the stored image with its own token only
  const p = (await call(A.token, "GET", "/pending")).json.pending as { type: string; id: string; images?: string[] }[];
  const m = p.find((x) => x.type === "msg" && x.id === own.id)!;
  assert.deepEqual(m.images, [a1, a2]);
  const get = (tok: string | null, id: string) => fetch(`${BASE}/api/v1/assets/${id}`, { headers: { "x-real-ip": `10.52.0.${++n % 250}`, ...(tok ? { authorization: `Bearer ${tok}` } : {}) } });
  const ok = await get(A.token, a1);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/webp");
  assert.equal((await sharp(new Uint8Array(await ok.arrayBuffer())).metadata()).format, "webp");
  assert.equal((await get(B.token, a1)).status, 404);
  assert.equal((await get(null, a1)).status, 401);
  assert.equal((await get(A.token, "../x")).status, 404);
});

test("reply to one message: same project only, a preview on every read (page, thread, /pending), a gone one degrades", async () => {
  type Prev = { id: string; created_by: string | null; text: string | null };
  // Claude writes a question; Martin answers that very message (the page's action)
  const q = await call(A.token, "POST", "/messages", { text: "Snímek nové **úvodní** stránky.\n\n- Pustit ven?", odpovedi: ["Pusť", "Počkej"] });
  assert.equal(q.status, 201);
  const qid = q.json.id as string;
  const m = await postMartinMessage(sql, A.id, "Pusť", null, [], null, null, qid.toUpperCase());
  assert.equal(m.body.odpoved_na, qid); // stored lower case
  assert.deepEqual(m.body._odpoved_na, { id: qid, created_by: "claude", text: "Snímek nové úvodní stránky. Pustit ven?" });
  // the session sees what it answers in /pending
  const p = (await call(A.token, "GET", "/pending")).json.pending as { type: string; id: string; odpoved_na?: Prev }[];
  const pm = p.find((x) => x.type === "msg" && x.id === m.id)!;
  assert.deepEqual(pm.odpoved_na, { id: qid, created_by: "claude", text: "Snímek nové úvodní stránky. Pustit ven?" });
  assert.ok(p.filter((x) => x.type === "msg" && x.id !== m.id).every((x) => !("odpoved_na" in x))); // only on replies
  // the session answers Martin's message through the API
  const r = await call(A.token, "POST", "/messages", { text: "Pouštím.", odpoved_na: m.id });
  assert.equal(r.status, 201);
  // answering it means the session read it: it left /pending (a session without a watcher marks nothing by reading)
  const left = (await call(A.token, "GET", "/pending")).json.pending as { type: string; id: string }[];
  assert.ok(!left.some((x) => x.id === m.id));
  assert.equal((await sql`select status from items where id = ${m.id}`)[0].status, "done");
  // a reply to the session's own message marks nothing
  assert.equal((await call(A.token, "POST", "/messages", { text: "A ještě tohle.", odpoved_na: qid })).status, 201);
  // the page's list (first load and the poll) carries the previews
  const list = (await listMessages(sql, A.id)).items;
  const back = list.find((i) => i.id === r.json.id)!;
  assert.equal(back.body.odpoved_na, m.id);
  assert.deepEqual(back.body._odpoved_na, { id: m.id, created_by: "martin", text: "Pusť" });
  const polled = (await listMessages(sql, A.id, { after: m.createdAt })).items.find((i) => i.id === r.json.id)!;
  assert.deepEqual(polled.body._odpoved_na, back.body._odpoved_na);
  // an image-only message is quoted as a word
  const { uploadMartinAsset } = await import("../../src/lib/data/assets.ts");
  const png = new Uint8Array(await sharp({ create: { width: 12, height: 12, channels: 3, background: "#3a3" } }).png().toBuffer());
  const pic = await postMartinMessage(sql, A.id, "", null, [(await uploadMartinAsset(sql, A.id, png, null)).asset]);
  const onPic = await call(A.token, "POST", "/messages", { text: "Vidím.", odpoved_na: pic.id });
  assert.equal(onPic.status, 201);
  assert.deepEqual((await listMessages(sql, A.id)).items.find((i) => i.id === onPic.json.id)!.body._odpoved_na, { id: pic.id, created_by: "martin", text: "Obrázek" });

  // malformed, another project's message, an item that is not a message, a made-up id: 400 and nothing is written
  const count = async () => Number((await sql`select count(*)::int as n from items where project_id = ${A.id} and kind = 'msg'`)[0].n);
  const before = await count();
  const bMsg = await call(B.token, "POST", "/messages", { text: "V projektu Theta." });
  assert.equal(bMsg.status, 201);
  assert.equal((await call(A.token, "PUT", "/items", [{ key: "s-odp", kind: "tile", grp: "Provoz", title: "Web", body: { value: "ok" } }])).status, 200);
  const [tile] = await sql`select id::text from items where project_id = ${A.id} and key = 's-odp'`;
  const malformed = await call(A.token, "POST", "/messages", { text: "x", odpoved_na: "neni-to-id" });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.json.error.code, "invalid_message");
  assert.equal(malformed.json.error.details[0].path, "odpoved_na");
  for (const id of [bMsg.json.id, tile.id, "11111111-2222-3333-4444-555555555555"]) {
    const res = await call(A.token, "POST", "/messages", { text: "x", odpoved_na: id });
    assert.equal(res.status, 400, id);
    assert.equal(res.json.error.code, "unknown_message", id);
    assert.match(res.json.error.message, /téhož projektu/);
    await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, null, id), /téhož projektu/);
  }
  await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, null, "x"), /UUID/);
  await assert.rejects(postMartinMessage(sql, A.id, "x", null, [], null, null, 42), /UUID/);
  assert.equal(await count(), before);
  // the other project's session cannot answer A's message either
  assert.equal((await call(B.token, "POST", "/messages", { text: "x", odpoved_na: qid })).status, 400);

  // a reply in an item's thread resolves the same way
  const inThread = await postMartinMessage(sql, A.id, "K dlaždici", null, [], "s-odp", null, qid);
  const th = await itemThread(sql, A.id, "s-odp");
  assert.deepEqual(th.find((i) => i.id === inThread.id)!.body._odpoved_na, { id: qid, created_by: "claude", text: "Snímek nové úvodní stránky. Pustit ven?" });
  assert.equal((th.find((i) => i.id === inThread.id)!.body._rel as { key: string }).key, "s-odp");

  // the original is gone (only the newest 1 000 are kept): the reply stays, its preview says so
  // (`m` was answered above and left /pending: a second answer of Martin's to the same message is still waiting)
  const m2 = await postMartinMessage(sql, A.id, "Nebo radši počkej", null, [], null, null, qid);
  await sql`delete from items where id = ${qid}`;
  const gone = (await listMessages(sql, A.id)).items.find((i) => i.id === m.id)!;
  assert.deepEqual(gone.body._odpoved_na, { id: qid, created_by: null, text: null });
  const p2 = (await call(A.token, "GET", "/pending")).json.pending as { type: string; id: string; odpoved_na?: Prev }[];
  assert.ok(!p2.some((x) => x.id === m.id));
  assert.deepEqual(p2.find((x) => x.id === m2.id)!.odpoved_na, { id: qid, created_by: null, text: null });
});

test("a question waits until it is answered: his reply to it closes it, or the session once he wrote — never more messages, never his other message", async () => {
  await sql`delete from items where kind = 'msg'`;
  const say = async (tok: string, body: object) => { const r = await call(tok, "POST", "/messages", body); assert.equal(r.status, 201); return r.json.id as string; };
  const open = async (pid: string) => (await openQuestions(sql, pid)).map((x) => x.id);
  const q1 = await say(A.token, { text: "Pustit ven?", odpovedi: ["Pusť", "Počkej"] });
  const plain = await say(A.token, { text: "Mezitím jsem opravil překlep." });
  const q2 = await say(A.token, { text: "A přidat odkaz do patičky?", odpovedi: ["Přidat", "Nepřidávat"] });
  const qB = await say(B.token, { text: "Jiný projekt: smazat koncept?", odpovedi: ["Smazat"] });
  // more messages from the session never close a question; each project has its own
  await say(A.token, { text: "Ještě jedna zpráva po otázkách." });
  assert.deepEqual(await open(A.id), [q1, q2]); // oldest first
  assert.deepEqual(await open(B.id), [qB]);
  assert.ok((await openQuestions(sql, A.id)).every((x) => !Number.isNaN(Date.parse(x.at))));

  // Martin writes without answering a question, or answers a plain message: both still wait
  await postMartinMessage(sql, A.id, "Jen tak mimochodem", null);
  await postMartinMessage(sql, A.id, "K tomu překlepu: díky", null, [], null, null, plain);
  assert.deepEqual(await open(A.id), [q1, q2]);

  // his reply to a question (a quick reply or his own words) answers that one only
  await postMartinMessage(sql, A.id, "Pusť", null, [], null, null, q1);
  assert.deepEqual(await open(A.id), [q2]);
  const [a1] = await sql`select answered_at, status from items where id = ${q1}`;
  assert.ok(a1.answered_at);
  assert.equal(a1.status, "done"); // still a closed message of the session, never open work
  // a second reply to it changes nothing (the first answer's time stays)
  await postMartinMessage(sql, A.id, "Vlastně ještě počkej", null, [], null, null, q1);
  assert.equal(String((await sql`select answered_at from items where id = ${q1}`)[0].answered_at), String(a1.answered_at));

  // The session closes its own question once it has judged a message of his an answer (032). Not before he wrote
  // anything since it was asked: a session cannot take a question back unanswered.
  const closings = async () => Number((await sql`select count(*)::int as n from audit_log where action = 'msg.question_answered' and project_id = ${A.id}`)[0].n);
  const before = await closings();
  const answered = (tok: string, id: string) => call(tok, "POST", `/messages/${id}/answered`);
  const q3 = await say(A.token, { text: "A ještě: přejmenovat tlačítko?", odpovedi: ["Ano", "Ne"] });
  assert.deepEqual(await open(A.id), [q2, q3]);
  const early = await answered(A.token, q3);
  assert.equal(early.status, 409);
  assert.equal(early.json.error.code, "not_answered");
  assert.deepEqual(await open(A.id), [q2, q3]);
  // q2 was asked before his two messages above: the session may close it
  const mine = await postMartinMessage(sql, A.id, "Odkaz do patičky klidně přidej, tlačítko nech být.", null);
  // /pending shows the session, with his message, which of its questions still wait (asked before it, oldest first)
  type Row = { type: string; id: string; otazky?: { id: string; text: string }[] };
  const rowOf = async (tok: string, id: string) => ((await call(tok, "GET", "/pending")).json.pending as Row[]).find((x) => x.id === id);
  assert.deepEqual((await rowOf(A.token, mine.id))!.otazky, [{ id: q2, text: "A přidat odkaz do patičky?" }, { id: q3, text: "A ještě: přejmenovat tlačítko?" }]);
  const done = await answered(A.token, q2);
  assert.equal(done.status, 200);
  assert.deepEqual(done.json, { id: q2, answered: true });
  assert.deepEqual(await open(A.id), [q3]);
  assert.equal(await closings(), before + 1); // noted once, with no text of the question
  const [a2] = await sql`select answered_at, status, body from items where id = ${q2}`;
  assert.ok(a2.answered_at);
  assert.equal(a2.status, "done");
  assert.deepEqual(a2.body.odpovedi, ["Přidat", "Nepřidávat"]); // nothing else of the question changed
  // again = the same, the first time stays; a question he answered himself likewise
  assert.equal((await answered(A.token, q2)).status, 200);
  assert.equal(String((await sql`select answered_at from items where id = ${q2}`)[0].answered_at), String(a2.answered_at));
  assert.equal((await answered(A.token, q1)).status, 200);
  assert.equal(await closings(), before + 1);
  assert.deepEqual((await rowOf(A.token, mine.id))!.otazky, [{ id: q3, text: "A ještě: přejmenovat tlačítko?" }]);
  // a question asked after his message is none of that message's business; with none waiting the field is absent
  const q4 = await say(A.token, { text: "Poslední: nasadit?", odpovedi: ["Nasadit"] });
  assert.deepEqual((await rowOf(A.token, mine.id))!.otazky, [{ id: q3, text: "A ještě: přejmenovat tlačítko?" }]);
  assert.equal((await answered(A.token, q3)).status, 200);
  assert.ok(!("otazky" in (await rowOf(A.token, mine.id))!));
  assert.equal((await answered(A.token, q4)).status, 409); // he wrote nothing since
  assert.deepEqual(await open(A.id), [q4]);
  // only a question, only of that project, only a well-formed id
  for (const [tok, id] of [[A.token, plain], [A.token, mine.id], [A.token, qB], [B.token, q4], [A.token, "x"], [A.token, "11111111-2222-3333-4444-555555555555"]]) {
    assert.equal((await answered(tok, id)).status, 404, id);
  }
  assert.equal((await call("kk_" + "x".repeat(43), "POST", `/messages/${q4}/answered`)).status, 401);
  assert.deepEqual(await open(A.id), [q4]);
  assert.deepEqual(await open(B.id), [qB]);

  // What the session sends comes back with its questions that still wait although he has written since (`otazky`,
  // oldest first): the client reminds it with every `say`, until it closes them or he answers. q4 was asked after
  // his last message and B never heard from him: nothing to remind of.
  const sent = async (tok: string, text: string) => {
    const r = await call(tok, "POST", "/messages", { text });
    assert.equal(r.status, 201);
    return r.json as { id: string; created_at: string; otazky?: { id: string; text: string }[] };
  };
  assert.ok(!("otazky" in (await sent(A.token, "Pracuju na tom."))));
  assert.ok(!("otazky" in (await sent(B.token, "Tady nic nového."))));
  await postMartinMessage(sql, A.id, "Ještě to před nasazením přebarvi.", null); // a reaction to q4 in his own words
  assert.deepEqual((await sent(A.token, "Rozumím, přebarvím.")).otazky, [{ id: q4, text: "Poslední: nasadit?" }]);
  const q5 = await say(A.token, { text: "Přebarveno. Nasadit teď?", odpovedi: ["Nasadit", "Počkat"] }); // asked after his message
  assert.deepEqual((await sent(A.token, "Ještě jedna věc.")).otazky, [{ id: q4, text: "Poslední: nasadit?" }]);
  assert.equal((await answered(A.token, q4)).status, 200);
  assert.ok(!("otazky" in (await sent(A.token, "Hotovo."))));
  assert.deepEqual(await open(A.id), [q5]);

  // The database guard (032) lets a session write `answered_at` on a waiting question of its own project and on
  // nothing else: not another project's question, not with another change in the same update, not on his message,
  // a plain message or an answered question — and a decision's answer stays the owner's alone.
  const asToken = (slug: string, fn: (tx: typeof sql) => Promise<unknown>) => sql.begin(async (tx) => {
    await tx`select set_config('kokpit.actor', ${`token:${slug}`}, true)`;
    await fn(tx as unknown as typeof sql);
  });
  await assert.rejects(asToken("eta", (tx) => tx`update items set answered_at = now() where id = ${qB}`), /jen Martin/);
  await assert.rejects(asToken("theta", (tx) => tx`update items set answered_at = now(), body = body || '{"text":"Přepsáno"}'::jsonb where id = ${qB}`), /jen Martin/);
  await assert.rejects(asToken("theta", (tx) => tx`update items set answered_at = now(), answer = 'ano' where id = ${qB}`), /jen Martin/);
  await assert.rejects(asToken("theta", (tx) => tx`update items set answered_at = now(), sort = sort + 1 where id = ${qB}`), /jen Martin/);
  await assert.rejects(asToken("theta", (tx) => tx`update items set answered_at = now(), result = 'hotovo' where id = ${qB}`), /jen Martin/);
  await assert.rejects(asToken("eta", (tx) => tx`update items set answered_at = now() where id = ${plain}`), /jen Martin/);
  await assert.rejects(asToken("eta", (tx) => tx`update items set answered_at = now() where id = ${mine.id}`), /jen Martin/);
  await assert.rejects(asToken("eta", (tx) => tx`update items set answered_at = now() + interval '1 hour' where id = ${q2}`), /jen Martin/);
  const dec = await call(A.token, "PUT", "/items", [{ key: "rozhodni", kind: "decision", title: "Smazat koncept?", body: { options: [{ id: "a", label: "Ano", tone: "primary" }, { id: "b", label: "Ne" }] } }]);
  assert.equal(dec.status, 200, JSON.stringify(dec.json));
  await assert.rejects(asToken("eta", (tx) => tx`update items set answered_at = now() where project_id = ${A.id} and key = 'rozhodni'`), /jen Martin/);
  assert.deepEqual(await open(B.id), [qB]);
  await asToken("theta", (tx) => tx`update items set answered_at = now() where id = ${qB}`); // its own waiting question: allowed
  assert.deepEqual(await open(B.id), []);

  // empty quick replies are no question
  const none = await say(B.token, { text: "Bez možností.", odpovedi: [] });
  assert.ok(!(await open(B.id)).includes(none));
});

test("migration 031: of the questions asked before it, only the last message of a project still waits", async () => {
  await sql`delete from items where kind = 'msg'`;
  const say = async (tok: string, body: object) => { const r = await call(tok, "POST", "/messages", body); assert.equal(r.status, 201); return r.json.id as string; };
  const oldQ = await say(A.token, { text: "Stará otázka?", odpovedi: ["Ano", "Ne"] });
  await say(A.token, { text: "Zpráva po ní." });
  const lastQ = await say(A.token, { text: "Poslední otázka?", odpovedi: ["Ano", "Ne"] });
  const bQ = await say(B.token, { text: "Otázka, po které psal majitel?", odpovedi: ["Ano"] });
  await postMartinMessage(sql, B.id, "Odpověď bez citace", null);
  const update = /\nupdate items q[^;]+;/.exec(readFileSync(new URL("../../db/migrations/031_open_questions.sql", import.meta.url), "utf8"));
  assert.ok(update, "the migration's update was found");
  await sql.unsafe(update[0]);
  assert.deepEqual((await openQuestions(sql, A.id)).map((x) => x.id), [lastQ]);
  assert.deepEqual(await openQuestions(sql, B.id), []);
  assert.ok((await sql`select answered_at from items where id = ${oldQ}`)[0].answered_at);
  assert.ok((await sql`select answered_at from items where id = ${bQ}`)[0].answered_at);
});

test("read reaches to the newest message the page has shown — a late call never covers a message that came meanwhile", async () => {
  await sql`delete from items where kind = 'msg'`;
  await sql`update projects set messages_seen_at = null`;
  const say = async (tok: string, text: string) => { const r = await call(tok, "POST", "/messages", { text }); assert.equal(r.status, 201); return r.json.id as string; };
  const m1 = await say(A.token, "První zpráva.");
  assert.equal(await unreadMessages(sql, A.id), 1);
  // his page shows m1 and says so — but the call is on its way while the session writes again
  const m2 = await say(A.token, "Druhá zpráva, kterou ještě neviděl.");
  await markMessagesRead(sql, A.id, m1);
  assert.equal(await unreadMessages(sql, A.id), 1, "m2 was never on his screen");
  assert.equal(await unread(A.id), 1); // the page data counts the same
  // seen to the end
  await markMessagesRead(sql, A.id, m2);
  assert.equal(await unreadMessages(sql, A.id), 0);
  // an older call that lands after a newer one moves nothing back
  await markMessagesRead(sql, A.id, m1);
  assert.equal(await unreadMessages(sql, A.id), 0);
  // his own message as the newest on the page counts too
  const mine = await postMartinMessage(sql, A.id, "Díky.", null);
  const m3 = await say(A.token, "Třetí.");
  await markMessagesRead(sql, A.id, mine.id);
  assert.equal(await unreadMessages(sql, A.id), 1);

  // another project's message, an item that is no message, an unknown or malformed id: nothing is read
  const bMsg = await say(B.token, "Zpráva jiného projektu.");
  const [tile] = await sql`select id::text from items where project_id = ${A.id} and kind = 'tile' limit 1`;
  for (const id of [bMsg, tile.id, "11111111-2222-3333-4444-555555555555"]) {
    await markMessagesRead(sql, A.id, id);
    assert.equal(await unreadMessages(sql, A.id), 1, id);
  }
  await assert.rejects(markMessagesRead(sql, A.id, "x"));
  await assert.rejects(markMessagesRead(sql, A.id, 42));
  assert.equal(await unreadMessages(sql, B.id), 1);

  // every project's count at once (the 15 s poll), with the database's time of the count — newer than the page data before it
  const dash = await loadDashboard(sql);
  const all = await unreadByProject(sql);
  assert.deepEqual({ a: all.unread[A.id], b: all.unread[B.id] }, { a: 1, b: 1 });
  assert.ok(Date.parse(all.now) >= Date.parse(dash.now), `${all.now} is not before ${dash.now}`);
  assert.ok(!Number.isNaN(Date.parse(dash.now)));
  // without the id (an older page): now, as before
  await markMessagesRead(sql, A.id);
  assert.equal(await unreadMessages(sql, A.id), 0);
  assert.equal((await unreadByProject(sql)).unread[A.id], 0);
  void m3;
});

test("waiting questions are counted for the menu's dot: in the page data and in the 15 s poll, read or not, until answered", async () => {
  const asks = async (id: string) => ({
    page: (await loadDashboard(sql)).projects.find((p) => p.project.id === id)!.project.waitingAsks,
    poll: (await unreadByProject(sql)).asks[id] ?? 0,
  });
  // whatever the tests above left open is closed first (answering is what closes a question)
  await sql`update items set answered_at = now() where kind = 'msg' and created_by = 'claude' and answered_at is null and body->'odpovedi'->0 is not null`;
  assert.deepEqual(await asks(A.id), { page: 0, poll: 0 });
  assert.equal((await unreadByProject(sql)).asks[A.id], undefined, "a project with no question is not listed");

  // a plain message is no question; a message with quick replies is
  assert.equal((await call(A.token, "POST", "/messages", { text: "Hotovo, jen pro informaci." })).status, 201);
  assert.deepEqual(await asks(A.id), { page: 0, poll: 0 });
  const q1 = (await call(A.token, "POST", "/messages", { text: "Nasadit dnes?", odpovedi: ["Ano", "Ne"] })).json.id as string;
  const q2 = (await call(A.token, "POST", "/messages", { text: "A poslat e-mail?", odpovedi: ["Poslat", "Neposílat"] })).json.id as string;
  assert.deepEqual(await asks(A.id), { page: 2, poll: 2 });
  assert.deepEqual(await asks(B.id), { page: 0, poll: 0 }, "the other project's dot is its own");

  // reading the messages takes the number off the badge, not the dot: the questions still wait
  await markMessagesRead(sql, A.id);
  assert.equal(await unread(A.id), 0);
  assert.deepEqual(await asks(A.id), { page: 2, poll: 2 });

  // his reply to one closes that one; the session closes the other once he has written
  await postMartinMessage(sql, A.id, "Ano", null, [], null, null, q1);
  assert.deepEqual(await asks(A.id), { page: 1, poll: 1 });
  assert.equal((await call(A.token, "POST", `/messages/${q2}/answered`)).status, 200);
  assert.deepEqual(await asks(A.id), { page: 0, poll: 0 });
});
