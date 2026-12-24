// 2.18.40: after a pause the visualizer eases to a stop within about 1.5 s
// (at the playing frame rate), then rests: it stops drawing, and the page and
// the worker stop their frame loops, until playback resumes or the pointer,
// a resize or new options wake it. ECO comes to rest the same way.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVisualizerScene, installCanvasGlobals, layoutOf, song, smoothFrequencyFrame, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const options = (mode, extra = {}) => ({ mode, accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1, ...extra });

/** A scene on a context that only counts frames (clearRect starts every frame). */
function makeScene(sceneOptions) {
  installCanvasGlobals();
  const counter = { frames: 0 };
  const context = new Proxy({}, {
    get: (target, key) => key in target ? target[key]
      : key === "clearRect" ? () => { counter.frames++; }
      : key === "createLinearGradient" || key === "createRadialGradient" ? () => ({ addColorStop() {} })
      : () => undefined,
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const scene = createVisualizerScene({ width: 300, height: 150, getContext: () => context }, sceneOptions);
  scene.resize(layoutOf(1280, 720));
  return { scene, counter };
}

/** Calls draw() at 60 Hz for `seconds`: the song while `playing`, silence otherwise. Returns the next clock. */
function run(scene, seconds, start, playing = true) {
  const source = song();
  let smoothed;
  const silence = new Uint8Array(256);
  for (let index = 0; index < Math.round(seconds * 60); index++) {
    let data = silence;
    if (playing) {
      smoothed = smoothFrequencyFrame(source(index / 60), smoothed, .76, smoothed ? 1000 / 60 : 0);
      data = smoothed;
    }
    scene.draw(start + index * 1000 / 60, { getFrequencyData: () => data, meters: () => ({ sampleRate: 48000 }) });
  }
  return start + Math.round(seconds * 60) * 1000 / 60;
}

test("paused, the galaxy slows to a stop within about 1.5 s instead of freezing mid-turn", () => {
  const base = options("waveform");
  const { scene } = makeScene(base);
  let clock = run(scene, 3, 10000);
  const angle = () => scene.carry().galaxyLayerAngles[0];
  const before = angle();
  clock = run(scene, 1, clock);
  const playingRate = angle() - before;
  scene.update({ ...base, playbackActive: false });
  const paused = angle();
  clock = run(scene, .25, clock, false);
  assert.ok(angle() - paused > playingRate * .05, "it keeps turning for a moment");
  clock = run(scene, 1.25, clock, false);
  const settled = angle();
  clock = run(scene, 1, clock, false);
  assert.ok(angle() - settled < playingRate * .05, `after 1.5 s it has stopped (${(angle() - settled).toFixed(4)} vs ${playingRate.toFixed(4)})`);
  // ...and picks up again with the music.
  scene.update(base);
  const resumed = angle();
  run(scene, 1, clock);
  assert.ok(angle() - resumed > playingRate * .5, "turns again after play");
});

test("paused from playing, the ease-out keeps the playing frame rate", () => {
  const base = options("particles");
  const { scene, counter } = makeScene(base);
  let clock = run(scene, 1, 10000);
  scene.update({ ...base, playbackActive: false });
  counter.frames = 0;
  clock = run(scene, .5, clock, false);
  assert.ok(counter.frames >= 25, `${counter.frames} frames in the first half second`);
  // A scene that starts paused draws at the paused rate.
  const idle = makeScene(options("particles", { playbackActive: false }));
  run(idle.scene, .5, 10000, false);
  assert.ok(idle.counter.frames <= 10, `${idle.counter.frames} paused frames`);
});

test("every mode comes to rest after a pause and stops drawing until something wakes it", () => {
  for (const mode of ["waveform", "particles", "pulse", "spectrum", "mirror", "radial"]) {
    const base = options(mode);
    const { scene, counter } = makeScene(base);
    let clock = run(scene, 2, 10000);
    scene.update({ ...base, playbackActive: false });
    assert.equal(scene.resting(), false);
    let waited = 0;
    while (!scene.resting() && waited < 12) { clock = run(scene, .25, clock, false); waited += .25; }
    // The galaxy also lets a beat density wave that was running at the pause finish (up to ~4 s).
    const limit = mode === "waveform" ? 5.5 : ["particles", "pulse"].includes(mode) ? 3.5 : 8.5;
    assert.ok(scene.resting() && waited <= limit, `${mode}: rests after ${waited} s`);
    counter.frames = 0;
    clock = run(scene, 2, clock, false);
    assert.equal(counter.frames, 0, `${mode}: no frames at rest`);
    // A resize clears the canvas: the scene draws again, then rests again.
    scene.resize(layoutOf(1000, 600));
    assert.equal(scene.resting(), false);
    clock = run(scene, .5, clock, false);
    assert.ok(counter.frames > 0, `${mode}: redrawn after a resize`);
    // Playback wakes it for good.
    clock = run(scene, 3, clock, false);
    scene.update(base);
    counter.frames = 0;
    run(scene, 10, clock);
    assert.equal(scene.resting(), false, `${mode}: playing never rests`);
    assert.ok(counter.frames > 500, `${mode}: ${counter.frames} frames while playing`);
  }
});

test("ECO (drawn as paused) still plays on, and rests when the music stops; the pointer wakes a resting scene", () => {
  const eco = options("waveform", { playbackActive: false, playing: true, settings: { ...defaultSettings, lowPerformance: true } });
  const { scene } = makeScene(eco);
  let clock = run(scene, 6, 10000);
  assert.equal(scene.resting(), false, "ECO keeps drawing while the music plays");
  scene.update({ ...eco, playing: false });
  clock = run(scene, 4, clock, false);
  assert.equal(scene.resting(), true, "ECO rests once the music stops");

  const interactive = options("pulse", { interactive: true });
  const pointed = makeScene(interactive);
  clock = run(pointed.scene, 1, 10000);
  pointed.scene.update({ ...interactive, playbackActive: false });
  clock = run(pointed.scene, 4, clock, false);
  assert.equal(pointed.scene.resting(), true);
  pointed.scene.pointer({ x: .4, y: .5, inside: true, pressed: false, press: true });
  assert.equal(pointed.scene.resting(), false, "a press wakes it");
  pointed.counter.frames = 0;
  run(pointed.scene, 1, clock, false);
  assert.ok(pointed.counter.frames > 0, "and it draws the press");
});

test("a galaxy density wave running at the pause finishes before the scene rests, instead of freezing as a lit ring", () => {
  const scene = read("src/visualizers/visualizerScene.ts");
  assert.match(scene, /const still = [^;]*&& galaxyWaveProgress >= 1;/);
  // The wave never stops on its own speed (it does not follow the motion easing), so it always finishes.
  assert.match(scene, /galaxyWaveProgress \+= deltaSeconds \* \(\.24 \+ settings\.animationSpeed \* \.13\);/);
});

test("the worker skips resting scenes and tells the page; the page stops and restarts its loop", () => {
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /if \(!surface\.running \|\| surface\.resting\) continue;/);
  assert.match(worker, /if \(surface\.scene\?\.resting\(\)\) setResting\(surface, id, true\);/);
  assert.match(worker, /scope\.postMessage\(\{ type: "rest", id, resting \}\);/);
  for (const kind of ["configure", "layout", "lens", "pointer"])
    assert.match(worker, new RegExp(`case "${kind}":[\\s\\S]*?wakeSurface\\(surface, data\\.id\\);[\\s\\S]*?break;`), kind);
  assert.match(read("src/visualizers/visualizerProtocol.ts"), /\| \{ type: "rest"; id: number; resting: boolean \}/);
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /else if \(data\.type === "rest"\) restListeners\.get\(data\.id\)\?\.\(data\.resting\);/);
  assert.match(host, /if \(this\.scene\?\.resting\(\)\) this\.pauseTick\(\);/);
  assert.match(host, /if \(this\.stopped \|\| this\.disposed \|\| this\.frame\) return;/);
  const app = readAppSource();
  assert.match(app, /playbackActive=\{lowPerformanceMode \? false : playbackActive\}[^\n]*playing=\{playbackActive\}/);
  assert.match(read("src/visualizers/VisualizerCanvas.tsx"), /playing = playbackActive,/);
});
