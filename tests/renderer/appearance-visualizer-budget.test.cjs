// 2.18.40: the visual quality level ("画面质量") also sets what the visualizer
// canvas may spend: its backing-store resolution (high: at most 2× and ~8 M
// pixels; low and ECO lower) and its particle and glint populations. Medium
// keeps the canvas as it was (at most 1.6×, same populations).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVisualizerScene, installCanvasGlobals, layoutOf, song, smoothFrequencyFrame, defaultSettings, load } = require("../../scripts/lib/sceneHarness.cjs");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const modules = {
  "./framePacing": load("src/visualizers/framePacing.ts"),
  "./galaxyPalette": load("src/visualizers/galaxyPalette.ts"),
  "./musicDynamics": load("src/visualizers/musicDynamics.ts")
};
const sceneModule = load("src/visualizers/visualizerScene.ts", name => modules[name]);
const quality = load("src/utils/visualQuality.ts", name => { throw new Error(`unexpected import ${name}`); });
// The host module: import.meta (the worker URL) has no meaning in a CommonJS test, so it is stubbed.
const host = {};
{
  const ts = require("typescript");
  const source = read("src/visualizers/visualizerHost.ts").replace(/import\.meta\.url/g, '"file:///visualizer-host"');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", output)(host, name => ({
    "./framePacing": modules["./framePacing"],
    "./visualizerScene": sceneModule
  })[name]);
}

test("Studio VU draws at the display's own ratio on medium and high, within one 4K frame; low and eco keep their caps", () => {
  const { visualizerBackingRatio: ratioOf, sceneBudget } = host;
  const { high, medium, low, eco } = quality.VISUALIZER_BUDGETS;
  const studio = budget => sceneBudget({ mode: "studioVu", budget });
  // The 4K test machine at 225 %: the whole window is one 4K frame, drawn 1:1.
  assert.equal(ratioOf(2.25, 1706, 960, studio(medium)), 2.25);
  assert.equal(ratioOf(2.25, 1200, 700, studio(high)), 2.25);
  assert.ok(ratioOf(3, 2560, 1440, studio(medium)) * 2560 <= 3840 * 1.001, "never past one 4K frame");
  assert.equal(studio(low), low);
  assert.equal(studio(eco), eco);
  assert.equal(sceneBudget({ mode: "bars", budget: medium }), medium, "the other scenes keep the level's cap");
  assert.equal(ratioOf(2.25, 1707, 960, sceneBudget({ mode: "bars", budget: medium })), 1.6);
});

test("the budgets step down with the level, and medium is the canvas as before", () => {
  const { high, medium, low, eco } = quality.VISUALIZER_BUDGETS;
  assert.deepEqual(medium, sceneModule.DEFAULT_VISUALIZER_BUDGET);
  assert.equal(medium.maxBackingRatio, 1.6, "medium keeps the old 1.6 cap");
  assert.equal(medium.maxBackingPixels, Number.POSITIVE_INFINITY, "medium had no pixel cap before, and has none now");
  assert.ok(high.maxBackingRatio <= 2 && high.maxBackingPixels <= 3840 * 2160, "high stays within 2× and one 4K frame");
  for (const key of ["maxBackingRatio", "particleScale", "glintScale"])
    assert.ok(high[key] >= medium[key] && medium[key] >= low[key], key);
  assert.ok(high.maxBackingPixels >= low.maxBackingPixels && low.maxBackingPixels >= eco.maxBackingPixels);
  assert.ok(low.maxBackingRatio < medium.maxBackingRatio && eco.maxBackingRatio <= low.maxBackingRatio);
});

test("each level gets its budget; custom follows the preset with the same GPU lighting", () => {
  const { VISUALIZER_BUDGETS: budgets, visualizerBudgetOf, visualQualityOf, VISUAL_QUALITY_PRESETS: presets } = quality;
  for (const level of ["high", "medium", "low", "eco"]) assert.equal(visualizerBudgetOf(level, "standard"), budgets[level]);
  assert.equal(visualizerBudgetOf("custom", "cosmic"), budgets.high);
  assert.equal(visualizerBudgetOf("custom", "standard"), budgets.medium);
  assert.equal(visualizerBudgetOf("custom", "eco"), budgets.low);
  // The levels still read back from the stored settings alone.
  for (const level of ["high", "medium", "low"]) {
    const preset = presets[level];
    const ui = { lowPerformanceMode: false, gpuAccelerationEnabled: preset.gpuAccelerationEnabled, gpuQuality: preset.gpuQuality, glowStrength: preset.glowStrength };
    assert.equal(visualQualityOf(ui, { glassEdges: preset.glassEdges, orbitParticles: preset.orbitParticles, intensity: preset.intensity }), level);
  }
});

test("the backing ratio honours the level's cap and pixel budget, never below one CSS pixel", () => {
  const { visualizerBackingRatio: ratioOf } = host;
  const { high, medium, low, eco } = quality.VISUALIZER_BUDGETS;
  // The 4K test machine at 225 %: a full window is ~1707×960 CSS pixels.
  assert.equal(ratioOf(2.25, 1707, 960, high), 2);
  assert.equal(ratioOf(2.25, 1707, 960, medium), 1.6);
  assert.equal(ratioOf(2.25, 1707, 960, low), 1.25);
  assert.equal(ratioOf(2.25, 1707, 960, eco), 1);
  assert.equal(ratioOf(2.25, 1707, 960), 1.6, "no budget: medium");
  // A canvas that would pass one 4K frame at 2× gets a lower ratio...
  const big = ratioOf(2, 2560, 1440, high);
  assert.ok(big < 2 && Math.round(2560 * big) * Math.round(1440 * big) <= 3840 * 2160 * 1.001, `ratio ${big.toFixed(3)}`);
  // ...and on a 4K display high never draws less than medium, which has no pixel cap
  // (4K at 150 %: a 2560×1440 CSS window, 1.5 on both, as before levels set a budget).
  assert.equal(ratioOf(1.5, 2560, 1440, medium), 1.5);
  assert.equal(ratioOf(1.5, 2560, 1440, high), 1.5);
  for (const scaling of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3]) {
    const [w, h] = [3840 / scaling, 2160 / scaling];
    assert.ok(ratioOf(scaling, w, h, high) >= ratioOf(scaling, w, h, medium) - 1e-9, `4K at ${scaling * 100} %`);
  }
  // ...but never below one device pixel per CSS pixel, nor above the display's own ratio.
  assert.equal(ratioOf(2, 3840, 2160, high), 1);
  assert.equal(ratioOf(1, 1707, 960, high), 1);
  assert.equal(ratioOf(.9, 1707, 960, eco), .9);
  assert.equal(ratioOf(Number.NaN, 800, 600, medium), 1);
});

/** Draw calls in one second of the song: a measure of how many particles a scene draws. */
function drawCalls(mode, budget) {
  // Seeded: which stars are visible depends on their random places.
  const original = Math.random;
  let seed = 5;
  Math.random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  try { return countDrawCalls(mode, budget); } finally { Math.random = original; }
}
function countDrawCalls(mode, budget) {
  installCanvasGlobals();
  const counter = { calls: 0 };
  const context = new Proxy({}, {
    get: (target, key) => key in target ? target[key]
      : key === "fill" || key === "fillRect" || key === "drawImage" || key === "stroke" ? () => { counter.calls++; }
      : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop() {} })
      : () => undefined,
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const options = { mode, accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1, budget };
  const scene = createVisualizerScene({ width: 300, height: 150, getContext: () => context }, options);
  scene.resize(layoutOf(1280, 720));
  const source = song();
  let smoothed;
  for (let index = 0; index < 60; index++) {
    smoothed = smoothFrequencyFrame(source(2 + index / 60), smoothed, .76, smoothed ? 1000 / 60 : 0);
    const data = smoothed;
    scene.draw(10000 + index * 1000 / 60, { getFrequencyData: () => data, meters: () => ({ sampleRate: 48000 }) });
  }
  return counter.calls;
}

test("the particle scenes draw more on high and fewer on low", () => {
  const { high, medium, low } = quality.VISUALIZER_BUDGETS;
  for (const mode of ["particles", "pulse"]) {
    const [few, normal, many] = [drawCalls(mode, low), drawCalls(mode, medium), drawCalls(mode, high)];
    assert.ok(few < normal && normal < many, `${mode}: ${few} / ${normal} / ${many}`);
    assert.equal(drawCalls(mode, undefined), normal, `${mode}: no budget draws as medium`);
  }
});

test("a new particle budget builds a new scene; a new glint budget or resolution does not", () => {
  const { visualizerSceneStructure } = sceneModule;
  const { high, medium } = quality.VISUALIZER_BUDGETS;
  const options = (mode, budget) => ({ mode, accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1, budget });
  assert.notEqual(visualizerSceneStructure(options("waveform", high)), visualizerSceneStructure(options("waveform", medium)));
  assert.equal(visualizerSceneStructure(options("waveform", medium)), visualizerSceneStructure(options("waveform", undefined)));
  assert.equal(visualizerSceneStructure(options("waveform", { ...medium, glintScale: 1.5, maxBackingRatio: 2 })), visualizerSceneStructure(options("waveform", medium)));
  // The bar spectra have no particle population: any budget updates them in place.
  assert.equal(visualizerSceneStructure(options("spectrum", high)), visualizerSceneStructure(options("spectrum", medium)));
});

test("the app hands the level's budget to the canvas, and the page sizes the backing store with it", () => {
  const app = readAppSource();
  assert.match(app, /const visualizerBudget = visualizerBudgetOf\(visualQualityOf\(state\.uiSettings, atmosphere\), state\.uiSettings\.gpuQuality\);/);
  assert.match(app, /budget=\{visualizerBudget\} interactive=\{visualizerInteractive\} ink=\{visualizerInk\} \/>/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /budget: \{ maxBackingRatio, maxBackingPixels, particleScale, glintScale \}/);
  assert.match(canvas, /maxBackingRatio, maxBackingPixels, particleScale, glintScale, canvasGeneration/);
  const hostSource = read("src/visualizers/visualizerHost.ts");
  assert.match(hostSource, /const ratio = visualizerBackingRatio\(devicePixelRatio, cssWidth, cssHeight, sceneBudget\(this\.options\)\);/);
  assert.doesNotMatch(hostSource, /MAX_BACKING_RATIO/);
  assert.match(read("src/visualizers/visualizerScene.ts"), /\* glintScaleOf\(options\) \* tuning\(settings\.glintAmount, 1, 0, 2\)\);/);
});
