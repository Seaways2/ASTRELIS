// 2.18.40: the bar, mirror and radial spectra spread the bass over more of
// the row (2.18.41: own bins per bar, see barSpectrumLevels; the old linear
// scale stays as an option), glow softly on the kick,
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
const { barSpectrumLevels } = load("src/visualizers/visualizerScene.ts", name => modules[name]);

// 2.18.41: 2.18.40 interpolated ~10 bass bins over ~48 bars, so neighbours
// moved together and the bounce was gone (user). Each bar now reads its own bins.
test("bar layout: no shared or interpolated bins except the bass pairs, up to 12 kHz", () => {
  for (const [bars, rate] of [[90, 48000], [12, 48000], [160, 44100], [256, 48000]]) {
    const state = {};
    barSpectrumLevels(new Uint8Array(256), bars, rate, state, 1 / 60);
    const { from, to } = state;
    assert.equal(from.length, bars);
    for (let i = 0; i < bars; i++) {
      assert.ok(from[i] >= 0 && to[i] > from[i] && to[i] <= 256, `${bars} bar ${i}`);
      if (i > 0 && i >= 8) assert.ok(from[i] >= to[i - 1], `${bars}: bar ${i} overlaps bar ${i - 1}`);
    }
  }
  const state = {};
  barSpectrumLevels(new Uint8Array(256), 90, 48000, state, 1 / 60);
  // The bass keeps 8 bars below 375 Hz (bins 0-3 as pairs); the linear scale had 3.
  for (let i = 0; i < 8; i++) assert.equal(state.from[i], i >> 1);
  assert.ok(state.from[8] >= 4);
  // The top bar ends near 12 kHz (bin 128 at 48 kHz).
  assert.ok(Math.abs(state.to[89] - 129) <= 2, `top ${state.to[89]}`);
});

const frames = (seconds, fps, level) => Array.from({ length: Math.round(seconds * fps) }, () => level);
const runBars = (sequence, fps, sensitivity = 1, bars = 90) => {
  const state = {};
  let out;
  for (const frame of sequence) out = barSpectrumLevels(frame, bars, 48000, state, 1 / fps, sensitivity);
  return Float32Array.from(out);
};

test("bar levels: silence is 0, steady sound sinks, a hit jumps, quiet stays quiet, frame rate does not matter", () => {
  const run = runBars;
  const silence = new Uint8Array(256);
  const leftover = new Uint8Array(256).fill(2);
  const steady = Uint8Array.from({ length: 256 }, (_, bin) => Math.max(0, 200 - bin));
  const hit = Uint8Array.from(steady, value => Math.min(255, value + 40));
  assert.ok(run([silence], 60).every(value => value === 0));
  // The 1–2 bytes the app's smoothing leaves after the music stops read as silence.
  assert.ok(run([...frames(5, 60, steady), ...frames(2, 60, leftover)], 60).every(value => value === 0));
  // The first frame does not burst: well under the input. (Heights are 0–1 since 2.18.42.)
  const first = run([steady], 60);
  assert.ok(first[10] < steady[6] / 255 * .7, `first ${first[10]}`);
  // A steady sound settles low; a hit on top of it jumps.
  const settled = run(frames(10, 60, steady), 60);
  const jumped = run([...frames(10, 60, steady), hit], 60);
  assert.ok(settled[20] < 120 / 255, `settled ${settled[20]}`);
  assert.ok(jumped[20] > settled[20] + 40 / 255, `hit ${jumped[20]} vs ${settled[20]}`);
  // The row is only ever turned down: a quiet version of the same sound stays lower.
  const quiet = Uint8Array.from(steady, value => Math.max(0, value - 60));
  assert.ok(run(frames(10, 60, quiet), 60)[20] < settled[20]);
  // Time constants follow dt: 60 and 144 fps settle to the same height.
  const at144 = run(frames(10, 144, steady), 144);
  for (const bar of [5, 20, 60, 85]) assert.ok(Math.abs(at144[bar] - settled[bar]) < .01, `bar ${bar}`);
  assert.ok(jumped.every(value => value >= 0 && value < 1 && Number.isFinite(value)));
});

// 2.18.42: the native host's spectrum reads ~35–40 bytes hotter than the Web
// Audio frames the bars were tuned on, and the sensitivity multiplies on top:
// the bars and their peak marks sat at the top (user).
test("bar levels: a hot source at 2× sensitivity leaves headroom; the sensitivity still lifts quiet music", () => {
  // Loud, dense music: every bin high, with a hit on every fourth frame.
  const loud = Uint8Array.from({ length: 256 }, (_, bin) => Math.max(0, 235 - bin * .4));
  const louder = Uint8Array.from(loud, value => Math.min(255, value + 25));
  const song = Array.from({ length: 600 }, (_, index) => index % 4 === 0 ? louder : loud);
  for (const bars of [90, 160]) {
    const state = {};
    let pinned = 0, total = 0, mean = 0;
    song.forEach((frame, index) => {
      const heights = barSpectrumLevels(frame, bars, 48000, state, 1 / 60, 2);
      if (index < 300) return;
      for (const height of heights) { total++; mean += height; if (height > .97) pinned++; assert.ok(height < 1); }
    });
    assert.ok(mean / total < .4, `${bars} bars: row mean ${(mean / total).toFixed(2)}`);
    assert.ok(pinned / total < .02, `${bars} bars: ${(pinned / total * 100).toFixed(1)}% at the top`);
  }
  // Quiet music is not turned down, so the sensitivity still lifts it.
  const quiet = Uint8Array.from({ length: 256 }, (_, bin) => Math.max(0, 60 - bin * .5));
  const quietHit = Uint8Array.from(quiet, value => value + 15);
  const rowMean = sensitivity => {
    const state = {};
    let sum = 0, count = 0;
    for (let index = 0; index < 600; index++) {
      const heights = barSpectrumLevels(index % 10 === 0 ? quietHit : quiet, 90, 48000, state, 1 / 60, sensitivity);
      if (index >= 300) for (const height of heights) { sum += height; count++; }
    }
    return sum / count;
  };
  const once = rowMean(1), twice = rowMean(2);
  assert.ok(twice > once * 1.8, `1×: ${once}, 2×: ${twice}`);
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

test("the default scale gives the bass more of the row than the linear one", () => {
  const spread = barsLitByBass({ ...defaultSettings, linearSpectrum: false });
  const linear = barsLitByBass({ ...defaultSettings, linearSpectrum: true });
  assert.ok(spread > linear * 1.5, `default: ${(spread * 100).toFixed(0)}%, linear: ${(linear * 100).toFixed(0)}% of the bars`);
});

test("no shadowBlur; a halo, a beat glow and a breathing ring instead", () => {
  const scene = read("src/visualizers/visualizerScene.ts");
  assert.doesNotMatch(scene, /shadowBlur = (?!0;)/, "every shadowBlur is 0");
  assert.match(scene, /const beatGlow = Math\.min\(1\.5, music\.beat \* flashGain\);/);
  assert.match(scene, /radius = scale \* \(\.17 \+ radialBass \* \.035/);
  assert.match(scene, /if \(!linear\) bandLevels = barSpectrumLevels\(data, bars, audio\.meters\(\)\.sampleRate, barSpectrum, deltaSeconds, settings\.sensitivity\);/);
  // The radial curve stays on the linear scale only; on top of the default scale's expander it pinned every spoke.
  assert.match(scene, /const raw = linear \? Math\.min\(1, \(energy \*\* 1\.42\) \* 1\.48\) : energy;/);
  assert.doesNotMatch(scene, /logSpectrumLevels/);
});

test("the linear scale is an option in the tuning panel, off by default and stored as a boolean", () => {
  const { store } = loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ linearSpectrum: "yes" })]] });
  assert.equal(store.getState().visualSettings.linearSpectrum, false);
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ linearSpectrum: true })]] }).store.getState().visualSettings.linearSpectrum, true);
  assert.equal(loadPlayerStore().store.getState().visualSettings.linearSpectrum, false);
  const panel = read("src/app/VisualTuningPanel.tsx");
  assert.match(panel, /checked=\{state\.visualSettings\.linearSpectrum\} onChange=\{\(e\) => state\.setVisualSetting\("linearSpectrum", e\.target\.checked\)\}/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /flashStrength, glintAmount, accentShare, pointerStrength, linearSpectrum, vuReference \}/);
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
