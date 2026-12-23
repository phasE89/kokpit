/** A project's colour when nobody chose one (src/lib/projcolor.ts): varied for new projects, from the logo once it has one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { DEFAULT_COLOR, PROJECT_COLORS, isAutoColor, nextColor, tameColor } from "../../src/lib/projcolor.ts";
import { logoColor } from "../../src/lib/images.ts";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const onWhiteText = (hex: string) => 1.05 / (lum(hex) + 0.05);

test("project colour: a new project takes the least used colour, not always the blue one", () => {
  assert.equal(nextColor([]), DEFAULT_COLOR);
  assert.equal(nextColor([DEFAULT_COLOR, "#4b55c8"]), PROJECT_COLORS[1]);
  assert.equal(nextColor([...PROJECT_COLORS]), DEFAULT_COLOR, "all taken once: round again");
  assert.equal(nextColor([...PROJECT_COLORS, DEFAULT_COLOR, "#123456", null]), PROJECT_COLORS[1], "a chosen colour and a gap count nothing");
  assert.equal(new Set(PROJECT_COLORS).size, PROJECT_COLORS.length);
  for (const c of PROJECT_COLORS) assert.ok(onWhiteText(c) >= 4.5, `${c} carries white text`);
  assert.ok(isAutoColor("#4b55c8") && !isAutoColor("#123456") && !isAutoColor(null));
});

test("project colour: from a logo — the hue kept, never pale or glaring, white text readable", async () => {
  for (const [r, g, b] of [[255, 255, 255], [0, 0, 0], [255, 230, 60], [240, 20, 20], [30, 200, 120], [200, 170, 110]]) {
    const c = tameColor(r, g, b);
    assert.match(c, /^#[0-9A-F]{6}$/);
    assert.ok(onWhiteText(c) >= 4.5, `${c} from ${r},${g},${b}`);
    assert.ok(!isAutoColor(c));
  }
  const green = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#2e8b57" } }).png().toBuffer();
  const c = (await logoColor(green))!;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  assert.ok(g > r && g > b, `a green logo gives a green colour (${c})`);
  assert.equal(await logoColor(new Uint8Array([1, 2, 3])), null);
});
