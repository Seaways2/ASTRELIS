// 2.18.40: pausing, the tuning sliders and theme colour changes reach the
// running visualizer scene in place. The galaxy keeps its angle, the stars
// their places and the beat tracker its history; only a new particle
// population builds a new scene, and that one continues from the old.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVisualizerScene, installCanvasGlobals, lightCanvas, layoutOf, song, smoothFrequencyFrame, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const baseOptions = mode => ({ mode, accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1 });

/** Draws `seconds` of the harness song at 60 FPS from `start` (ms); returns the next start time. */
function play(scene, seconds, start = 10000, frames = song()) {
  let smoothed;
  for (let index = 0; index < Math.round(seconds * 60); index++) {
    smoothed = smoothFrequencyFrame(frames(index / 60), smoothed, .76, smoothed ? 1000 / 60 : 0);
    const data = smoothed;
    scene.draw(start + index * 1000 / 60, { getFrequencyData: () => data, meters: () => ({ sampleRate: 48000 }) });
  }
  return start + Math.round(seconds * 60) * 1000 / 60;
}

function makeScene(options, carry) {
  installCanvasGlobals();
  const meter = { light: 0 };
  const scene = createVisualizerScene(lightCanvas(meter), options, undefined, carry);
  scene.resize(layoutOf(1280, 720));
  return { scene, meter };
}

test("pause, sliders, glow and colour reach every running scene in place", () => {
  for (const mode of ["waveform", "particles", "pulse", "spectrum", "mirror", "radial"]) {
    const options = baseOptions(mode);
    const { scene } = makeScene(options);
    play(scene, .5);
    const changes = [
      { playbackActive: false },
      { glowStrength: .4 },
      { accent: "#ff3366" },
      { interactive: true },
      { ink: true },
      { settings: { ...options.settings, sensitivity: 1.6, smoothing: .5, barOpacity: .7, lineWidth: 3, animationSpeed: 1.5, decaySpeed: .4, peakHoldMs: 200, flashStrength: 1.8, glintAmount: .3, accentShare: .4, pointerStrength: 2 } }
    ];
    for (const change of changes) assert.equal(scene.update({ ...options, ...change }), true, `${mode}: ${Object.keys(change)}`);
  }
});

test("only a new particle population needs a new scene", () => {
  const galaxy = baseOptions("waveform");
  assert.equal(makeScene(galaxy).scene.update({ ...galaxy, settings: { ...galaxy.settings, barCount: 60 } }), false);
  assert.equal(makeScene(galaxy).scene.update({ ...galaxy, settings: { ...galaxy.settings, lowPerformance: true } }), false);
  // Above the particle cap more bars change nothing in the particle scenes...
  assert.equal(makeScene(galaxy).scene.update({ ...galaxy, settings: { ...galaxy.settings, barCount: 140 } }), true);
  // ...and the bar spectra draw any bar count in place.
  const spectrum = baseOptions("spectrum");
  assert.equal(makeScene(spectrum).scene.update({ ...spectrum, settings: { ...spectrum.settings, barCount: 40 } }), true);
});

test("the galaxy keeps turning and the beat tracker keeps learning through a pause", () => {
  const options = baseOptions("waveform");
  const { scene } = makeScene(options);
  let clock = play(scene, 3);
  const before = scene.carry();
  assert.ok(before.galaxyLayerAngles[0] > .05, "the galaxy should have turned");
  scene.update({ ...options, playbackActive: false });
  scene.update({ ...options, playbackActive: true, settings: { ...options.settings, flashStrength: 1.5 } });
  clock = play(scene, .1, clock);
  const after = scene.carry();
  assert.equal(after.music, before.music, "the same beat tracker");
  for (let layer = 0; layer < 3; layer++) assert.ok(after.galaxyLayerAngles[layer] >= before.galaxyLayerAngles[layer], "no jump back to the start angle");
});

test("a rebuilt scene continues the motion and the beat history of the one it replaces", () => {
  const options = baseOptions("waveform");
  const { scene } = makeScene(options);
  play(scene, 3);
  const carry = scene.carry();
  const rebuilt = makeScene({ ...options, settings: { ...options.settings, barCount: 60 } }, carry).scene;
  const continued = rebuilt.carry();
  assert.deepEqual(continued.galaxyLayerAngles, carry.galaxyLayerAngles);
  assert.equal(continued.galaxyCorePhase, carry.galaxyCorePhase);
  assert.notEqual(continued.music, carry.music);
  assert.equal(continued.music.level, carry.music.level);
  assert.equal(continued.music.beatStrength, carry.music.beatStrength);
});

/** A context that records every colour string the scene paints with. */
function colourCanvas(seen) {
  const gradient = { addColorStop(_offset, colour) { seen.add(colour); } };
  const state = {};
  const context = new Proxy(state, {
    get: (target, key) => key in target ? target[key] : key === "createLinearGradient" || key === "createRadialGradient" ? () => gradient : () => undefined,
    set: (target, key, value) => { if ((key === "fillStyle" || key === "strokeStyle") && typeof value === "string") seen.add(value); target[key] = value; return true; }
  });
  return { width: 300, height: 150, getContext: () => context };
}

test("a theme colour change steps to the new colour over about a second", () => {
  for (const mode of ["waveform", "particles", "pulse"]) {
    installCanvasGlobals();
    let seen = new Set();
    const frames = [];
    const canvas = colourCanvas({ add: value => seen.add(value) });
    const options = baseOptions(mode);
    const scene = createVisualizerScene(canvas, options);
    scene.resize(layoutOf(1280, 720));
    let clock = play(scene, .5);
    scene.update({ ...options, accent: "#ff3366" });
    for (let index = 0; index < 90; index++) {
      seen = new Set();
      clock = play(scene, 1 / 60, clock);
      frames.push(seen);
    }
    // Fine enough steps to read as a fade (8 showed visible jumps), yet the
    // colour strings are not rebuilt on every frame of the 1.2 s (72 frames).
    const steps = new Set(frames.flatMap(colours => [...colours].filter(colour => /^rgb\(/.test(colour))));
    assert.ok(steps.size >= 16 && steps.size <= 24, `${mode}: ${steps.size} in-between colours`);
    assert.ok(!frames[0].has("#ff3366") && frames[0].has("#38d3e1"), `${mode}: the change must not jump at once`);
    assert.ok(frames.slice(-10).every(colours => colours.has("#ff3366")), `${mode}: the new colour should have arrived after 1.5 s`);
  }
});

test("the galaxy's arm textures cross-fade, so the light does not dip when the colour changes", () => {
  // A steady spectrum: no beats, so the light only moves if the textures do.
  const steady = Uint8Array.from({ length: 256 }, (_, index) => Math.max(0, 170 - index));
  const options = baseOptions("waveform");
  const { scene, meter } = makeScene(options);
  const lights = [];
  const frame = index => {
    meter.light = 0;
    scene.draw(10000 + index * 1000 / 60, { getFrequencyData: () => steady, meters: () => ({ sampleRate: 48000 }) });
    lights.push(meter.light);
  };
  for (let index = 0; index < 240; index++) frame(index);
  scene.update({ ...options, accent: "#ff3366" });
  for (let index = 240; index < 360; index++) frame(index);
  const steps = lights.slice(236, 360).map((light, index, all) => index ? Math.abs(light / all[index - 1] - 1) : 0);
  assert.ok(Math.max(...steps) < .05, `largest frame-to-frame light change ${Math.max(...steps).toFixed(3)}`);
});

test("the galaxy's arm textures cross-fade a little every frame, not in a few jumps", () => {
  installCanvasGlobals();
  const draws = [];
  const gradient = { addColorStop() {} };
  const context = new Proxy({}, {
    get: (target, key) => key in target ? target[key]
      : key === "drawImage" ? image => { draws.push({ image, alpha: target.globalAlpha ?? 1 }); }
      : key === "createLinearGradient" || key === "createRadialGradient" ? () => gradient
      : () => undefined,
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const options = baseOptions("waveform");
  const scene = createVisualizerScene({ width: 300, height: 150, getContext: () => context }, options);
  scene.resize(layoutOf(1280, 720));
  let clock = play(scene, .5);
  draws.length = 0;
  clock = play(scene, 1 / 60, clock);
  const oldLayers = new Set(draws.map(draw => draw.image));
  scene.update({ ...options, accent: "#ff3366" });
  // The new textures are drawn first, then the outgoing ones: their alphas give the mix.
  const mixes = [];
  for (let index = 0; index < 72; index++) {
    draws.length = 0;
    clock = play(scene, 1 / 60, clock);
    const outgoing = draws.findIndex((draw, at) => at > 0 && oldLayers.has(draw.image) && !oldLayers.has(draws[at - 1].image));
    if (outgoing < 0) break;
    const incoming = draws[outgoing - 1].alpha, fading = draws[outgoing].alpha;
    mixes.push(incoming / (incoming + fading));
  }
  assert.ok(mixes.length >= 60, `the cross-fade ran for ${mixes.length} frames`);
  const moves = mixes.slice(1).map((mix, index) => mix - mixes[index]);
  assert.ok(moves.every(move => move >= 0), "the mix only goes one way");
  assert.ok(moves.filter(move => move > 0).length >= moves.length - 2, "it moves on every frame");
  assert.ok(Math.max(...moves) < .04, `largest frame-to-frame mix change ${Math.max(...moves).toFixed(3)}`);
});

test("the page and the worker update the running scene and rebuild it only after a structural change has rested", () => {
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /else if \(surface\.scene\.update\(data\.options\)\) \{/);
  assert.match(worker, /surface\.rebuild = setTimeout\(\(\) => \{ if \(surfaces\.get\(id\) === surface\) buildScene\(surface, id\); \}, REBUILD_DELAY_MS\);/);
  // The old scene hands over its state, then frees what it holds (GL objects for Particle Bloom).
  // 2.20.37: the scene's rare events (a lost context, a quality step) go on to the log as notes.
  assert.match(worker, /const carried = previous\?\.carry\(\) \?\? \(inherit \? old\.scene\?\.carry\(\) : undefined\);\s*previous\?\.dispose\?\.\(\);\s*surface\.scene = createVisualizerScene\(surface\.canvas, surface\.options,\s*fps => scope\.postMessage\(\{ type: "fps", id, fps \}\), carried,\s*message => scope\.postMessage\(\{ type: "note", id, message \}\)\)/);
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /else if \(!this\.scene\?\.update\(options\)\) \{\s*const carried = this\.scene\?\.carry\(\);\s*this\.scene\?\.dispose\?\.\(\);\s*this\.scene = createVisualizerScene\(this\.canvas, options, fps => this\.onFps\?\.\(fps\), carried,\s*message => console\.warn\(`\[visualizer\] \$\{message\}`\)\);/);
  // Stopping (hidden, or between two configures) keeps the scene to continue from.
  const stop = host.slice(host.indexOf("  stop() {"), host.indexOf("  /** The pointer over the canvas"));
  assert.doesNotMatch(stop, /this\.scene = undefined/);
  // The galaxy's dust is seeded, so a rebake never moves a star.
  const scene = read("src/visualizers/visualizerScene.ts");
  const rebuild = scene.slice(scene.indexOf("const rebuildGalaxyLayers"), scene.indexOf("// Four-point glints"));
  assert.doesNotMatch(rebuild, /Math\.random/);
});
