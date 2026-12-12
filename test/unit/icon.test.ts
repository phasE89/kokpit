/**
 * A project's emoji icon (migration 027): exactly one emoji — validated the same way by the API, the owner's action and
 * when a row is read — and the choice of the mark (setup hourglass, Kokpit's wrench, logo, icon, letter).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ICON_MAX_UNITS, isIcon, markOf, parseIcon } from "../../src/lib/icon.ts";

const cp = (...c: number[]) => String.fromCodePoint(...c);

test("icon: one emoji passes — a pictograph, with skin tone or variation selector, ZWJ sequences, flags, keycaps", () => {
  const ok = [
    "🏺", "⚽", "📈", "🧾", "🥐", "☕",
    cp(0x1f1e8, 0x1f1ff), // 🇨🇿
    cp(0x1f468, 0x200d, 0x1f33e), // 👨‍🌾
    cp(0x31, 0xfe0f, 0x20e3), // 1️⃣
    cp(0x31, 0x20e3), // keycap without the selector
    cp(0x23, 0xfe0f, 0x20e3), // #️⃣
    cp(0x1f44d, 0x1f3fd), // 👍🏽
    cp(0x1f327, 0xfe0f), // 🌧️
    cp(0x1f3f3, 0xfe0f, 0x200d, 0x1f308), // 🏳️‍🌈
    cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467, 0x200d, 0x1f466), // family, 11 units
    cp(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f), // 🏴 England (tag sequence), 14 units
  ];
  for (const s of ok) {
    assert.ok(isIcon(s), `${s} (${[...s].map((c) => c.codePointAt(0)!.toString(16)).join(" ")})`);
    assert.deepEqual(parseIcon(s), { ok: true, icon: s });
  }
});

test("icon: letters, digits, words, two emoji, spaces, markup, control characters and long strings are refused", () => {
  const no = [
    "A", "a", "ab", "1", "#", "Kokpit", "🏺🏺", "🏺 ", " 🏺", "🏺\n", "<b>", "<img src=x onerror=alert(1)>", "&amp;", "",
    " ", "©A", "🏺A", "A🏺",
    cp(0x1f1e8), // one regional indicator
    cp(0x1f1e8, 0x1f1ff, 0x1f1f8, 0x1f1f0), // two flags
    cp(0x200d), cp(0xfe0f), cp(0x1f3fa, 0x200d), cp(0x200d, 0x1f3fa), // joiners and selectors alone or dangling
    cp(0x1f3fa, 0x0), cp(0x7), cp(0x202e, 0x1f3fa), // control and bidi characters
    "🏺".repeat(9), "x".repeat(400),
    cp(0x1f9d1, 0x1f3fb, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f9d1, 0x1f3fc, 0x200d, 0x1f9d1), // 17 units
  ];
  for (const s of no) {
    assert.equal(isIcon(s), false, JSON.stringify(s));
    assert.equal(parseIcon(s).ok, false, JSON.stringify(s));
  }
  assert.ok(ICON_MAX_UNITS === 16);
  assert.equal(isIcon(cp(0x1f9d1, 0x1f3fb, 0x200d, 0x2764, 0xfe0f, 0x200d, 0x1f48b, 0x200d, 0x1f9d1, 0x1f3fc)), true, "15 units still pass");
});

test("icon: null clears it; anything but a string or null is refused with a reason", () => {
  assert.deepEqual(parseIcon(null), { ok: true, icon: null });
  for (const v of [undefined, 1, true, ["🏺"], { icon: "🏺" }]) {
    const r = parseIcon(v);
    assert.equal(r.ok, false);
    assert.ok(!r.ok && r.error.length > 5);
  }
});

test("mark: setup hourglass wins (unless `real`), then Kokpit's wrench without a logo, the logo, the icon, the letter", () => {
  const p = (o: { logoHash?: string | null; icon?: string | null; isSelf?: boolean } = {}) => ({ logoHash: null, ...o });
  assert.equal(markOf(p({ icon: "🏺" }), true), "setup");
  assert.equal(markOf(p({ logoHash: "0123456789abcdef", icon: "🏺" }), true), "setup");
  assert.equal(markOf(p({ icon: "🏺" }), true, true), "icon", "the logo upload's preview shows the real mark");
  assert.equal(markOf(p({ isSelf: true, icon: "🏺" }), false), "self");
  assert.equal(markOf(p({ isSelf: true, logoHash: "0123456789abcdef" }), false), "logo");
  assert.equal(markOf(p({ logoHash: "0123456789abcdef", icon: "🏺" }), false), "logo");
  assert.equal(markOf(p({ icon: "🏺" }), false), "icon");
  assert.equal(markOf(p({ icon: cp(0x1f1e8, 0x1f1ff) }), false), "icon");
  assert.equal(markOf(p(), false), "letter");
  assert.equal(markOf(p({ icon: null }), false), "letter");
  assert.equal(markOf(p({ icon: "A" }), false), "letter", "an invalid stored icon never renders");
  assert.equal(markOf(p({ icon: "<b>" }), false), "letter");
});
