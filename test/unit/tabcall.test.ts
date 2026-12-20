/** The browser tab calls for the owner (src/lib/tabcall.ts): when it starts, what it says, when it stops. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tabCall, tabCallText, tabTitle, TAB_BLINK_MS } from "../../src/lib/tabcall.ts";

const c = (msgs: number, permits = 0) => ({ msgs, permits });

const MSG = { msg: true, permit: false };
const PERMIT = { msg: false, permit: true };
const BOTH = { msg: true, permit: true };

test("tab call: only what came new starts it; each kind goes on until its count is back at zero", () => {
  assert.deepEqual(tabCall(c(0), c(1), null), MSG);
  assert.deepEqual(tabCall(c(2), c(3), null), MSG);
  assert.deepEqual(tabCall(c(0), c(0, 1), null), PERMIT);
  assert.deepEqual(tabCall(c(1), c(1, 1), MSG), BOTH);
  assert.deepEqual(tabCall(c(0, 1), c(1, 1), PERMIT), BOTH);
  assert.deepEqual(tabCall(c(0), c(1, 1), null), BOTH);
  // nothing new: it goes on with what it called for, and starts nothing
  assert.deepEqual(tabCall(c(2), c(2), MSG), MSG);
  assert.equal(tabCall(c(2), c(2), null), null);
  // one project read on the phone, another still waits: it goes on
  assert.deepEqual(tabCall(c(3), c(1), MSG), MSG);
  // all read elsewhere: silence
  assert.equal(tabCall(c(3), c(0), MSG), null);
  assert.equal(tabCall(c(0, 1), c(0, 0), PERMIT), null);
  // the prompt was answered in the terminal: old unread messages that never called do not start now …
  assert.equal(tabCall(c(2, 1), c(2, 0), PERMIT), null);
  // … but a message that did call goes on
  assert.deepEqual(tabCall(c(2, 1), c(2, 0), BOTH), MSG);
  // the message was read on the phone, the prompt still waits
  assert.deepEqual(tabCall(c(1, 1), c(0, 1), BOTH), PERMIT);
  // fewer than before is never news
  assert.equal(tabCall(c(3), c(2), null), null);
  assert.equal(tabCall(c(1, 2), c(1, 1), null), null);
});

test("tab call: the texts are short enough for a narrow tab, and the calm title is the old one", () => {
  assert.equal(tabCallText(MSG), "● Nová zpráva");
  assert.equal(tabCallText(PERMIT), "● Čeká na povolení");
  assert.equal(tabCallText(BOTH), "● Čeká na povolení", "a session stands still on a prompt: it outranks a message");
  for (const k of [MSG, PERMIT]) assert.ok(tabCallText(k).length <= 18);
  assert.equal(tabTitle(0, false, "Rozpis prací.ods"), "Kokpit");
  assert.equal(tabTitle(3, false, "Rozpis prací.ods"), "(3) Kokpit");
  assert.equal(tabTitle(0, true, "Rozpis prací.ods"), "Rozpis prací.ods");
  assert.equal(tabTitle(3, true, "Rozpis prací.ods"), "*Rozpis prací.ods");
  assert.ok(TAB_BLINK_MS >= 1000, "a hidden tab's timers do not run faster than once a second");
});
