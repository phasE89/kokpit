/** Permission prompts answered from Kokpit (lib/permits.ts): what a hook may send, how long one waits, the push text. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMIT_SEEN_SEC, PERMIT_TERMINAL, PERMIT_TERMINAL_SHOWN, PERMIT_TTL_SEC, terminalWhy, validatePermit, waitedText } from "../../src/lib/permits.ts";
import { notification } from "../../src/lib/push/events.ts";
import { KokpitError } from "../../src/lib/errors.ts";

const ok = { nonce: "A".repeat(22), tool: "Bash", kind: "command", summary: "npm test" };
const refused = (v: unknown) => assert.throws(() => validatePermit(v), (e: unknown) => e instanceof KokpitError && e.status === 400 && e.code === "invalid_permit", JSON.stringify(v)?.slice(0, 50));

test("permits: the hook's request is checked strictly", () => {
  assert.deepEqual(validatePermit(ok), { ...ok, terminal: null });
  assert.equal(validatePermit({ ...ok, summary: "a\n\tb", kind: "edit" }).summary, "a\n\tb");
  assert.equal(validatePermit({ ...ok, tool: "mcp__srv__do_it", kind: "other" }).tool, "mcp__srv__do_it");
  for (const v of [null, [], "x", { ...ok, extra: 1 }, { ...ok, answer: "allow" }, { ...ok, nonce: "A".repeat(21) }, { ...ok, nonce: "A".repeat(65) },
    { ...ok, nonce: "A".repeat(21) + "=" }, { ...ok, tool: "" }, { ...ok, tool: "-x" }, { ...ok, tool: "a b" }, { ...ok, tool: "x".repeat(81) },
    { ...ok, kind: "shell" }, { ...ok, summary: "" }, { ...ok, summary: " \n " }, { ...ok, summary: "x".repeat(8001) }, { ...ok, summary: 5 }])
    refused(v);
  for (const c of [0, 7, 0x1b, 0x0d, 0x7f, 0x85, 0xad, 0x200b, 0x200e, 0x202e, 0x2066, 0x2028, 0xfeff, 0x3164]) refused({ ...ok, summary: `a${String.fromCharCode(c)}b` });
});

test("permits: a prompt kept for the terminal — a known reason, and nothing to show unless the reason comes with the command", () => {
  // the same list as the client's PERMIT_TERMINAL (client/kokpit.py) and the table's check (migration 033)
  assert.deepEqual(PERMIT_TERMINAL, ["secret", "hidden", "long", "sensitive", "local", "rm", "other"]);
  assert.deepEqual(PERMIT_TERMINAL_SHOWN, ["local", "rm"]);
  assert.deepEqual(validatePermit({ ...ok, summary: "git push origin main", terminal: "local" }), { ...ok, summary: "git push origin main", terminal: "local" });
  assert.equal(validatePermit({ ...ok, summary: "OUT=/tmp/x; rm -f $OUT/*", terminal: "rm" }).terminal, "rm");
  assert.equal(validatePermit({ ...ok, terminal: null }).terminal, null);
  for (const r of PERMIT_TERMINAL) {
    assert.ok(terminalWhy(r).length > 10, r);
    if (PERMIT_TERMINAL_SHOWN.includes(r)) continue;
    assert.equal(validatePermit({ ...ok, summary: "-", terminal: r }).terminal, r);
    refused({ ...ok, summary: "npm test", terminal: r }); // a command with a reason that shows none
  }
  for (const v of [{ ...ok, terminal: "nope" }, { ...ok, terminal: "" }, { ...ok, terminal: 1 }, { ...ok, terminal: true }, { ...ok, terminal: ["rm"] },
    { ...ok, summary: "", terminal: "rm" }, { ...ok, summary: "a\u200bb", terminal: "rm" }])
    refused(v);
});

test("permits: no countdown — how long it has waited, by the server's clock", () => {
  const at = "2026-12-08T10:00:00.000Z";
  const after = (s: number) => waitedText(at, Date.parse(at) + s * 1000);
  assert.equal(after(0), "čeká < 1 min");
  assert.equal(after(59), "čeká < 1 min");
  assert.equal(after(-30), "čeká < 1 min"); // a device clock ahead of the server
  assert.equal(after(60), "čeká 1 min");
  assert.equal(after(12 * 60 + 30), "čeká 12 min");
  assert.equal(after(3600), "čeká 1 h 0 min");
  assert.equal(after(3600 + 5 * 60), "čeká 1 h 5 min");
  assert.equal(waitedText("nonsense", 0), "čeká < 1 min");
  // liveness, not a deadline: a request lives while its hook asks; the backstop is far beyond the hook's day
  assert.equal(PERMIT_SEEN_SEC, 45);
  assert.ok(PERMIT_TTL_SEC >= 2 * 86400);
});

test("permits: the push names the project only, never the command", () => {
  assert.deepEqual(notification({ name: "Výletník", slug: "vyletnik", heartbeatAt: "2026-12-09T10:00:00Z" }, [{ kind: "permit", itemId: "x" }]), { title: "Výletník: Claude čeká na povolení", url: "/p/vyletnik" });
  assert.equal(notification({ name: "Výletník", slug: "vyletnik", heartbeatAt: null, agent: "Codex" }, [{ kind: "permit", itemId: "x" }]).title, "Výletník: Codex čeká na povolení");
  // a prompt only the terminal may allow: it says where the session waits
  assert.deepEqual(notification({ name: "Výletník", slug: "vyletnik", heartbeatAt: "2026-12-09T10:00:00Z" }, [{ kind: "permit", itemId: "x", terminal: true }]), { title: "Výletník: Claude čeká v terminálu", url: "/p/vyletnik" });
});
