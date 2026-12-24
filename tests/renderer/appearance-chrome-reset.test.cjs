// 2.18.40: the music response card shows the beat flash / glints / accent share
// sliders; "恢复外观默认" resets only the look, never the audio route.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const reset = {};
Function("exports", "require", ts.transpileModule(read("src/utils/appearanceReset.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(reset, name => {
  throw new Error(`unexpected import ${name}`);
});

test("the reset whitelist covers the look and never the audio route, startup page or backgrounds", () => {
  const keys = new Set(reset.APPEARANCE_UI_KEYS);
  for (const key of ["colorMode", "windowOpacity", "glassMaterial", "glowStrength", "animations", "visualTransition", "gpuAccelerationEnabled", "gpuQuality"]) assert.ok(keys.has(key), key);
  // lowPerformanceMode is the System page's performance mode: it also suspends VST and fades.
  for (const key of ["lowPerformanceMode", "nativeOutputEnabled", "hdmiDirectEnabled", "hdmiEndpointId", "hdmiDeviceName", "onlineRackDemo", "startupPage",
    "customBackgroundPath", "customBackgroundUrl", "backgroundImages", "backgroundFolder", "backgroundInterval"])
    assert.ok(!keys.has(key), `${key} must survive a reset`);
  // Every whitelisted key is a real UiSettings field.
  const { store, exports } = loadPlayerStore();
  for (const key of keys) assert.ok(Object.hasOwn(exports.defaultUiSettings, key), key);
  assert.equal(reset.DEFAULT_ACCENT, "#d7dde2");
  assert.equal(store.getState().accent, reset.DEFAULT_ACCENT, "the reset accent is the one a first start shows");
});

test("the patch holds only changed look settings, with their defaults", () => {
  const defaults = { colorMode: "dark", windowOpacity: .94, blurStrength: 18, glassMaterial: "mica", glowStrength: 1, animations: true, visualTransition: "dissolve", lowPerformanceMode: false, gpuAccelerationEnabled: true, gpuQuality: "standard", gpuAutoQuality: true, nativeOutputEnabled: false, hdmiDirectEnabled: false };
  const current = { ...defaults, colorMode: "light", glowStrength: 2.2, lowPerformanceMode: true, nativeOutputEnabled: true, hdmiDirectEnabled: true };
  assert.deepEqual(reset.appearanceUiPatch(current, defaults), { colorMode: "dark", glowStrength: 1 });
  assert.deepEqual(reset.appearanceUiPatch(defaults, defaults), {});
});

test("the reset button confirms, and also resets accent, atmosphere, visual tuning and interface size", () => {
  const component = read("src/components/AppearanceReset.tsx");
  assert.match(component, /window\.confirm\(t\("appearance\.resetConfirm"\)\)/);
  assert.match(component, /store\.setAccent\(DEFAULT_ACCENT\)/);
  assert.match(component, /store\.resetVisualSettings\(\);/);
  assert.match(component, /useAtmosphereStore\.getState\(\)\.update\(normalizeAtmosphere\(null\)\);/);
  assert.match(component, /resetUiScale\(\)/);
  const code = component.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /nativeOutput|hdmi|background/i);
  const page = read("src/components/WorkspacePage.tsx");
  const appearance = page.slice(page.indexOf('if (page === "appearance")'));
  assert.match(appearance, /<AtmosphereSettings section="music" lowPerformance=\{lowPerformanceMode\} \/>\s*<div className="appearance-effects visual-reaction-sliders"><VisualReactionSliders variant="appearance" \/><FullVisualTuningButton \/><\/div>/);
  assert.match(appearance, /<\/section>\s*<AppearanceReset \/>\s*<\/div>/);
});

test("the sliders double-click back to their defaults", () => {
  const shared = read("src/components/VisualReactionSliders.tsx");
  assert.match(shared, /onDoubleClick=\{\(\) => setVisualSetting\(key, defaultVisualizerSettings\[key\]\)\}/);
  const { flashStrength, glintAmount, accentShare } = loadPlayerStore().exports.defaultVisualizerSettings;
  assert.deepEqual({ flashStrength, glintAmount, accentShare }, { flashStrength: 1, glintAmount: 1, accentShare: .65 });
  const atmosphere = read("src/components/AtmosphereSettings.tsx");
  assert.match(atmosphere, /onDoubleClick=\{\(\) => update\(\{ response: atmosphereDefaults\.response \}\)\}/);
  assert.match(atmosphere, /onDoubleClick=\{\(\) => update\(\{ intensity: atmosphereDefaults\.intensity \}\)\}/);
  // The "full tuning" button reaches App through a request counter.
  const app = readAppSource();
  assert.match(app, /const visualTuningRequest = useVisualTuningRequest\(store => store\.request\);/);
  assert.match(app, /setActivePage\("nowPlaying"\);\n\s*setQueueOpen\(false\);\n\s*setVisualSettingsOpen\(true\);/);
  const messages = read("src/i18n/appearance/chrome.ts");
  for (const key of ["fx.flashHint", "fx.glintsHint", "fx.accentShareHint", "appearance.fullTuning", "appearance.reset", "appearance.resetConfirm", "appearance.resetNote"])
    assert.equal(messages.split(`"${key}":`).length - 1, 3, key);
});
