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
    lineTo: (x, y) => { if (y < 0) log.tips.push([x, y]); },
    arc: (...args) => log.arcs.push(args),
    rotate: angle => log.rotations.push(angle),
    translate: (x, y) => log.origins.push([x, y]),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({ setTransform() {} }),
    createImageData: imageData,
    getImageData: (x, y, width, height) => imageData(width, height),
    measureText: text => ({ width: String(text).length * 6 }),
    fillText: text => log.text.push(String(text)),
    drawImage: (image, ...args) => {
      log.images++;
      if (image?.art) log.art.push(image.art);
      if (image?.art === "panel") log.panels.push(args);
    }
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
const newLog = () => ({ panels: [], text: [], images: 0, contexts: [], art: [], arcs: [], tips: [], rotations: [], origins: [] });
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
  const harness = require("../../scripts/lib/sceneHarness.cjs");
  const registry = harness.load("src/utils/visualizerMode.ts");
  const shell = harness.load("src/app/appShell.ts",()=>registry);
  assert.deepEqual(shell.modes.find(m=>m.id==="studioVu"),{id:"studioVu",key:"mode.studioVu"});
  const { appearanceVisualizerMessages } = load("src/i18n/appearance/visualizer.ts");
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    for (const key of ["mode.studioVu", "visual.vuReference", "visual.vuReferenceHint"]) assert.ok(appearanceVisualizerMessages[language][key], `${language} ${key}`);
  }
  assert.equal(appearanceVisualizerMessages["zh-CN"]["mode.studioVu"], "录音室双表");
  // The light theme inverts the other visualizers into ink; not the hardware panel.
  assert.match(read("src/styles/workspace-modules.css"), /\.visualizer-transition-layer:not\(\.visual-mode-studioVu\):not\(\.visual-mode-liquidAurora\) \.visualizer-canvas:not\(\[data-aurora="true"\]\) \{\s*filter: invert\(1\)/);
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
  const painter = load("src/visualizers/scenes/studioVu.ts", name => ({ "../vuBallistics": ballistics, "../../utils/color": load("src/utils/color.ts") })[name]);
  const { createStudioVuScene } = load("src/visualizers/scenes/studioVuScene.ts", name => ({
    "../physical/materials":load("src/visualizers/physical/materials.ts"),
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
  assert.ok(host.includes("physicalModes.includes(options.mode)"));
  assert.ok(host.includes('options.mode === "studioVu" ? this.requestPanelArt()'));
  assert.ok(!host.includes("physical-parts.webp"), "MS-03 no longer loads the stretched parts sheet");
  assert.ok(host.includes('this.post({ type: "logo", id: this.id, image: bitmap, finishes }, transfer)'));
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /case "logo":\s*surface\.logo\?\.close\(\);/);
  assert.match(worker, /surface\.scene\.setLogo\?\.\(surface\.logo, surface\.finishes\);/);
  assert.match(worker, /surface\.lens\?\.close\(\);\s*surface\.logo\?\.close\(\);\s*surface\.finishes\?\.close\(\);\s*closeArt\(surface\.panelArt\);\s*surfaces\.delete/);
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
test("VU panel preserves its native aspect and centres inside the cabinet after texture arrival", () => {
  for (const [width,height] of [[410,360],[1696,594],[2020,1111]]) {
    const log = newLog(), scene = createVisualizerScene(fakeCanvas(log),options());
    const start = layers.length;
    scene.resize(layoutOf(width,height));
    scene.setPanelArt({ panel: { art: "panel", width:3072, height:2048 } });
    scene.draw(1000,audioOf({leftRms:.25,rightRms:.1}));
    scene.setLogo(undefined,{ width:2048,height:1024 });
    scene.draw(1200,audioOf({leftRms:.25,rightRms:.1}));
    const panels = layers.slice(start).flatMap(l=>l.panels);
    assert.ok(panels.length);
    const [x,y,w,h] = panels[0];
    for (const panel of panels) assert.deepEqual(panel,panels[0]);
    const k = Math.min(width/1250,height/764);
    assert.ok(Math.abs(w-1.5*h)<=1.5);
    assert.ok(Math.abs(x+w/2-570*k)<=1.5);
    assert.ok(Math.abs(y+h/2-297.5*k)<=1.5);
    scene.dispose?.();
  }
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
  assert.match(worker, /surface\.logo\?\.close\(\);\s*surface\.finishes\?\.close\(\);\s*closeArt\(surface\.panelArt\);\s*surfaces\.delete/);
  for (const file of ["studio-vu-panel.webp", "studio-vu-panel@2x.webp", "studio-vu-cap.webp"]) {
    const size = fs.statSync(path.join(root, "src/assets", file)).size;
    assert.ok(size > 10000 && size < 700000, `${file}: ${size} bytes`);
  }
});
test("the LEDs keep the accent's perceived hue: Neon Purple stays purple instead of turning blue", () => {
  const color = load("src/utils/color.ts");
  const { ledColour } = load("src/visualizers/scenes/studioVu.ts", name => ({ "../vuBallistics": load("src/visualizers/vuBallistics.ts"), "../../utils/color": color })[name]);
  const rgbOf = text => text.match(/\d+/g).slice(0, 3).map(Number);
  for (const accent of ["#8f75ff", "#39d9e9", "#45e397", "#4f8fe8"]) {
    const [, , hue] = color.toOklch(accent);
    for (const lightness of [.45, .6, .72, .86]) {
      const [, chroma, ledHue] = color.oklchOfRgb(rgbOf(ledColour(color.parseColor(accent), lightness)));
      const distance = Math.abs(((ledHue - hue + 540) % 360) - 180);
      assert.ok(distance < 4, `${accent} at L ${lightness}: hue ${ledHue.toFixed(1)} vs ${hue.toFixed(1)}`);
      assert.ok(chroma > (lightness > .8 ? .04 : .06), `${accent} at L ${lightness} still a colour`);
    }
  }
  // The deep rows of purple were HSL hue 251° at 82% saturation, i.e. indigo blue; now red stays well above green.
  const [r, g, b] = rgbOf(ledColour([143, 117, 255], .45));
  assert.ok(r > g * 1.6 && b > r, `purple row: ${r},${g},${b}`);
  // A grey accent keeps the analyser neutral.
  assert.ok(color.oklchOfRgb(rgbOf(ledColour([128, 128, 128], .6)))[1] < .01);
});

test("the LED grid lies on whole device pixels and lights whole segments", () => {
  const rects = [], copies = [];
  const record = (log, into) => new Proxy({}, {
    get: (target, key) => key in target ? target[key] : ({
      createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
      createPattern: () => ({ setTransform() {} }), measureText: () => ({ width: 10 }),
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
      rect: (...args) => into?.rects.push(args),
      drawImage: (...args) => { if (args.length === 9) into?.copies.push(args); }
    })[key] || (() => undefined),
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const { createStudioVuPainter } = load("src/visualizers/scenes/studioVu.ts", name => ({ "../vuBallistics": load("src/visualizers/vuBallistics.ts"), "../../utils/color": load("src/utils/color.ts") })[name]);
  const painter = createStudioVuPainter((width, height) => ({ width, height, getContext: () => record() }));
  // An awkward size at 2.25×, so none of the proportions land on whole pixels by themselves.
  painter.resize(1733, 1157, 2.25);
  painter.setArt({ panel: { width: 3072, height: 2048 } });
  const bars = Array.from({ length: 64 }, (_, i) => (i * .137) % 1);
  painter.setLook({ bandHz: [] });
  painter.paint(record(undefined, { rects, copies }), { left: .5, right: .5, available: true, bars, peaks: bars.map(v => Math.min(1, v + .1)) });
  assert.ok(rects.length > 64, "tips and peak marks were drawn");
  for (const args of rects) assert.ok(args.every(Number.isInteger), `rect ${args.join(",")}`);
  assert.ok(copies.length > 32, "one lit slice per band");
  for (const args of copies.filter(args => args[0] && args[0].width !== undefined)) assert.ok(args.slice(1).every(Number.isInteger), `copy ${args.slice(1).join(",")}`);
});

test("the pivot sits below the face while the painted cap stays on the lower bezel", () => {
  const studioVu = read("src/visualizers/scenes/studioVu.ts");
  assert.match(studioVu, /export const ART_PIVOT_Y = 1\.32;/);
  assert.match(studioVu, /pivotY: rect\.y \+ rect\.h \* ART_PIVOT_Y/);
  assert.match(studioVu, /const capX = meter\.pivotX, capY = meter\.y \+ meter\.h;/);
});

test("the rigid VU needle reaches the scale throughout its sweep, including 0 and +3", () => {
  const log = newLog();
  const scene = createVisualizerScene(fakeCanvas(log), options());
  scene.resize(layoutOf(1070, 706));
  const firstLayer = layers.length;
  scene.setPanelArt({ panel: { art: "panel", width: 3072, height: 2048 }, cap: { art: "cap", width: 512, height: 256 } });
  const audio = audioOf({ leftRms: 10 ** (-12 / 20), rightRms: 10 ** (-9 / 20) });
  for (let i = 0; i < 120; i++) scene.draw(1000 + i * 20, audio);
  const scales = layers.slice(firstLayer).flatMap(layer => layer.arcs).filter(a => a[2] > 150 && a[3] < -Math.PI / 2 + 1 && a[4] < 0).slice(-4);
  assert.equal(scales.length, 4);
  for (const channel of [0, 1]) {
    const [cx, cy, radius, start] = scales[2 * channel];
    const end = scales[2 * channel + 1][4];
    const riseOverWidth = (1 + Math.sin(start)) / (Math.cos(end) - Math.cos(start));
    assert.ok(riseOverWidth > .09 && riseOverWidth < .115, "wide, shallow printed scale");
    const mark = channel ? end : scales[0][4];
    const [px, py] = log.origins.at(-4 + 2 * channel);
    const reach = -log.tips.at(-1)[1];
    const faceHeight = radius / 1.76;
    const bottom = cy - radius + .64 * faceHeight;
    assert.ok(py > bottom + .3 * faceHeight && py < bottom + .34 * faceHeight);
    for (let i = 0; i <= 100; i++) {
      const a = start + (end - start) * i / 100;
      const distance = Math.hypot(cx + radius * Math.cos(a) - px, py - cy - radius * Math.sin(a));
      assert.ok(reach >= distance && reach - distance < faceHeight * .13, "tip reaches the scale without covering numbers");
    }
    const expected = Math.atan2(cx + radius * Math.cos(mark) - px, py - cy - radius * Math.sin(mark));
    assert.ok(Math.abs(log.rotations.at(-4 + 2 * channel) - expected) < .001);
  }
  const fullScale = log.rotations.at(-1);
  const overload = audioOf({ leftRms: 1, rightRms: 1 });
  for (let i = 0; i < 60; i++) scene.draw(3400 + i * 20, overload);
  assert.ok(log.tips.length > 100);
  assert.equal(new Set(log.tips.map(([, y]) => y)).size, 1, "the needle never stretches between rest and overload");
  const extra = log.rotations.at(-1) - fullScale;
  assert.ok(extra > 0 && extra < .03, "the overloaded needle stays close to the red endpoint");
});
