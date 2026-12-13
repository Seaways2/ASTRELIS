// Studio VU (录音室双表) wired into the player: the mode is listed and named,
// createVisualizerScene hands it to its own scene before taking a 2D context,
// the needles follow each channel's RMS at the chosen reference, a pause lets
// them fall and the scene rest, and the lockup bitmap reaches the worker.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, createVisualizerScene, defaultSettings, layoutOf } = require("../../scripts/lib/sceneHarness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

/** A 2D context that does nothing but remembers what it was asked to write. */
function fakeContext(log) {
  const gradient = { addColorStop() {} };
  const imageData = (width, height) => ({ width, height, data: new Uint8ClampedArray(Math.max(1, width * height * 4)) });
  const methods = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({ setTransform() {} }),
    createImageData: imageData,
    getImageData: (x, y, width, height) => imageData(width, height),
    measureText: text => ({ width: String(text).length * 6 }),
    fillText: text => log.text.push(String(text)),
    drawImage: image => { log.images++; if (image && image.art) log.art.push(image.art); }
  };
  const state = {};
  return new Proxy(state, {
    get: (target, key) => key in target ? target[key] : methods[key] || (() => undefined),
    set: (target, key, value) => { target[key] = value; return true; }
  });
}
function fakeCanvas(log) {
  const context = fakeContext(log);
  return { width: 300, height: 150, getContext: kind => { log.contexts.push(kind); return context; } };
}
const newLog = () => ({ text: [], images: 0, contexts: [], art: [] });
/** Every layer the painter makes, with what was drawn on it. */
const layers = [];
globalThis.OffscreenCanvas = class { constructor(width, height) { const log = newLog(); layers.push(log); Object.assign(this, fakeCanvas(log), { width, height }); } };

const settings = { ...defaultSettings, flashStrength: 1, glintAmount: 1, accentShare: .65, pointerStrength: 1, linearSpectrum: false, vuReference: -12 };
const options = (extra = {}) => ({ mode: "studioVu", accent: "#38d3e1", settings, glowStrength: 1, playbackActive: true, playing: true, backgroundBrightness: 1, backgroundOpacity: 1, ...extra });
const frequency = new Uint8Array(1024).map((_, i) => Math.max(0, 200 - i));
const audioOf = meters => ({ getFrequencyData: () => frequency, meters: () => ({ left: 0, right: 0, peak: 0, rms: 0, low: 0, mid: 0, high: 0, sampleRate: 48000, ...meters }) });

test("Studio VU is listed, named in three languages and keeps its own colours in the light theme", () => {
  const { VISUALIZER_MODES, normalizeVisualizerMode } = load("src/utils/visualizerMode.ts");
  assert.ok(VISUALIZER_MODES.includes("studioVu"));
  assert.equal(normalizeVisualizerMode("studioVu"), "studioVu");
  assert.match(read("src/app/appShell.ts"), /\{ id: "studioVu", key: "mode\.studioVu" \}/);
  const { appearanceVisualizerMessages } = load("src/i18n/appearance/visualizer.ts");
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    for (const key of ["mode.studioVu", "visual.vuReference", "visual.vuReferenceHint"]) assert.ok(appearanceVisualizerMessages[language][key], `${language} ${key}`);
  }
  assert.equal(appearanceVisualizerMessages["zh-CN"]["mode.studioVu"], "录音室双表");
  // The light theme inverts the other visualizers into ink; not the hardware panel.
  assert.match(read("src/styles/workspace-modules.css"), /\.visual-area:not\(\.visual-mode-studioVu\) \.visualizer-canvas \{\s*filter: invert\(1\)/);
});

test("the VU reference is a saved, validated setting sent to the scene", () => {
  const store = read("src/stores/playerStore.ts");
  assert.match(store, /vuReference: DEFAULT_VU_REFERENCE_DBFS/);
  assert.match(store, /stored\.vuReference = vuReferenceOf\(stored\.vuReference\);/);
  assert.equal(loadPlayerStore().store.getState().visualSettings.vuReference, -12);
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ vuReference: -14 })]] }).store.getState().visualSettings.vuReference, -14);
  assert.equal(loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ vuReference: 7 })]] }).store.getState().visualSettings.vuReference, -12);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.equal(canvas.match(/linearSpectrum, vuReference/g)?.length, 3, "destructured, configured and a dependency");
  assert.match(read("src/app/VisualTuningPanel.tsx"), /VU_REFERENCE_OPTIONS\.map/);
});

test("every analyser path reports each channel's RMS", () => {
  const engine = read("src/audio/AudioEngine.ts");
  const readMeters = engine.slice(engine.indexOf("readMeters"));
  assert.ok((readMeters.match(/leftRms:/g) || []).length >= 3, "stopped, native/online and web branches");
  assert.ok((readMeters.match(/rightRms:/g) || []).length >= 3);
});

test("createVisualizerScene hands Studio VU to its own scene, which draws the panel", () => {
  const log = newLog();
  const scene = createVisualizerScene(fakeCanvas(log), options());
  assert.equal(typeof scene.setLogo, "function");
  assert.deepEqual(log.contexts, ["2d"], "one context, taken by the Studio VU scene");
  scene.resize(layoutOf(960, 540));
  for (let frame = 0; frame < 10; frame++) scene.draw(1000 + frame * 1000 / 60, audioOf({ leftRms: .1, rightRms: .05 }));
  assert.ok(log.images > 0, "the cached panel layers are copied onto the canvas");
  assert.ok(!log.text.includes("NO L/R LEVEL"));
  // No per-channel level: the faces say so.
  for (let frame = 10; frame < 20; frame++) scene.draw(1000 + frame * 1000 / 60, audioOf({}));
  assert.ok(log.text.includes("NO L/R LEVEL"));
});

test("the needles follow each channel's RMS at the chosen reference and fall when paused", () => {
  const ballistics = load("src/visualizers/vuBallistics.ts");
  const targets = [];
  const spied = { ...ballistics, stepVuNeedle: (needle, target, dt) => { targets.push(target); return ballistics.stepVuNeedle(needle, target, dt); } };
  const framePacing = load("src/visualizers/framePacing.ts");
  const painter = load("src/visualizers/scenes/studioVu.ts", name => ({ "../vuBallistics": ballistics })[name]);
  const { createStudioVuScene } = load("src/visualizers/scenes/studioVuScene.ts", name => ({
    "../framePacing": framePacing, "../vuBallistics": spied, "./studioVu": painter, "./studioVuSpectrum": load("src/visualizers/scenes/studioVuSpectrum.ts")
  })[name]);
  const harness = load("src/visualizers/visualizerScene.ts", () => ({}));
  const helpers = { visualizerTargetFps: harness.visualizerTargetFps, visualizerSceneStructure: harness.visualizerSceneStructure, parseAccent: harness.parseAccent };
  const scene = createStudioVuScene(fakeCanvas(newLog()), options(), helpers);
  scene.resize(layoutOf(960, 540));
  const leftRms = .2, rightRms = .1; // about -14 and -20 dBFS
  scene.draw(1000, audioOf({ leftRms, rightRms }));
  assert.equal(targets.length, 2);
  assert.ok(Math.abs(targets[0] - ballistics.vuTargetOfRms(leftRms, -12)) < 1e-9);
  assert.ok(Math.abs(targets[1] - ballistics.vuTargetOfRms(rightRms, -12)) < 1e-9);
  assert.ok(targets[0] > targets[1] * 1.9, "the channels are independent");

  // A new reference reaches the running scene without a rebuild.
  assert.equal(scene.update(options({ settings: { ...settings, vuReference: -14 } })), true);
  scene.draw(1100, audioOf({ leftRms, rightRms }));
  assert.ok(Math.abs(targets[2] - ballistics.vuTargetOfRms(leftRms, -14)) < 1e-9);

  // Paused: the needles head for rest and the scene comes to rest within the cap.
  assert.equal(scene.update(options({ playing: false, playbackActive: false })), true);
  let now = 1200;
  while (!scene.resting() && now < 1200 + 9000) {
    now += 1000 / 60;
    scene.draw(now, audioOf({ leftRms, rightRms }));
  }
  assert.ok(scene.resting(), "rests after a pause");
  assert.ok(targets.slice(4).every(target => target === 0), "paused needles fall to rest");
  scene.wake();
  assert.equal(scene.resting(), false);
  // Another mode needs another scene.
  assert.equal(scene.update(options({ mode: "spectrum" })), false);
});

test("the lockup mask is decoded on the page and owned by the worker", () => {
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /import lockupMaskUrl from "\.\.\/assets\/astrelis-lockup-mask\.png";/);
  assert.match(host, /const showsLogo = \(options: VisualizerSceneOptions\) => options\.mode === "studioVu";/);
  assert.match(host, /this\.post\(\{ type: "logo", id: this\.id, image: bitmap \}, \[bitmap\]\)/);
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /case "logo":\s*surface\.logo\?\.close\(\);/);
  assert.match(worker, /surface\.scene\.setLogo\?\.\(surface\.logo\);/);
  assert.match(worker, /surface\.lens\?\.close\(\);\s*surface\.logo\?\.close\(\);\s*closeArt\(surface\.panelArt\);\s*surfaces\.delete/);
  assert.match(worker, /if \(data\.type === "lens" \|\| data\.type === "logo"\) data\.image\?\.close\(\);/);
});

test("a saved -18 (the 2.20.0 default, which pinned the needles) moves to -12 once; a choice made after that stays", () => {
  const saved = [["auralis.visual.settings", JSON.stringify({ vuReference: -18 })]];
  const first = loadPlayerStore({ initialStorage: saved });
  assert.equal(first.store.getState().visualSettings.vuReference, -12);
  assert.equal(first.persisted.get("auralis.visual.vuReference-v2"), "1");
  const later = loadPlayerStore({ initialStorage: [...saved, ["auralis.visual.vuReference-v2", "1"]] });
  assert.equal(later.store.getState().visualSettings.vuReference, -18);
});

test("the spectrum: octaves evenly spaced from 20 Hz to 20 kHz, dB heights, the same on the web and native scales", () => {
  const spectrum = load("src/visualizers/scenes/studioVuSpectrum.ts");
  // Pink-like music: louder in the bass, falling about 4 dB per octave, on the web analyser's scale.
  const frame = offset => Uint8Array.from({ length: 256 }, (_, bin) => {
    const hz = Math.max(30, (bin + .5) * 24000 / 256);
    return Math.max(0, Math.min(255, Math.round(175 - 4 * 255 / 80 * Math.log2(hz / 60) + offset)));
  });
  const run = offset => {
    const state = {};
    let levels;
    for (let i = 0; i < 600; i++) levels = Float32Array.from(spectrum.studioSpectrumLevels(frame(offset), 60, 48000, state, 1 / 60));
    return { levels, hz: spectrum.studioSpectrumHz(state) };
  };
  const web = run(0), native = run(38);
  assert.equal(web.hz.length, 60);
  assert.ok(web.hz[0] > 20 && web.hz[0] < 24 && web.hz[59] > 17000 && web.hz[59] < 20000);
  const octaveSteps = Array.from(web.hz.slice(1), (hz, i) => Math.log2(hz / web.hz[i]));
  assert.ok(octaveSteps.every(step => Math.abs(step - octaveSteps[0]) < 1e-3), "evenly spaced on a log axis");
  const at = (levels, hz) => levels[web.hz.findIndex(centre => centre >= hz)];
  assert.ok(at(web.levels, 80) > at(web.levels, 1000) && at(web.levels, 1000) > at(web.levels, 10000), "falls from the bass to the treble");
  assert.ok(Math.max(...web.levels) < .95, "the loudest bands sit below the top");
  for (let i = 0; i < 60; i++) assert.ok(Math.abs(web.levels[i] - native.levels[i]) < .03, `band ${i}: the hotter native scale reads alike`);
  // Silence and quiet music: nothing is turned up.
  const silent = spectrum.studioSpectrumLevels(new Uint8Array(256), 60, 48000, {}, 1 / 60);
  assert.ok(silent.every(level => level === 0));
  const quiet = run(-90).levels;
  assert.ok(Math.max(...quiet) < .7, "quiet passages fall instead of being normalised");
  assert.equal(spectrum.studioSpectrumBands(1000, 580), 64);
  assert.equal(spectrum.studioSpectrumBands(400, 240), 27);
});
test("with the painted panel the scene draws the art, then prints the scale and the needles on it", () => {
  const log = newLog();
  const scene = createVisualizerScene(fakeCanvas(log), options());
  scene.resize(layoutOf(1200, 800));
  const draw = from => { for (let frame = 0; frame < 4; frame++) scene.draw(from + frame * 1000 / 60, audioOf({ leftRms: .2, rightRms: .1 })); };
  draw(1000);
  assert.ok(!log.art.length, "no art yet: the panel is drawn in code");
  // The cached layers are canvases of their own; look at what is drawn on them after the art arrives.
  for (const layer of layers) { layer.art.length = 0; layer.text.length = 0; }
  scene.setPanelArt({ panel: { art: "panel", width: 3072, height: 2048 }, cap: { art: "cap", width: 512, height: 256 } });
  draw(2000);
  const art = layers.flatMap(layer => layer.art);
  const text = layers.flatMap(layer => layer.text);
  assert.ok(art.includes("panel"), "the base layer is the painted panel");
  assert.ok(art.includes("cap"), "the painted cap lies over the needles");
  for (const label of ["VU", "LEFT", "RIGHT", "0", "+3", "−20", "20 Hz", "20K"]) assert.ok(text.includes(label), label);
  // The positions measured on the art place the faces and the glass inside the picture.
  const studioVu = read("src/visualizers/scenes/studioVu.ts");
  assert.match(studioVu, /const ART_SIZE = \{ w: 3072, h: 2048 \};/);
  assert.match(studioVu, /const ART_FACES = \[\[193, 242, 1456, 857\], \[1613, 242, 2881, 857\]\] as const;/);
});

test("the panel art is decoded on the page, sized to the canvas and owned by the worker", () => {
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /import panelArtUrl from "\.\.\/assets\/studio-vu-panel\.webp";/);
  assert.match(host, /import panelArtLargeUrl from "\.\.\/assets\/studio-vu-panel@2x\.webp";/);
  assert.match(host, /import capArtUrl from "\.\.\/assets\/studio-vu-cap\.webp";/);
  assert.match(host, /canvasPixels > 1600 \? panelArtLargeUrl : panelArtUrl/);
  assert.match(host, /this\.post\(\{ type: "panelArt", id: this\.id, panel, cap \}, cap \? \[panel, cap\] : \[panel\]\)/);
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /case "panelArt":\s*closeArt\(surface\.panelArt\);/);
  assert.match(worker, /surface\.scene\.setPanelArt\?\.\(surface\.panelArt\);/);
  assert.match(worker, /surface\.logo\?\.close\(\);\s*closeArt\(surface\.panelArt\);\s*surfaces\.delete/);
  for (const file of ["studio-vu-panel.webp", "studio-vu-panel@2x.webp", "studio-vu-cap.webp"]) {
    const size = fs.statSync(path.join(root, "src/assets", file)).size;
    assert.ok(size > 10000 && size < 700000, `${file}: ${size} bytes`);
  }
});