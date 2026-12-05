// 2.18.41: the colours the native plugin windows get from the player cross as #rrggbb.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../../scripts/lib/sceneHarness.cjs");

const color = load("src/utils/color.ts");
const { pluginWindowAppearanceOf } = load("src/utils/pluginWindowAppearance.ts", name => name === "./color" ? color : undefined);

test("theme, accent and readable accent become hex; unreadable colours fall back to the classic cyan", () => {
  assert.deepEqual(pluginWindowAppearanceOf(true, "#D9A441", "rgb(138 90 0)"), { theme: "light", accent: "#d9a441", accentText: "#8a5a00" });
  assert.deepEqual(pluginWindowAppearanceOf(false, "#abc", "rgb(114, 220, 231)"), { theme: "dark", accent: "#aabbcc", accentText: "#72dce7" });
  assert.deepEqual(pluginWindowAppearanceOf(false, "oklch(0.7 0.1 200)", ""), { theme: "dark", accent: "#39d9e9", accentText: "#72dce7" });
});
