// The Windows 7-style glass material: its setting, tint and scope.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
function load(file) {
  const module = { exports: {} };
  Function("exports", "module", ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module.exports, module);
  return module.exports;
}
const { aeroTint, aeroSheet, colorModeOf } = load("src/utils/aeroGlass.ts");
const app = read("src/App.tsx"), styles = read("src/styles/appearance/aero.css");

test("the glass is see-through at the default opacity and cards add only a thin film", () => {
  assert.ok(aeroTint(.94) < .45 && aeroTint(.94) > .35);
  assert.ok(aeroTint(.2) < aeroTint(.6) && aeroTint(.6) < aeroTint(1));
  for (const opacity of [.2, .32, .94, 1]) assert.ok(aeroSheet(opacity) >= .15 && aeroSheet(opacity) <= .35, String(opacity));
  assert.doesNotMatch(styles, /\.workspace-page \{[^}]*background:/, "pages lie on the bare glass");
  assert.equal(aeroTint(.2, true), .5, "the compact player is all text");
});

test("card text stays readable over a mid-grey desktop at the default opacity", () => {
  const channel = value => { const c = value / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  const luminance = rgb => .2126 * channel(rgb[0]) + .7152 * channel(rgb[1]) + .0722 * channel(rgb[2]);
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  // The quieter ink tiers are the ones aero.css sets for these surfaces.
  const hex = value => { assert.ok(styles.includes(value), value); return [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16)); };
  const over = (top, alpha, below) => top.map((value, index) => value * alpha + below[index] * (1 - alpha));
  const page = over([8, 14, 17], aeroSheet(.94), over([8, 14, 17], aeroTint(.94), [128, 128, 128]));
  for (const ink of ["#ffffff", "#eaf1f3", "#d5e0e3"].map(hex)) assert.ok(contrast(ink, page) >= 4.5, `${ink}: ${contrast(ink, page).toFixed(2)}`);
});

test("aero glass has one dark look and leaves the stored colour mode for the other materials", () => {
  for (const colorMode of ["dark", "light", "system"]) {
    assert.equal(colorModeOf({ glassMaterial: "aero", colorMode }), "dark");
    for (const glassMaterial of ["mica", "acrylic", "none"]) assert.equal(colorModeOf({ glassMaterial, colorMode }), colorMode);
  }
  assert.match(app, /const colorMode = colorModeOf\(state\.uiSettings\);\n {2}const lightTheme = colorMode === "light" \|\| \(colorMode === "system" && systemLight\);/);
  assert.match(read("src/hooks/useWindowAppearance.ts"), /setColorTheme\(colorMode\)/);
  const page = read("src/components/WorkspacePage.tsx");
  assert.match(page, /aeroLocked = !skinLocked && state\.uiSettings\.glassMaterial === "aero"/);
  assert.match(page, /<label \{\.\.\.\(aeroLocked \? \{ inert: "" \} : \{\}\)\}><span><span className="setting-title"><b>\{t\("appearance\.colorMode"\)\}/);
  assert.doesNotMatch(styles, /theme-light/);
});

test("aero is a saved material, offered in the settings and used on the original theme only", () => {
  assert.match(read("src/stores/player/uiSettings.ts"), /stored\.glassMaterial === "aero"/);
  assert.match(read("src/components/WorkspacePage.tsx"), /<option value="aero">\{t\("appearance\.aero"\)\}<\/option>/);
  assert.equal(read("src/i18n/index.ts").match(/"appearance\.aero": /g).length, 3);
  assert.match(app, /const aeroGlass = !fixedShell && !state\.obsMode && !lowPerformanceMode && !customBackgroundActive && state\.uiSettings\.glassMaterial === "aero";/);
  assert.match(app, /\{aeroGlass && !immersiveMode && <div className="aero-sheen" aria-hidden="true">/);
});

test("the sheen is static, ignores the mouse and adds no second blur", () => {
  assert.match(styles, /\.aero-sheen \{[^}]*pointer-events: none;/s);
  assert.doesNotMatch(styles, /animation|transition|backdrop-filter|blur\(/);
  assert.doesNotMatch(styles, /gradient\(|\.aero-sheen::/, "an edge only, no reflections");
});
