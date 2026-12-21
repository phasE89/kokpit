import assert from "node:assert/strict";
import { test } from "node:test";
import { isAskTone, isSoundSlot, sniffSound, soundDue, soundOn, soundTurn } from "../../src/lib/sound.ts";

const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

test("sound: the type goes by the content", () => {
  assert.equal(sniffSound(b("RIFF\x00\x00\x00\x00WAVEfmt ")), "audio/wav");
  assert.equal(sniffSound(b("OggS\x00")), "audio/ogg");
  assert.equal(sniffSound(b("ID3\x04")), "audio/mpeg");
  assert.equal(sniffSound(b("\xff\xfb\x90\x00")), "audio/mpeg");
  for (const no of ["", "RIFF\x00\x00\x00\x00WEBP", "<svg>", "\xff\xd8\xff\xe0", "MZ"]) assert.equal(sniffSound(b(no)), null, no);
});

test("sound: only a message newer than what the page knew, once per browser", () => {
  const [a, c] = ["2026-12-20T10:00:00.000Z", "2026-12-20T10:05:00.000Z"];
  assert.equal(soundDue(null, c, null), false, "the page has just loaded");
  assert.equal(soundDue(a, a, null), false);
  assert.equal(soundDue(c, a, null), false, "the newest message was deleted");
  assert.equal(soundDue(a, c, null), true);
  assert.equal(soundDue("", a, null), true, "the very first message");
  assert.equal(soundDue(a, c, a), true);
  assert.equal(soundDue(a, c, c), false, "another tab has played it");
});

test("sound: the device's own choice; without one it sounds only with the owner's file", () => {
  assert.deepEqual([soundOn(null, null), soundOn(null, "ab"), soundOn("on", null), soundOn("off", "ab"), soundOn("x", null)], [false, true, true, false, false]);
});

test("sound: the built-in tones and the two places", () => {
  assert.deepEqual(["zvonek", "tukani", "pipnuti", "cink", "", null].map(isAskTone), [true, true, true, false, false, false]);
  assert.deepEqual(["zprava", "ceka", "x", undefined].map(isSoundSlot), [true, true, false, false]);
});

test("sound: never two at once; when both are due, the one that waits on him wins over a message", () => {
  const t = 1_000_000;
  assert.equal(soundTurn(t, t - 1, null, 1), "play", "quiet is over");
  assert.equal(soundTurn(t, t + 4000, 1, 1), "skip", "a second message sound in the pause");
  assert.equal(soundTurn(t, t + 4000, 1, 2), "preempt", "more work replaces jobs done");
  assert.equal(soundTurn(t, t + 4000, 2, 1), "skip", "a message never cuts into more work");
  assert.equal(soundTurn(t, t + 4000, 2, 2), "skip");
  assert.equal(soundTurn(t, t + 4000, null, 2), "skip", "another tab is playing: it is not stopped from here");
});
