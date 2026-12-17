const test = require("node:test");
const assert = require("node:assert/strict");
const { liquidAurora, createVisualizerScene, defaultSettings, layoutOf, load } = require("../../scripts/lib/sceneHarness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { AuroraMotion, auroraSize, auroraPalette } = liquidAurora;

test("Liquid Aurora is second in Light, persisted with its own validated controls", () => {
  const { VISUALIZER_MODES, normalizeVisualizerMode } = load("src/utils/visualizerMode.ts");
  assert.equal(VISUALIZER_MODES[9], "liquidAurora");
  assert.equal(new Set(VISUALIZER_MODES).size, VISUALIZER_MODES.length);
  for (const mode of VISUALIZER_MODES) assert.equal(normalizeVisualizerMode(mode), mode);
  assert.equal(normalizeVisualizerMode("unknown"), "waveform");
  const { store } = loadPlayerStore({ initialStorage: [
    ["auralis.visualizer.layout-v2", "1"], ["auralis.visualizer", "liquidAurora"],
    ["auralis.visual.settings", JSON.stringify({ auroraSpeed: 10, auroraCurl: "bad", auroraSpan: 0, lineWidth: 3 })]
  ] });
  assert.equal(store.getState().visualizer, "liquidAurora");
  const settings = store.getState().visualSettings;
  assert.deepEqual([settings.auroraSpeed, settings.auroraCurl, settings.auroraSpan], [3, 1, 0]);
  store.getState().setVisualSetting("auroraCurl", .55);
  assert.equal(store.getState().visualSettings.lineWidth, 3);
});

test("the render budget scales both axes and never upscales a small window", () => {
  for (const [scale, divisor, layers] of [[.65,3,4],[1,2,5],[1.25,1.5,6]]) {
    assert.deepEqual(auroraSize(3840,2160,scale), { width: 3840/divisor, height: 2160/divisor, layers });
    assert.deepEqual(auroraSize(800,400,scale), { width: 800, height: 400, layers });
    assert.equal(auroraSize(160,90,scale).width, 160);
  }
});

test("audio drives continuous motion independent of frame rate and speed changes", () => {
  const music = { low: .9, mid: .5, high: .3, beat: 1 };
  const run = fps => {
    const state = new AuroraMotion();
    for (let i=0; i<fps*4; i++) state.step(1/fps, true, 1, music, .2, .7);
    return state;
  };
  const drive = run(60);
  assert.ok(Math.abs(run(30).phase - run(144).phase) < .01);
  assert.ok(drive.drift > 0 && drive.bass > drive.mid && drive.mid > drive.high);
  const before = drive.phase;
  drive.step(1/60,true,2,music);
  assert.ok(drive.phase > before && drive.phase - before < .04);
  for (let i=0; i<240; i++) drive.step(1/60,false,1,music);
  assert.ok(drive.motion < .001 && drive.beat < .001 && drive.high < .001);
  drive.step(1/60,true,1,{ ...music, low: NaN },NaN,NaN);
  assert.ok(Number.isFinite(drive.phase));
});

test("theme palettes handle warm, cold and neutral accents", () => {
  const cyan = auroraPalette([56,211,225]), gold = auroraPalette([165,149,53]);
  assert.ok(cyan[2] > cyan[0] && cyan[8] > cyan[6] && cyan[8] > cyan[7]);
  assert.ok(gold[0] > gold[2] && gold[3] > gold[5]);
  const amber = auroraPalette([255,129,38]);
  assert.ok(amber[6] > amber[8] * 2, "the end of an amber flow stays warm");
  const ice = auroraPalette([164,226,255]);
  assert.ok(ice[8] > ice[6] * 2, "pale blue stays blue at default span");
  const grey = auroraPalette([120,120,120]);
  assert.equal(grey[0], grey[2]);
});

const options = { mode: "liquidAurora", accent: "#38d3e1", settings: defaultSettings, glowStrength: 1, playbackActive: true };
const frequency = new Uint8Array(256).fill(140);
const audio = { getFrequencyData: () => frequency, meters: () => ({ sampleRate: 48000 }) };
test("one fullscreen draw, smooth live recolour, pause, restore and disposal", () => {
  const events = new Map(), phases = [], colours = [];
  let deleted = 0, draws = 0;
  const gl = new Proxy({
    getUniformLocation: (_, name) => name,
    uniform4f: (name, phase) => { if (name === "uFlow") phases.push(phase); },
    uniform3fv: (name, c) => { if (name === "uA") colours.push(c[0]); },
    drawArrays: (_, first, count) => { assert.equal(count, 3); draws++; },
    deleteProgram: () => { deleted++; }
  }, { get: (target, key) => target[key] ?? (() => ({})) });
  const canvas = {
    getContext: kind => { assert.equal(kind, "webgl2"); return gl; },
    addEventListener: (key, fn) => events.set(key, fn),
    removeEventListener: key => events.delete(key)
  };
  const scene = createVisualizerScene(canvas, options);
  scene.resize(layoutOf(1440,900));
  scene.draw(1000,audio);
  assert.equal(draws,1);
  assert.equal(scene.update({ ...options, accent: "#a59535" }),true);
  scene.draw(1020,audio);
  assert.ok(colours[1] > colours[0] && colours[1] < auroraPalette([165,149,53])[0]);
  scene.draw(500000,audio);
  assert.ok(phases[2] - phases[1] < .1);
  events.get("webglcontextlost")({ preventDefault() {} });
  scene.draw(500050,audio);
  assert.equal(draws,3);
  events.get("webglcontextrestored")();
  scene.update({ ...options, playing:false });
  for (let i=1;i<=250;i++) scene.draw(500100+i*20,audio);
  assert.ok(scene.resting());
  const count = draws;
  scene.update(options);
  scene.draw(510000,audio);
  assert.equal(draws,count+1);
  scene.dispose();
  scene.dispose();
  assert.equal(deleted,1);
  assert.equal(events.size,0);
});

test("missing WebGL reports a recoverable failure", () => {
  const scene = createVisualizerScene({ getContext: () => null }, options);
  assert.match(scene.failure(), /webgl2/);
  assert.ok(scene.resting());
  scene.dispose();
});
