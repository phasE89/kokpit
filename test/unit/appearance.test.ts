/** Appearance kept with the account: lenient reading of a stored value, strict checking of a change; icon URLs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ICON, ICONS, ICON_BG, ICON_LABEL, ICON_NOTE, iconOf, iconUrl, menuOf, parseAppearance, validateAppearance } from "../../src/lib/appearance.ts";
import { MENU_NAME_TAB, MENU_ROW_TAB, SETUP_TABS, TABS, menuTab, visibleTabs } from "../../src/lib/model.ts";

test("parseAppearance keeps known values, drops anything else (never throws)", () => {
  assert.deepEqual(parseAppearance(null), {});
  assert.deepEqual(parseAppearance("x"), {});
  assert.deepEqual(parseAppearance([]), {});
  assert.deepEqual(parseAppearance({ look: "klubovna", theme: "dark", icon: "drevo" }), { look: "klubovna", theme: "dark", icon: "drevo" });
  assert.deepEqual(parseAppearance({ look: "neon", theme: "sepia", icon: "zlata", x: 1 }), {});
});

test("validateAppearance refuses unknown keys and values; a partial change is fine", () => {
  assert.deepEqual(validateAppearance({ theme: "light" }), { patch: { theme: "light" }, error: null });
  assert.deepEqual(validateAppearance({ icon: "kobalt", look: "klasicky" }), { patch: { icon: "kobalt", look: "klasicky" }, error: null });
  for (const bad of [null, "dark", [], { theme: "sepia" }, { look: "x" }, { icon: "../../etc" }, { color: "red" }])
    assert.ok(validateAppearance(bad).error, JSON.stringify(bad));
});

test("icons: four variants, navy by default, files by a fixed pattern, a note on what to do on the phone", () => {
  assert.deepEqual([...ICONS], ["navy", "kobalt", "stribrna", "drevo"]);
  assert.equal(DEFAULT_ICON, "navy");
  assert.equal(iconOf(null), "navy");
  assert.equal(iconOf({ icon: "drevo" }), "drevo");
  assert.equal(iconUrl("kobalt", 180), "/ikony/kobalt-180.png");
  for (const i of ICONS) { assert.match(ICON_BG[i], /^#[0-9a-f]{6}$/); assert.ok(ICON_LABEL[i]); }
  assert.match(ICON_NOTE, /iPhonu/);
});

test("left menu: name opens Teď, the rest of the row Zprávy unless chosen; only known tabs are kept or accepted", () => {
  assert.equal(MENU_NAME_TAB, "ted");
  assert.equal(MENU_ROW_TAB, "zpravy");
  assert.deepEqual(menuOf(null), { name: "ted", row: "zpravy" });
  assert.deepEqual(menuOf({ menuName: "ukoly" }), { name: "ukoly", row: "zpravy" });
  assert.deepEqual(menuOf({ menuName: "cisla", menuRow: "ted" }), { name: "cisla", row: "ted" });
  assert.deepEqual(parseAppearance({ look: "klubovna", menuName: "plan", menuRow: "zaznam" }), { look: "klubovna", menuName: "plan", menuRow: "zaznam" });
  assert.deepEqual(parseAppearance({ menuName: "zpravy/../x", menuRow: 3 }), {});
  assert.deepEqual(validateAppearance({ menuName: "jira" }), { patch: { menuName: "jira" }, error: null });
  assert.deepEqual(validateAppearance({ menuRow: "ted", menuName: "zpravy" }), { patch: { menuRow: "ted", menuName: "zpravy" }, error: null });
  for (const bad of [{ menuName: "x" }, { menuRow: "" }, { menuRow: null }, { menuName: ["ted"] }, { menuRow: "TED" }, { menu: "ted" }])
    assert.ok(validateAppearance(bad).error, JSON.stringify(bad));
  for (const tb of TABS) assert.equal(validateAppearance({ menuName: tb, menuRow: tb }).error, null, tb);
});

test("menuTab: the chosen tab when the project shows it, else the project's first tab (Teď)", () => {
  const all = visibleTabs({ tabs: null }, []);
  assert.equal(menuTab("zpravy", all), "zpravy");
  assert.equal(menuTab("cisla", all), "cisla");
  assert.equal(menuTab("jira", all), "ted"); // Jira only with open tickets
  // a project that hid Zprávy
  const noMsgs = visibleTabs({ tabs: ["ted", "ukoly", "stav"] }, []);
  assert.equal(menuTab("zpravy", noMsgs), "ted");
  assert.equal(menuTab("stav", noMsgs), "stav");
  // in its first setup only Teď and Zprávy
  assert.equal(menuTab("zpravy", SETUP_TABS), "zpravy");
  assert.equal(menuTab("ukoly", SETUP_TABS), "ted");
  assert.equal(menuTab("zpravy", []), "ted");
});
