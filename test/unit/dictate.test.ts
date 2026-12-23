/** Dictating a message (src/lib/dictate.ts): where the button is offered, how spoken text joins the field, errors in words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { canDictate, dictateError, joinDictated, spokenOf } from "../../src/lib/dictate.ts";

test("dictation: offered where the browser really dictates — not without the interface, not in Opera", () => {
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  assert.ok(canDictate(true, chrome));
  assert.ok(canDictate(true, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"));
  assert.ok(!canDictate(false, chrome));
  assert.ok(!canDictate(true, `${chrome} OPR/124.0.0.0`));
});

test("dictation: spoken text follows what was in the field", () => {
  assert.equal(joinDictated("", " ahoj  světe ", 100), "ahoj světe");
  assert.equal(joinDictated("Začátek.", "a dál", 100), "Začátek. a dál");
  assert.equal(joinDictated("Řádek\n", "druhý", 100), "Řádek\ndruhý");
  assert.equal(joinDictated("Zůstane", "   ", 100), "Zůstane");
  assert.equal(joinDictated("12345", "67890", 8), "12345 67");
});

test("dictation: errors in words; stopping it himself says nothing", () => {
  assert.equal(dictateError("aborted"), null);
  assert.equal(dictateError("no-speech"), null);
  assert.match(dictateError("not-allowed")!, /mikrofon/);
  assert.match(dictateError("network")!, /služb/);
  assert.ok(dictateError("cokoli"));
});

test("dictation: all said in one listening is rebuilt from the whole list — the iPhone's repeated and cumulative entries add nothing", () => {
  // Chrome: separate finished sentences, then the running one
  assert.equal(spokenOf(["Dobrý den.", " Jak se máš", " dnes"]), "Dobrý den. Jak se máš dnes");
  // the iPhone: every entry repeats all before it
  assert.equal(spokenOf(["Dobrý", "Dobrý den", "Dobrý den jak se máš"]), "Dobrý den jak se máš");
  // the same finished entry sent again and again
  assert.equal(spokenOf(["Dobrý den", "Dobrý den", "dobrý den"]), "dobrý den");
  assert.equal(spokenOf([]), "");
  assert.equal(spokenOf(["  ", ""]), "");
  // the same event twice gives the same text (nothing accumulates between events)
  const list = ["Jedna", "Jedna dva"];
  assert.equal(joinDictated("Ahoj.", spokenOf(list), 100), joinDictated("Ahoj.", spokenOf(list), 100));
});
