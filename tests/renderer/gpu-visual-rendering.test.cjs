const { readAppSource } = require("./helpers/appSource.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
<<<<<<< HEAD
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
=======
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");
>>>>>>> origin/main

const root = path.resolve(__dirname,"../..");
const read = relative => fs.readFileSync(path.join(root,relative),"utf8");

test("GPU lighting defaults on while preserving a saved manual opt-out", () => {
  const types = read("src/stores/player/uiSettings.ts");
  assert.match(types,/gpuAccelerationEnabled: boolean/);
  assert.match(types,/gpuQuality: GpuVisualQuality/);
  const gpuOf = stored => {
    const { gpuAccelerationEnabled, gpuQuality } = loadPlayerStore({ initialStorage: stored ? [["auralis.ui.settings", JSON.stringify(stored)]] : [] }).store.getState().uiSettings;
    return [gpuAccelerationEnabled, gpuQuality];
  };
  assert.deepEqual(gpuOf(null), [true, "standard"]);
  assert.deepEqual(gpuOf({ glowStrength: 2 }), [true, "standard"], "a profile from before the setting");
  assert.deepEqual(gpuOf({ gpuAccelerationEnabled: false, gpuQuality: "eco" }), [false, "eco"]);
  assert.deepEqual(gpuOf({ gpuAccelerationEnabled: true, gpuQuality: "cosmic" }), [true, "cosmic"]);
  assert.deepEqual(gpuOf({ gpuQuality: "ultra" }), [true, "standard"]);
});

test("all palettes use the same near and wide bloom, fading both to zero", () => {
  const styles = readGlobalStyles();
  const modules = read("src/styles/workspace-modules.css");
  const bloom = styles.match(/--visual-bloom:\s*([^;]+);/)[1];
  assert.deepEqual([...bloom.matchAll(/drop-shadow\(0 0 var\(--gpu-fx-bloom-(\w+)\)/g)].map(m => m[1]), ["near", "wide"]);
  assert.equal(bloom.match(/var\(--visual-accent\) calc\(\d+% \* var\(--bloom-gain\)\)/g)?.length, 2);
  assert.match(styles, /--bloom-gain: clamp\(0, var\(--glow-strength\), 1\)/);
  assert.match(read("src/visualizers/VisualizerCanvas.tsx"), /"--visual-accent": accent/);
  assert.doesNotMatch(modules, /\.visualizer-canvas\[data-aurora="true"\]\s*\{[^}]*filter:\s*none/);
});

test("capability probing respects Chromium safety decisions", () => {
  const runtime = read("src/visualizers/gpuVisualRuntime.ts");
  assert.match(runtime,/getContext\("webgl2"/);
  assert.match(runtime,/failIfMajorPerformanceCaveat: true/);
  assert.match(runtime,/WEBGL_lose_context/);
  assert.doesNotMatch(runtime,/ignore-gpu-blocklist|disable-gpu-driver-bug-workarounds|use-gl=/,
    "the renderer must not bypass Chromium's GPU blacklist");
});

test("Canvas 2D owns every scene while GPU FX stays in the compositor", () => {
  const app = readAppSource();
  const canvas = read("src/visualizers/visualizerScene.ts");
  const styles = readGlobalStyles();
  assert.match(read("src/visualizers/VisualizerCanvas.tsx"),/return <canvas ref=\{ref\} key=\{canvasGeneration\} className="visualizer-canvas"/);
  assert.doesNotMatch(canvas,/GpuBlackHoleCanvas|GpuGalaxyCanvas|GpuStarfieldCanvas|gpuSceneActive/,
    "GPU prototypes must not replace the tuned Canvas 2D scenes");
  assert.match(app,/gpuEffectsRequested[\s\S]{0,100}&& !lowPerformanceMode[\s\S]{0,80}&& !state\.obsMode/);
  assert.match(app,/gpu-effects-on gpu-effects-\$\{gpuEffectsQuality\}/);
  assert.doesNotMatch(app,/2D \+ GPU FX/,
    "the removed performance readout must not return to the player chrome");
  assert.match(styles,/\.app-shell\.gpu-effects-on::after/,
    "the compositor must own the global ambient-light layer");
  assert.match(styles,/\.app-shell\.gpu-effects-on \.visual-area \.visualizer-canvas[\s\S]{0,500}drop-shadow/,
    "the compositor must bloom the transparent 2D canvas without redrawing it");
  assert.match(styles,/\.app-shell\.low-performance-mode::after[\s\S]{0,80}display: none/);
  assert.match(styles,/transform: translateZ\(0\)/,
    "post effects should be promoted to a compositor layer");
});


test("GPU controls merge the capability-aware switch and fixed quality selector", () => {
  const app = readAppSource();
  const workspace = read("src/components/WorkspacePage.tsx");
  const locale = read("src/i18n/index.ts");
  assert.match(workspace,/gpu-render-module/);
  assert.match(workspace,/gpu-master-switch/);
  assert.match(workspace,/gpu-quality-field/);
  assert.match(workspace,/gpuAccelerationEnabled && gpuCapabilities\.webgl2/);
  assert.doesNotMatch(workspace,/gpuAutoQuality|appearance\.gpuAuto/);
  assert.doesNotMatch(app,/gpuAutoQuality/);
  assert.doesNotMatch(read("src/visualizers/gpuVisualRuntime.ts"),/autoQuality|lowerGpuQuality|consecutiveSlowWindows/);
  assert.match(workspace,/probeGpuVisualCapabilities/);
  for (const key of ["appearance.gpuAcceleration","appearance.gpuQuality"]) {
    assert.equal(locale.split(`"${key}"`).length - 1,3,`${key} must exist in all three locales`);
  }
  assert.doesNotMatch(locale,/appearance\.gpuAuto/);
});
