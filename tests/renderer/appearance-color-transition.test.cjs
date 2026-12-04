// 2.18.40: on a track change the atmosphere tint went back to the theme colour
// while the new cover loaded and then jumped to the new colour; it now moves
// straight from the old colour to the new one in a few steps. The light
// theme's glass highlight is no longer replaced by a dark cover tint.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const load = relative => {
  const exports = {};
  Function("exports", "require", ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports, require);
  return exports;
};
const color = load("src/utils/color.ts");

test("colour steps ease from the old colours to exactly the new ones", () => {
  const frames = color.colorStepFrames(["#102040", "#ff0000"], ["#f0c060", "#0000ff"], 7);
  assert.equal(frames.length, 7);
  assert.deepEqual(frames[6], ["#f0c060", "#0000ff"]);
  assert.notEqual(frames[0][0], "#102040", "the first write already moves");
  const lightness = frames.map(frame => color.toOklch(frame[0])[0]);
  for (let index = 1; index < lightness.length; index++) assert.ok(lightness[index] > lightness[index - 1], "each step moves on");
  // Eased: the first and last steps are smaller than the middle one.
  const gaps = lightness.slice(1).map((value, index) => value - lightness[index]);
  assert.ok(gaps[0] < gaps[2] && gaps[5] < gaps[2]);
  assert.deepEqual(color.colorStepFrames(["#000000"], ["#ffffff"], 1), [["#ffffff"]]);
});

test("the stepped colours are written a few times over 1.2-1.6 s, never per frame", () => {
  const hook = read("src/app/useSteppedColors.ts");
  const steps = Number(/COLOR_STEPS = (\d+)/.exec(hook)[1]);
  const interval = Number(/COLOR_STEP_MS = (\d+)/.exec(hook)[1]);
  assert.ok(steps >= 6 && steps <= 8);
  const total = (steps - 1) * interval;
  assert.ok(total >= 1200 && total <= 1600, `${total} ms`);
  assert.doesNotMatch(hook, /requestAnimationFrame/);
  // A change in the middle carries on from what is shown; without animation it is shown at once.
  assert.match(hook, /const from = shownRef\.current;/);
  assert.match(hook, /if \(!animate \|\| from\.length !== next\.length\) \{ show\(next\); return; \}/);
  assert.match(hook, /return \(\) => window\.clearTimeout\(timer\);/);
});

test("the atmosphere keeps the previous cover's colours while the next one loads", () => {
  const layer = read("src/components/AtmosphereLayer.tsx");
  assert.doesNotMatch(layer, /commit\(\[accent, accent\]\)/);
  assert.match(layer, /const coverColors = useCoverPalette\(cover, enabled && settings\.coverColors\);/);
  assert.match(layer, /const palette = useSteppedColors\(target, moving\);/);
  // The colours are written on their own; a settings change does not clear them.
  assert.match(layer, /\}, \[enabled, moving, settings\]\);/);
  assert.match(layer, /shell\.style\.setProperty\("--fx-color-a", palette\[0\]\);\n\s*shell\.style\.setProperty\("--fx-color-b", palette\[1\]\);\n\s*\}, \[palette\]\);/);
  const palette = read("src/app/useCoverPalette.ts");
  // Loading a new cover does not reset the result; only no cover (or off) does.
  assert.match(palette, /if \(!active \|\| !cover\) \{ setResult\(null\); return; \}/);
  assert.match(palette, /return active && cover \? result : null;/);
  // One decode per cover URL, shared with the follow-cover accent, with a bounded cache.
  assert.match(palette, /const CACHE_LIMIT = 32;/);
  assert.match(palette, /image\.crossOrigin = "anonymous";/);
});

test("a failed cover load is tried again; a read cover is decoded once", async () => {
  const outcomes = new Map([["fail", "error"], ["ok", "load"]]);
  let loads = 0;
  class FakeImage {
    set src(url) {
      loads++;
      const outcome = outcomes.get(url);
      setTimeout(() => (outcome === "load" ? this.onload : this.onerror)(), 0);
    }
  }
  const fakeDocument = {
    createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) }) })
  };
  const stubs = { react: { useEffect() {}, useState() {} }, "../utils/atmosphere": { coverPalette: () => ["#c04020", ""] } };
  const exports = {};
  Function("exports", "require", "Image", "document",
    ts.transpileModule(read("src/app/useCoverPalette.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  )(exports, name => stubs[name], FakeImage, fakeDocument);
  assert.equal(await exports.loadCoverPalette("fail"), null);
  assert.equal(await exports.loadCoverPalette("fail"), null);
  assert.equal(loads, 2, "the failure was not remembered");
  outcomes.set("fail", "load");
  assert.deepEqual(await exports.loadCoverPalette("fail"), ["#c04020", ""], "it works once the cover loads");
  assert.deepEqual(await exports.loadCoverPalette("ok"), ["#c04020", ""]);
  assert.deepEqual(await exports.loadCoverPalette("ok"), ["#c04020", ""]);
  assert.equal(loads, 4, "a read cover is decoded once");
});

test("the light theme keeps a light glass highlight with the cover colour", () => {
  const css = read("src/styles/appearance/color.css");
  assert.match(css, /\.app-shell\.theme-light\[data-fx-edges="true"\] \{\n  --surface-glass-highlight: color-mix\(in srgb, color-mix\(in srgb, var\(--fx-color-a\) 30%, #fff\)/);
  assert.match(css, /\.app-shell\.theme-light\.has-custom-background\[data-fx-edges="true"\]/);
  assert.match(read("src/main.tsx"), /import "\.\/styles\/appearance\/color\.css";/);
});
