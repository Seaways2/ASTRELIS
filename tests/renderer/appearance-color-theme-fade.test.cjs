// 2.18.40: switching between dark and light cross-fades the colours briefly
// instead of cutting, with plain colour transitions (never a whole-window filter).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the fade flag reaches the DOM in the same commit as the new theme, and only with motion allowed", () => {
  const hook = read("src/app/useThemeFade.ts");
  // Derived during render rather than set from an effect after the new colours are applied.
  assert.match(hook, /if \(fade\.light !== light\) setFade\(\{ light, active: enabled \}\);/);
  assert.match(hook, /THEME_FADE_MS \+ 80/);
  assert.match(hook, /return fade\.active && enabled;/);
  const app = readAppSource();
  assert.match(app, /const themeFading = useThemeFade\(lightTheme, motionEnabled && !reducedMotion\);/);
  assert.match(app, /data-theme-fade=\{themeFading \? "true" : undefined\}/);
});

test("the fade is a short colour transition with no filter, shadow or snapshot", () => {
  const css = read("src/styles/appearance/color.css");
  const rule = /\.app-shell\[data-theme-fade="true"\],\n\.app-shell\[data-theme-fade="true"\] :is\(([^)]*)\) \{([^}]*)\}/.exec(css);
  assert.ok(rule, "the fade rule exists");
  // Only the window's main surfaces fade, not every descendant: rows and cards
  // under the glass would repaint the blurred backdrops all at once.
  const surfaces = rule[1].split(", ");
  for (const surface of [".titlebar", ".sidebar", ".transport", ".workspace", ".meters", ".panel"]) assert.ok(surfaces.includes(surface), surface);
  assert.ok(surfaces.every(selector => /^\.[a-z-]+$/.test(selector)), "plain class selectors only");
  assert.doesNotMatch(css, /data-theme-fade="true"\] :not\(/);
  const body = rule[2];
  const ms = Number(/export const THEME_FADE_MS = (\d+);/.exec(read("src/app/useThemeFade.ts"))[1]);
  assert.match(body, new RegExp(`transition-duration: ${ms}ms !important;`));
  assert.ok(ms >= 250 && ms <= 450);
  assert.match(body, /transition-property: background-color, border-color, color, fill, stroke, outline-color !important;/);
  assert.doesNotMatch(body, /filter|box-shadow|opacity|transform/);
  assert.doesNotMatch(read("src/app/useThemeFade.ts") + css, /startViewTransition/);
  const reduced = /@media \(prefers-reduced-motion: reduce\) \{\n  \.app-shell\[data-theme-fade="true"\],\n  \.app-shell\[data-theme-fade="true"\] :is\(([^)]*)\) \{ transition: none !important; \}/.exec(css);
  assert.ok(reduced, "reduced motion turns the fade off");
  assert.equal(reduced[1], surfaces.join(", "), "on the same surfaces");
});
