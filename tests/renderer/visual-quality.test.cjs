// "画面质量" (2.18.39): one select on the appearance page sets glow, reflection,
// orbital particles and GPU lighting; the level is read back from those settings.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const quality = {};
Function("exports", "require", ts.transpileModule(read("src/utils/visualQuality.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(quality, name => {
  throw new Error(`unexpected import ${name}`);
});

const uiOf = (preset, extra = {}) => ({ lowPerformanceMode: false, gpuAccelerationEnabled: preset.gpuAccelerationEnabled, gpuQuality: preset.gpuQuality, glowStrength: preset.glowStrength, ...extra });
const fxOf = (preset, extra = {}) => ({ glassEdges: preset.glassEdges, orbitParticles: preset.orbitParticles, intensity: preset.intensity, ...extra });

test("every preset reads back as itself, and medium is the shipped default", () => {
  for (const level of ["high", "medium", "low"]) {
    const preset = quality.VISUAL_QUALITY_PRESETS[level];
    assert.equal(quality.visualQualityOf(uiOf(preset), fxOf(preset)), level);
  }
  // Defaults from playerStore and atmosphere.ts.
  const store = read("src/stores/playerStore.ts");
  assert.match(store, /glowStrength: 1,\n\s*animations: true,[\s\S]{0,80}gpuAccelerationEnabled: true,\n\s*gpuQuality: "standard",/);
  assert.match(read("src/utils/atmosphere.ts"), /glassEdges: true, orbitParticles: false,\n\s*trackTransition: true, intensity: \.3,/);
  assert.equal(quality.visualQualityOf({ lowPerformanceMode: false, gpuAccelerationEnabled: true, gpuQuality: "standard", glowStrength: 1 }, { glassEdges: true, orbitParticles: false, intensity: .3 }), "medium");
});

test("the levels step down in load", () => {
  const { high, medium, low } = quality.VISUAL_QUALITY_PRESETS;
  assert.deepEqual([high.gpuQuality, medium.gpuQuality, low.gpuQuality], ["cosmic", "standard", "eco"]);
  assert.ok(high.glowStrength > medium.glowStrength && medium.glowStrength > low.glowStrength);
  assert.ok(high.intensity > medium.intensity && medium.intensity > low.intensity);
  assert.equal(high.orbitParticles, true);
  assert.equal(medium.orbitParticles, false);
  assert.equal(low.glassEdges, false);
});

test("a hand-changed setting reads as custom; low-performance mode reads as eco", () => {
  const medium = quality.VISUAL_QUALITY_PRESETS.medium;
  assert.equal(quality.visualQualityOf(uiOf(medium, { glowStrength: 1.05 }), fxOf(medium)), "custom");
  assert.equal(quality.visualQualityOf(uiOf(medium), fxOf(medium, { orbitParticles: true })), "custom");
  assert.equal(quality.visualQualityOf(uiOf(medium, { gpuAccelerationEnabled: false }), fxOf(medium)), "custom");
  // Slider values are floats: a value saved as .30000000000000004 is still medium.
  assert.equal(quality.visualQualityOf(uiOf(medium), fxOf(medium, { intensity: .1 + .2 })), "medium");
  assert.equal(quality.visualQualityOf(uiOf(medium, { lowPerformanceMode: true }), fxOf(medium)), "eco");
  assert.deepEqual(quality.VISUAL_QUALITY_LEVELS, ["high", "medium", "low", "eco", "custom"]);
});

test("the select writes the preset, and the eco level is the global low-performance switch", () => {
  const setting = read("src/components/VisualQualitySetting.tsx");
  assert.match(setting, /if \(next === "eco"\) \{ setUiSetting\("lowPerformanceMode", true\); return; \}/);
  assert.match(setting, /if \(ui\.lowPerformanceMode\) setUiSetting\("lowPerformanceMode", false\);/);
  for (const key of ["gpuAccelerationEnabled", "gpuQuality", "glowStrength"]) assert.ok(setting.includes(`setUiSetting("${key}", preset.${key});`), key);
  assert.match(setting, /updateAtmosphere\(\{ glassEdges: preset\.glassEdges, orbitParticles: preset\.orbitParticles, intensity: preset\.intensity \}\);/);
  assert.match(setting, /<b>\{t\("appearance\.visualQuality"\)\}<\/b><Hint>\{t\("appearance\.visualQualityHint"\)\}<\/Hint>/);
  const i18n = read("src/i18n/index.ts");
  for (const key of ["appearance.visualQuality", "appearance.visualQualityHint", ...quality.VISUAL_QUALITY_LEVELS.map(level => `appearance.visualQuality.${level}`)]) {
    assert.equal(i18n.split(`"${key}"`).length - 1, 3, `${key} in all three locales`);
  }
});

test("animation & performance sits beside theme & background, with the quality select first", () => {
  const page = read("src/components/WorkspacePage.tsx");
  const appearance = page.slice(page.indexOf('if (page === "appearance")'));
  const order = ["appearance.group.theme", "appearance.group.motion", "appearance.group.glass", "appearance.group.music"].map(key => appearance.indexOf(`{t("${key}")}</SectionHeading>`));
  assert.ok(order.every(index => index > 0), "all four cards");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "theme, motion, glass, music");
  assert.match(appearance, /\{t\("appearance\.group\.motion"\)\}<\/SectionHeading>\s*<div className="appearance-controls">\s*<VisualQualitySetting \/>/);
  // The separate low-performance switch is gone: it is a level of the select.
  assert.doesNotMatch(page, /low-performance-setting/);
  const modules = read("src/styles/workspace-modules.css");
  assert.doesNotMatch(modules, /\.appearance-layout > \.appearance-section:(first-child|nth-child\(2\))/);
});
