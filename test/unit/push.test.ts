import { test } from "node:test";
import assert from "node:assert/strict";
import { BRAKE_MS, brake, eventOfChange, eventOfMessage, notification, things, type ItemChange } from "../../src/lib/push/events.ts";
import { deviceLabel, keyBytes, pushSupport } from "../../src/lib/push/client.ts";
import { endpointOk } from "../../src/lib/push/send.ts";
import { validateSubscription } from "../../src/lib/data/push.ts";

const ch = (o: Partial<ItemChange>): ItemChange => ({ id: "i1", kind: "decision", owner: null, before: null, after: { status: "open", priority: 0 }, ...o });

test("push events: a new or reopened decision", () => {
  assert.deepEqual(eventOfChange(ch({})), { kind: "decision", itemId: "i1" });
  assert.deepEqual(eventOfChange(ch({ before: { status: "answered", priority: 0 } })), { kind: "decision", itemId: "i1" });
  assert.deepEqual(eventOfChange(ch({ before: { status: "done", priority: 0 } })), { kind: "decision", itemId: "i1" });
  assert.deepEqual(eventOfChange(ch({ after: { status: "open", priority: 2 } })), { kind: "decision", itemId: "i1", urgent: true });
  // only reworded / still open / taken over: nothing
  assert.equal(eventOfChange(ch({ before: { status: "open", priority: 0 } })), null);
  assert.equal(eventOfChange(ch({ before: { status: "answered", priority: 0 }, after: { status: "working", priority: 0 } })), null);
  assert.equal(eventOfChange(ch({ after: { status: "answered", priority: 0 } })), null);
});

test("push events: an item that turned urgent and waits on Martin", () => {
  const todo = (o: Partial<ItemChange>) => ch({ kind: "todo", owner: "martin", ...o });
  assert.deepEqual(eventOfChange(todo({ after: { status: "open", priority: 2 } })), { kind: "urgent", itemId: "i1" });
  assert.deepEqual(eventOfChange(todo({ before: { status: "open", priority: 1 }, after: { status: "open", priority: 2 } })), { kind: "urgent", itemId: "i1" });
  assert.equal(eventOfChange(todo({ before: { status: "open", priority: 2 }, after: { status: "open", priority: 2 } })), null, "already urgent");
  assert.equal(eventOfChange(todo({ after: { status: "open", priority: 1 } })), null, "not urgent");
  assert.equal(eventOfChange(todo({ after: { status: "done", priority: 2 } })), null, "done");
  assert.equal(eventOfChange(ch({ kind: "todo", owner: "claude", after: { status: "open", priority: 2 } })), null, "Claude's own task");
  assert.deepEqual(eventOfChange(ch({ kind: "event", after: { status: "open", priority: 2 } })), { kind: "urgent", itemId: "i1" });
  for (const kind of ["tile", "plan", "log", "idea"] as const)
    assert.equal(eventOfChange(ch({ kind, after: { status: "open", priority: 2 } })), null, kind);
  assert.equal(eventOfChange(ch({ kind: "todo", owner: "martin", after: { status: "open", priority: 0 } })), null, "a plain new task");
});

test("push events: only a message with answers asks", () => {
  assert.deepEqual(eventOfMessage("m1", { odpovedi: ["Ano", "Ne"] }), { kind: "ask", itemId: "m1" });
  // a plain message is an event of its own kind: sent only when the owner wants messages (migration 029)
  assert.deepEqual(eventOfMessage("m1", {}), { kind: "msg", itemId: "m1" });
  assert.deepEqual(eventOfMessage("m1", { odpovedi: [] }), { kind: "msg", itemId: "m1" });
});

test("push wording: project and kind only, the address opens the thing", () => {
  // a project that sent a heartbeat before clients reported their agent: Claude (src/lib/agent.ts)
  const p = { name: "Výletník", slug: "vyletnik", heartbeatAt: "2026-12-09T10:00:00Z" };
  assert.deepEqual(notification(p, [{ kind: "decision", itemId: "abc" }]), { title: "Výletník: nové rozhodnutí", url: "/p/vyletnik?d=abc" });
  assert.deepEqual(notification(p, [{ kind: "decision", itemId: "abc", urgent: true }]), { title: "Výletník: nové rozhodnutí, spěchá", url: "/p/vyletnik?d=abc" });
  assert.deepEqual(notification(p, [{ kind: "ask", itemId: "m" }]), { title: "Výletník: Claude se ptá", url: "/p/vyletnik/zpravy" });
  assert.equal(notification({ ...p, agent: "Codex" }, [{ kind: "ask", itemId: "m" }]).title, "Výletník: Codex se ptá");
  assert.deepEqual(notification(p, [{ kind: "msg", itemId: "m" }]), { title: "Výletník: zpráva od Clauda", url: "/p/vyletnik/zpravy" });
  assert.equal(notification({ ...p, agent: "Codex" }, [{ kind: "msg", itemId: "m" }]).title, "Výletník: zpráva od Codexu");
  // held ones of unknown kinds went before it: the count, and the tap opens the project
  assert.deepEqual(notification(p, [{ kind: "msg", itemId: "m" }], 3), { title: "Výletník: 3 nové věci", url: "/p/vyletnik" });
  assert.equal(notification({ ...p, agent: "" }, [{ kind: "ask", itemId: "m" }]).title, "Výletník: agent se ptá");
  assert.deepEqual(notification(p, [{ kind: "urgent", itemId: "t" }]), { title: "Výletník: spěchá", url: "/p/vyletnik?d=t" });
  assert.deepEqual(notification(p, [{ kind: "ask", itemId: "m" }, { kind: "urgent", itemId: "t" }]), { title: "Výletník: 2 nové věci", url: "/p/vyletnik" });
  assert.deepEqual(notification(p, [{ kind: "ask", itemId: "m" }], 3), { title: "Výletník: 3 nové věci", url: "/p/vyletnik" });
  assert.equal(things(4), "4 nové věci");
  assert.equal(things(5), "5 nových věcí");
  assert.equal(things(12), "12 nových věcí");
});

test("push brake: one per 2 minutes, the ones in between go out with the next", () => {
  const t0 = 1_000_000;
  let b = brake(null, t0, 1);
  assert.deepEqual(b, { send: true, total: 1, next: { lastAt: t0, held: 0 } });
  b = brake(b.next, t0 + 30_000, 1);
  assert.deepEqual(b, { send: false, total: 0, next: { lastAt: t0, held: 1 } });
  b = brake(b.next, t0 + 60_000, 2);
  assert.deepEqual(b, { send: false, total: 0, next: { lastAt: t0, held: 3 } });
  b = brake(b.next, t0 + BRAKE_MS, 1);
  assert.deepEqual(b, { send: true, total: 4, next: { lastAt: t0 + BRAKE_MS, held: 0 } });
});

test("push on this device: iPhone only from the home screen, no server key = nothing", () => {
  const base = { ua: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140", touchPoints: 0, standalone: false, sw: true, push: true, notification: true, key: "BK" };
  assert.equal(pushSupport(base), "ok");
  assert.equal(pushSupport({ ...base, key: null }), "no-server");
  const iphone = { ...base, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari", push: false, notification: false };
  assert.equal(pushSupport(iphone), "ios-home");
  assert.equal(pushSupport({ ...iphone, standalone: true, push: true, notification: true }), "ok");
  assert.equal(pushSupport({ ...iphone, standalone: true }), "unsupported", "iOS older than 16.4 at home");
  assert.equal(pushSupport({ ...base, ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari", touchPoints: 5 }), "ios-home", "iPad as desktop");
  assert.equal(pushSupport({ ...base, push: false }), "unsupported");
  assert.equal(deviceLabel(iphone.ua), "iPhone");
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 15) Chrome"), "Android");
  assert.deepEqual([...keyBytes("AQID_-8")], [1, 2, 3, 255, 239]);
});

test("push subscriptions: only push services, keys checked", () => {
  assert.equal(endpointOk("https://web.push.apple.com/abc"), true);
  assert.equal(endpointOk("http://localhost:1/x"), false, "plain http only for tests");
  assert.equal(endpointOk("https://u:p@fcm.googleapis.com/x"), false);
  assert.equal(endpointOk("javascript:alert(1)"), false);
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  assert.equal(validateSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys, label: "  iPhone " }).label, "iPhone");
  assert.throws(() => validateSubscription({ endpoint: "ftp://x.example/abc", keys }));
  assert.throws(() => validateSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "<script>", auth: "a".repeat(22) } }));
  assert.throws(() => validateSubscription({ endpoint: "https://fcm.googleapis.com/x" }));
});
