// 2.18.40: the bar, mirror and radial spectra read logarithmic frequency
// bands (the old linear scale stays as an option), glow softly on the kick,
// let the radial ring breathe with the bass, and no longer use shadowBlur.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVisualizerScene, installCanvasGlobals, layoutOf, song, smoothFrequencyFrame, defaultSettings, load } = require("../../scripts/lib/sceneHarness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const modules = {
  "./framePacing": load("src/visualizers/framePacing.ts"),
  "./galaxyPalette": load("src/visualizers/galaxyPalette.ts"),
  "./musicDynamics": load("src/visualizers/musicDynamics.ts")
};
const { logSpectrumLevels } = load("src/visualizers/visualizerScene.ts", name => modules[name]);

test("logarithmic bands: the bass gets many bars that still differ, the treble a fair share", () => {
  // A falling spectrum, as music has: 230 at the bottom, 1 byte less per bin.
  const data = Uint8Array.from({ length: 256 }, (_, index) => Math.max(0, 230 - index));
  const levels = logSpectrumLevels(data, 90, 48000);
  assert.equal(levels.length, 90);
  // 40 Hz to 16 kHz in 90 bars: about a fifth of them sit below 150 Hz,
  // where the linear scale had only the first two bars.
  const hzOf = bar => 40 * (16000 / 40) ** ((bar + .5) / 90);
  assert.ok(hzOf(19) < 150 && hzOf(21) > 150);
  // Bars narrower than a bin read between bins, so neighbours differ.
  for (let bar = 1; bar < 20; bar++) assert.notEqual(levels[bar], levels[bar - 1], `bar ${bar}`);
  // The tilt keeps the treble up: the top bar (16 kHz, bin ~170) reads well above its bins.
  assert.ok(levels[89] > data[170] + 20, `top bar ${levels[89].toFixed(0)}`);
  assert.ok(levels.every(value => value >= 0 && value <= 255));
  // Silence stays silent (the tilt only lifts real signal).
  assert.ok(logSpectrumLevels(new Uint8Array(256), 90, 48000).every(value => value === 0));
});

/** The share of the spectrum's bars that light up when only the bass and low mids (below ~500 Hz) sound. */
function barsLitByBass(settings) {
  installCanvasGlobals();
  const heights = [];
  const state = { globalAlpha: 1, globalCompositeOperation: "source-over" };
  const context = new Proxy(state, {
    get: (target, key) => key in target ? target[key] : key === "fillRect"
      ? (x, y, w, h) => { if (state.globalCompositeOperation === "source-over" && state.globalAlpha === 1) heights.push(h); }
      : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => undefined,
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const scene = createVisualizerScene({ width: 300, height: 150, getContext: () => context }, { mode: "spectrum", accent: "#38d3e1", settings, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1 });
  scene.resize(layoutOf(1600, 900));
  // Most of a song's motion lives down here: kick, bass and the body of the voice.
  const bass = Uint8Array.from({ length: 256 }, (_, index) => index < 6 ? 210 : 0);
  scene.draw(10000, { getFrequencyData: () => bass, meters: () => ({ sampleRate: 48000 }) });
  return heights.filter(h => h > 900 * .1).length / heights.length;
}

test("the logarithmic scale gives the bass and low mids a fair share of the row", () => {
  const logarithmic = barsLitByBass({ ...defaultSettings, linearSpectrum: false });
  const linear = barsLitByBass({ ...defaultSettings, linearSpectrum: true });
  assert.ok(logarithmic > .3, `log: ${(logarithmic * 100).toFixed(0)}% of the bars`);
  assert.ok(linear < .1, `linear: ${(linear * 100).toFixed(0)}% of the bars`);
});

test("no shadowBlur; a halo, a beat glow and a breathing ring instead", () => {
  const scene = read("src/visualizers/visualizerScene.ts");
  assert.doesNotMatch(scene, /shadowBlur = (?!0;)/, "every shadowBlur is 0");
  assert.match(scene, /const beatGlow = Math\.min\(1\.5, music\.beat \* flashGain\);/);
  assert.match(scene, /radius = scale \* \(\.17 \+ radialBass \* \.035/);
  assert.match(scene, /if \(!linear\) \{[\s\S]{0,140}logSpectrumLevels\(data, bars, audio\.meters\(\)\.sampleRate, bandLevels\);/);
});

test("the linear scale is an option in the tuning panel, off by default and stored as a boolean", () => {
  const { store } = loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ linearSpectrum: "yes" })]] });
  assert.equal(store.getState().visualSettings.linearSpectrum, false);
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ linearSpectrum: true })]] }).store.getState().visualSettings.linearSpectrum, true);
  assert.equal(loadPlayerStore().store.getState().visualSettings.linearSpectrum, false);
  const panel = read("src/app/VisualTuningPanel.tsx");
  assert.match(panel, /checked=\{state\.visualSettings\.linearSpectrum\} onChange=\{\(e\) => state\.setVisualSetting\("linearSpectrum", e\.target\.checked\)\}/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum \}/);
  const messages = read("src/i18n/appearance/visualizer.ts");
  for (const key of ["visual.linearSpectrum", "visual.linearSpectrumHint"]) assert.equal(messages.split(`"${key}"`).length - 1, 3, key);
});

test("radial, mirror and spectrum still draw in silence and with the linear scale", () => {
  installCanvasGlobals();
  for (const mode of ["spectrum", "mirror", "radial"]) for (const linearSpectrum of [false, true]) {
    let draws = 0;
    const context = new Proxy({}, { get: (target, key) => key in target ? target[key] : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => { draws++; }, set: (target, key, value) => { target[key] = value; return true; } });
    const scene = createVisualizerScene({ width: 1, height: 1, getContext: () => context }, { mode, accent: "#38d3e1", settings: { ...defaultSettings, linearSpectrum }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1 });
    scene.resize(layoutOf(800, 450));
    for (const data of [new Uint8Array(256), song()(1)]) scene.draw(10000 + draws, { getFrequencyData: () => data, meters: () => ({ sampleRate: 44100 }) });
    assert.ok(draws > 0, `${mode} ${linearSpectrum}`);
  }
});
