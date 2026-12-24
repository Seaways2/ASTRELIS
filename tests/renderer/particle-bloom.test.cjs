// Particle Bloom (粒子星环), the WebGL2 mode: its music drive (frame-rate
// independent, one wave per beat, still when paused, never NaN), the point
// layout per quality level, the colours, the scene on a fake GL context (one
// point draw, the quality level's count, failure, lost context, rest,
// dispose), and the wiring: listed and named, picked before any 2D context,
// greyed without GPU acceleration, and a GL failure falling back to the bars.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { bloomDrive, particleBloom, color, createVisualizerScene, defaultSettings, layoutOf } = require("../../scripts/lib/sceneHarness.cjs");
const { readAppSource } = require("./helpers/appSource.cjs");
const { fakeWindow, mountHook } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const { createBloomDrive, stepBloomDrive, bloomSettled, bloomWave, BLOOM_BANDS } = bloomDrive;
const { bloomPoints, bloomPointCount, bloomColours, BLOOM_LAYER, BLOOM_COLUMNS } = particleBloom;

const quiet = { low: 0, mid: 0, high: 0, level: 0, beatHit: false, beatStrength: 0, leftRms: 0, rightRms: 0, playing: true };
/** A loud, fairly flat spectrum (256 web-scale bins). */
const loudFrame = () => Uint8Array.from({ length: 256 }, (_, i) => Math.max(0, 210 - i * .4));

test("the drive's envelopes do not depend on the frame rate", () => {
  const run = fps => {
    const drive = createBloomDrive();
    const data = loudFrame();
    for (let i = 0; i < 2 * fps; i++) stepBloomDrive(drive, data, 48000, { ...quiet, level: .8, low: .7, mid: .5, high: .4 }, 1 / fps);
    return drive;
  };
  const slow = run(30), fast = run(60), faster = run(144);
  for (const key of ["loud", "bass", "mid", "high", "motion"]) {
    assert.ok(Math.abs(slow[key] - fast[key]) < .02, `${key}: ${slow[key]} vs ${fast[key]}`);
    assert.ok(Math.abs(faster[key] - fast[key]) < .02, `${key}: ${faster[key]} vs ${fast[key]}`);
  }
  assert.ok(Math.abs(slow.spin - fast.spin) < .01, "the ring turns as far in the same time");
  const bandGap = Math.max(...Array.from(fast.bands, (v, i) => Math.abs(v - slow.bands[i])));
  assert.ok(bandGap < .05, `bands agree within ${bandGap}`);
  assert.ok(Math.max(...fast.bands) > .3, "a loud spectrum lifts the bands");
});

test("one beat makes one wave, which fades on its own", () => {
  const drive = createBloomDrive();
  stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, beatHit: true, beatStrength: .9 }, 1 / 60);
  assert.equal(drive.waveAge, 0);
  const first = bloomWave(drive);
  assert.ok(first > .8);
  let previous = first;
  for (let i = 0; i < 120; i++) {
    stepBloomDrive(drive, loudFrame(), 48000, quiet, 1 / 60);
    const now = bloomWave(drive);
    assert.ok(now <= previous + 1e-9, "the wave only fades between beats");
    previous = now;
  }
  assert.ok(previous < .01, "gone well within two seconds");
  // A weak beat still shows a little.
  stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, beatHit: true, beatStrength: .05 }, 1 / 60);
  assert.ok(bloomWave(drive) >= .29);
});

test("a pause lets everything fall still, and bad readings never stick", () => {
  const drive = createBloomDrive();
  for (let i = 0; i < 120; i++) stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, level: .9, low: .9, beatHit: i % 30 === 0, beatStrength: 1 }, 1 / 60);
  assert.equal(bloomSettled(drive), false);
  const spinAtPause = drive.spin;
  // The loudness falls with a 0.9 s time constant: from full to the settled threshold in about five seconds.
  for (let i = 0; i < 6 * 60; i++) stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, level: .9, playing: false }, 1 / 60);
  assert.equal(bloomSettled(drive), true, "paused: settled within six seconds (the scene rests by eight at the latest)");
  const settledSpin = drive.spin;
  stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, playing: false }, 1 / 60);
  assert.ok(Math.abs(drive.spin - settledSpin) < 1e-4, "and no longer turning");
  assert.ok(drive.spin !== spinAtPause, "it coasted to a stop rather than freezing");

  const broken = createBloomDrive();
  stepBloomDrive(broken, new Uint8Array(0), 48000, { low: NaN, mid: NaN, high: NaN, level: NaN, beatHit: true, beatStrength: NaN, leftRms: NaN, rightRms: 1, playing: true }, NaN);
  stepBloomDrive(broken, loudFrame(), 48000, { ...quiet, level: .5 }, 1 / 60);
  for (const key of ["loud", "bass", "mid", "high", "spin", "ripple", "roll", "motion", "waveStrength"]) assert.ok(Number.isFinite(broken[key]), `${key} stays a number`);
  assert.ok(Array.from(broken.bands).every(Number.isFinite));
});

test("the stereo balance leans the ring a little, towards the louder side", () => {
  const drive = createBloomDrive();
  for (let i = 0; i < 180; i++) stepBloomDrive(drive, loudFrame(), 48000, { ...quiet, leftRms: .05, rightRms: .3 }, 1 / 60);
  assert.ok(drive.roll > .03 && drive.roll <= .07, `roll ${drive.roll}`);
});

test("the points: each level lays out its own lattice, columns and dust", () => {
  for (const scale of [.65, 1, 1.25]) {
    const count = bloomPointCount(scale);
    const points = bloomPoints(count);
    assert.equal(points.length, count * 5);
    const layers = new Map();
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 5; k++) assert.ok(Number.isFinite(points[i * 5 + k]));
      const layer = points[i * 5 + 4];
      layers.set(layer, (layers.get(layer) || 0) + 1);
    }
    const share = layer => (layers.get(layer) || 0) / count;
    assert.ok(share(BLOOM_LAYER.strand) > .45 && share(BLOOM_LAYER.strand) < .55, `strands ${share(BLOOM_LAYER.strand)}`);
    assert.ok(share(BLOOM_LAYER.column) > .12 && share(BLOOM_LAYER.column) < .18, `columns ${share(BLOOM_LAYER.column)}`);
    assert.ok(share(BLOOM_LAYER.ripple) > .03 && share(BLOOM_LAYER.ripple) < .07);
    assert.ok(share(BLOOM_LAYER.dust) > .2);
    assert.ok((layers.get(BLOOM_LAYER.mote) || 0) <= 36, "only a few out-of-focus lights");
  }
  assert.deepEqual([bloomPointCount(.65), bloomPointCount(1), bloomPointCount(1.25)], [20000, 40000, 60000]);
  assert.deepEqual(bloomPoints(5000), bloomPoints(5000), "a fixed seed: the same picture every run");

  // Every column slot has a full stack of dots from the ring (0) to its top (1).
  const points = bloomPoints(40000);
  const slots = new Map();
  for (let i = 0; i < 40000; i++) {
    if (points[i * 5 + 4] !== BLOOM_LAYER.column) continue;
    const slot = Math.round(points[i * 5] / (Math.PI * 2) * BLOOM_COLUMNS - .5);
    const stack = slots.get(slot) || [];
    stack.push(points[i * 5 + 1]);
    slots.set(slot, stack);
  }
  assert.equal(slots.size, BLOOM_COLUMNS);
  for (const stack of slots.values()) {
    assert.equal(Math.min(...stack), 0);
    assert.ok(Math.abs(Math.max(...stack) - 1) < 1e-6);
  }
});

test("all three stops follow the accent, including cover gold and neutral greys", () => {
  const hueOf = linear => color.oklchOfRgb(linear.map(v => Math.round(255 * v ** (1 / 2.2))))[2];
  const gap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  for (const rgb of [[56, 211, 225], [255, 92, 200], [143, 117, 255], [165, 149, 53], [34, 207, 130], [255, 54, 73], [56, 138, 255]]) {
    const hue = color.oklchOfRgb(rgb)[2];
    const stops = bloomColours(rgb);
    assert.ok(gap(hueOf(stops[0]), hue) < 6);
    for (const c of stops) {
      assert.ok(c.every(v => v >= 0 && v <= 1));
      assert.ok(gap(hueOf(c), hue) < 36, "the whole palette stays near the accent");
    }
  }
  for (const [r, g, b] of bloomColours([165, 149, 53])) assert.ok(r > b && g > b);
  for (const [r, g, b] of bloomColours([128, 128, 128])) assert.ok(r === g && g === b);
});

/** A WebGL2 context that draws nothing and remembers the calls that matter. */
function fakeGl(log, overrides = {}) {
  const constants = new Map();
  const constant = name => { if (!constants.has(name)) constants.set(name, 0x1000 + constants.size); return constants.get(name); };
  const methods = {
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE"),
    isContextLost: () => false,
    getParameter: () => new Float32Array([1, 64]),
    getExtension: name => name === "EXT_color_buffer_float" ? {} : null,
    drawArrays: (mode, first, count) => log.draws.push({ points: mode === constant("POINTS"), count }),
    bufferData: (target, data) => log.uploads.push(data.length / 5),
    deleteProgram: () => { log.deleted++; },
    ...overrides
  };
  return new Proxy({}, {
    get: (target, key) => typeof key === "string" && /^[A-Z0-9_]+$/.test(key) ? constant(key)
      : methods[key] || (() => ({}))
  });
}
function glCanvas(log, gl) {
  const listeners = {};
  return {
    width: 300, height: 150, listeners,
    getContext: kind => { log.contexts.push(kind); return kind === "webgl2" ? gl : null; },
    addEventListener: (type, listener) => { listeners[type] = listener; }
  };
}
const newLog = () => ({ draws: [], uploads: [], contexts: [], deleted: 0 });
const audio = { getFrequencyData: loudFrame, meters: () => ({ sampleRate: 48000, leftRms: .2, rightRms: .2 }) };
const optionsOf = (extra = {}) => ({ mode: "particleBloom", accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, playing: true,
  backgroundBrightness: 1, backgroundOpacity: 1, ...extra });
const frames = (scene, from, count, step = 1000 / 60) => { let now = from; for (let i = 0; i < count; i++) { now += step; scene.draw(now, audio); } return now; };

test("changing the accent replaces the GL palette without rebuilding particles", () => {
  const log = newLog();
  const sent = [];
  const gl = fakeGl(log, { uniform3fv: (_, value) => sent.push([...value]) });
  const scene = createVisualizerScene(glCanvas(log, gl), optionsOf());
  scene.resize(layoutOf(800, 450));
  frames(scene, 1000, 2);
  assert.deepEqual(sent.slice(-3), bloomColours([56, 211, 225]));
  assert.equal(scene.update(optionsOf({ accent: "#a59535" })), true);
  frames(scene, 1100, 2);
  const midway = sent.slice(-3);
  assert.notDeepEqual(midway, bloomColours([56, 211, 225]));
  assert.notDeepEqual(midway, bloomColours([165, 149, 53]));
  frames(scene, 1150, 36);
  assert.deepEqual(sent.slice(-3), bloomColours([165, 149, 53]));
  assert.deepEqual(log.uploads, [40000]);
  scene.dispose();
});

test("on a GL context: one point draw a frame, with the quality level's points", () => {
  const log = newLog();
  const canvas = glCanvas(log, fakeGl(log));
  const scene = createVisualizerScene(canvas, optionsOf());
  assert.deepEqual(log.contexts, ["webgl2"], "never a 2D context");
  assert.equal(scene.failure(), undefined);
  scene.resize(layoutOf(1200, 700));
  frames(scene, 1000, 10);
  const pointDraws = log.draws.filter(draw => draw.points);
  assert.ok(pointDraws.length >= 9);
  assert.ok(pointDraws.every(draw => draw.count === 40000));
  assert.equal(log.draws.filter(draw => !draw.points).length, pointDraws.length * 6, "downsample, two separable blurs (four passes) and the composite");
  assert.deepEqual(log.uploads, [40000]);

  // A lower quality level is a new layout of fewer points, not the first 20 000 of the old one.
  assert.equal(scene.update(optionsOf({ budget: { maxBackingRatio: 1.25, maxBackingPixels: 3e6, particleScale: .65, glintScale: 1 } })), true);
  log.draws.length = 0;
  frames(scene, 2000, 3);
  assert.ok(log.draws.filter(draw => draw.points).every(draw => draw.count === 20000));
  assert.deepEqual(log.uploads, [40000, 20000]);
});

test("without WebGL2, or when a shader will not build, the scene says why and draws nothing", () => {
  const log = newLog();
  const canvas = glCanvas(log, null);
  const scene = createVisualizerScene(canvas, optionsOf());
  assert.equal(scene.failure(), "webgl2 unavailable");
  assert.equal(scene.resting(), true, "a failed scene asks for no frames");
  scene.resize(layoutOf(800, 450));
  frames(scene, 1000, 5);
  assert.equal(log.draws.length, 0);
  assert.ok(!log.contexts.includes("2d"));

  const broken = newLog();
  const brokenScene = createVisualizerScene(glCanvas(broken, fakeGl(broken, {
    getShaderParameter: () => false, getShaderInfoLog: () => "ERROR: 0:12: syntax error"
  })), optionsOf());
  assert.match(brokenScene.failure(), /syntax error/);
});

test("a lost context pauses drawing; a restored one builds everything again", () => {
  const log = newLog();
  const canvas = glCanvas(log, fakeGl(log));
  const scene = createVisualizerScene(canvas, optionsOf());
  scene.resize(layoutOf(1000, 600));
  frames(scene, 1000, 3);
  let prevented = false;
  canvas.listeners.webglcontextlost({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true, "asks for the context back");
  log.draws.length = 0;
  frames(scene, 2000, 5);
  assert.equal(log.draws.length, 0);
  canvas.listeners.webglcontextrestored({});
  scene.resize(layoutOf(1000, 600));
  frames(scene, 3000, 5);
  assert.ok(log.draws.some(draw => draw.points));
  assert.equal(scene.failure(), undefined);
});

test("paused, the scene rests once the ring is still; dispose frees the GL objects once", () => {
  const log = newLog();
  const canvas = glCanvas(log, fakeGl(log));
  const scene = createVisualizerScene(canvas, optionsOf());
  scene.resize(layoutOf(1000, 600));
  frames(scene, 1000, 60);
  assert.equal(scene.resting(), false);
  scene.update(optionsOf({ playing: false }));
  frames(scene, 2000, 9 * 60);
  assert.equal(scene.resting(), true);
  log.draws.length = 0;
  frames(scene, 20000, 5);
  assert.equal(log.draws.length, 0, "no frames while resting");
  scene.wake();
  frames(scene, 30000, 2);
  assert.ok(log.draws.length > 0);
  scene.dispose();
  const deleted = log.deleted;
  assert.equal(deleted, 4, "points, downsample, blur and composite programs");
  scene.dispose();
  assert.equal(log.deleted, deleted);
  log.draws.length = 0;
  frames(scene, 40000, 3);
  assert.equal(log.draws.length, 0);
});

test("wiring: the mode is listed, named in three languages and drawn by its own scene", () => {
  assert.match(read("src/types/audio.ts"), /"particleBloom"/);
  assert.match(read("src/utils/visualizerMode.ts"), /"particleBloom"/);
  const harness = require("../../scripts/lib/sceneHarness.cjs");
  const registry = harness.load("src/utils/visualizerMode.ts");
  const shell = harness.load("src/app/appShell.ts",()=>registry);
  assert.deepEqual(shell.modes.find(m=>m.id==="particleBloom"),{id:"particleBloom",key:"mode.particleBloom"});
  const i18n = read("src/i18n/appearance/visualizer.ts");
  for (const key of ["mode.particleBloom", "visual.glUnavailable", "visual.glFailed"]) {
    assert.equal(i18n.split(`"${key}"`).length - 1, 3, `${key} in zh, en and ja`);
  }
  assert.match(i18n, /粒子星环/);
  const scene = read("src/visualizers/visualizerScene.ts");
  const glModes = harness.load("src/visualizers/visualizerScene.ts").GL_VISUALIZER_MODES;
  assert.deepEqual(glModes, ["particleBloom","liquidAurora","cymatics","ferrofluid","floatingFerrofluid","auroraMountains","luminousBloom","particleTunnel","nebulaStorm","pulsar"]);
  assert.match(scene, /mode === "particleBloom"\) \{\s*return createParticleBloomScene\(canvas, initialOptions/);
  assert.ok(scene.indexOf("createParticleBloomScene(canvas") < scene.indexOf("getContext(\"2d\""), "picked before any 2D context");
});

test("wiring: a GL failure reaches the page once and the bars stand in", () => {
  const worker = read("src/workers/visualizer.worker.ts");
  assert.match(worker, /type: "failed"/);
  assert.match(worker, /previous\?\.dispose\?\.\(\)/, "a replaced scene frees its GL objects");
  assert.match(worker, /surface\.scene\?\.dispose\?\.\(\)/, "and so does a detached one");
  assert.match(read("src/visualizers/visualizerProtocol.ts"), /type: "failed"; id: number; reason: string/);
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /onFailed\?/);
  assert.match(host, /scene\.failure\?\.\(\)/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /FALLBACK_MODE[^=]*= "spectrum"/);
  assert.match(canvas, /failedMode === mode \? FALLBACK_MODE : mode/);
  const app = readAppSource();
  assert.match(app, /glVisualsAvailable = state\.uiSettings\.gpuAccelerationEnabled && !lowPerformanceMode && gpuCapabilities\.webgl2/);
  assert.match(app, /<VisualizerCanvas mode=\{displayedVisualizer\} onFallback=\{showGlFallbackNote\}/);
  assert.match(app, /visual-mode-\$\{displayedVisualizer\}/);
  const picker = read("src/app/VisualizerPicker.tsx");
  assert.match(app, /<VisualizerPicker mode=\{displayedVisualizer\} glAvailable=\{glVisualsAvailable\}/);
  assert.match(picker, /!glAvailable && GL_VISUALIZER_MODES\.includes\(id\)/);
  assert.match(picker, /disabled=\{glOff\}/);
  // The wheel skips it too: from the mode before it on to the one after it.
  const wheel = (visualizer, glVisualsAvailable) => {
    const chosen = [];
    mountHook({ file: "src/hooks/useVisualizerWheel", globals: { window: fakeWindow(), WheelEvent: { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 }, performance: { now: () => 1e6 } }, stubs: {
      "lucide-react": {}, "src/utils/visualizerMode": { VISUALIZER_MODES: ["spectrum", "particleBloom", "waveform"] }, "src/visualizers/visualizerScene": { GL_VISUALIZER_MODES: ["particleBloom"] }
    } }, { visualizer, setVisualizer: mode => chosen.push(mode), uiSettings: { visualTransition: "fade" } }, glVisualsAvailable)
      .result.handleVisualizerWheel({ deltaY: 100, deltaX: 0, deltaMode: 0, target: { closest: () => null }, preventDefault() {} });
    return chosen;
  };
  assert.deepEqual(wheel("spectrum", true), ["particleBloom"]);
  assert.deepEqual(wheel("spectrum", false), ["waveform"]);
  assert.match(app, /t\("visual\.glFailed"\)/);
});

test("flower interleaves occlusion and particle layers, reuses bloom buffers and releases them", () => {
  for (const hdr of [true,false]) {
    const log=newLog(), order=[];
    let allocated=0, released=0;
    const gl=fakeGl(log,{
      getError:()=>gl.NO_ERROR,
      getExtension:()=>hdr?{}:null,
      createFramebuffer:()=>({id:++allocated}),
      deleteFramebuffer:()=>released++,
      drawArraysInstanced:()=>order.push("veil"),
      drawArrays:(kind,first,count)=>order.push(kind===gl.POINTS?count:"pass")
    });
    const canvas=glCanvas(log,gl);
    const scene=createVisualizerScene(canvas,optionsOf({mode:"luminousBloom"}));
    scene.resize(layoutOf(920,520));
    frames(scene,1000,1);
    assert.equal(scene.failure(),undefined);
    const blade=["veil",10500];
    assert.deepEqual(order,[10500,...Array(5).fill(blade).flat(),3600,
      ...Array(3).fill(blade).flat(),1900,...Array(6).fill("pass")]);
    frames(scene,1060,4);
    assert.equal(allocated,3);
    assert.equal(released,0);
    scene.resize(layoutOf(1280,720));
    frames(scene,1200,1);
    assert.equal(released,3);
    scene.dispose();scene.dispose();
    assert.equal(allocated,6);
    assert.equal(released,allocated);
    assert.equal(log.deleted,5);
  }
});

test("nebula draws near stars after the absorbing clouds, and restores both programs",()=>{
  const log=newLog();
  const gl=fakeGl(log,{getError:()=>gl.NO_ERROR});
  const canvas=glCanvas(log,gl);
  const scene=createVisualizerScene(canvas,optionsOf({mode:"nebulaStorm"}));
  scene.resize(layoutOf(960,540));
  frames(scene,1000,1);
  assert.deepEqual(log.draws.map(d=>d.count),[7400,3,550]);
  canvas.listeners.webglcontextlost({preventDefault(){}});
  frames(scene,1200,2);
  assert.equal(log.draws.length,3);
  canvas.listeners.webglcontextrestored();
  scene.update(optionsOf({mode:"nebulaStorm",settings:{...defaultSettings,lowPerformance:true}}));
  frames(scene,1400,1);
  assert.deepEqual(log.draws.slice(-3).map(d=>d.count),[2900,3,210]);
  scene.dispose();
  assert.equal(log.deleted,2);
});
