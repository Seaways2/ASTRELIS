// 2.18.40: calm visuals. With the system's reduce-motion setting or the app's
// animations switch off (in OBS mode only the switch counts), the beat flashes
// are softer and slower, the black hole sends no shockwaves, the galaxy no
// density waves, and everything moves at half speed. The running scene switches
// in place (VisualizerScene.update).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVisualizerScene, installCanvasGlobals, layoutOf, lightCanvas, song, smoothFrequencyFrame, defaultSettings, load, MusicDynamics } = require("../../scripts/lib/sceneHarness.cjs");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const { visualizerCalm } = load("src/visualizers/visualizerCalm.ts", () => ({ useEffect() {}, useState: value => [value, () => {}] }));
const spread = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * .95)] - sorted[Math.floor(sorted.length * .05)];
};

/** Runs a scene over the test song at 60 FPS; `calmAt(seconds)` says whether it is calm at that moment. */
function run(mode, { seconds = 12, calmAt = () => false } = {}) {
  installCanvasGlobals();
  const meter = { light: 0 };
  const optionsAt = calm => ({ mode, accent: "#38d3e1", settings: { ...defaultSettings }, glowStrength: 1, playbackActive: true, backgroundBrightness: 1, backgroundOpacity: 1, calm });
  let calm = calmAt(0);
  const scene = createVisualizerScene(lightCanvas(meter), optionsAt(calm));
  scene.resize(layoutOf(1600, 900));
  const source = song();
  const lights = [];
  let smoothed;
  for (let index = 0; index < seconds * 60; index++) {
    const next = calmAt(index / 60);
    if (next !== calm) { calm = next; assert.equal(scene.update(optionsAt(calm)), true, "calm switches in place"); }
    smoothed = smoothFrequencyFrame(source(index / 60), smoothed, defaultSettings.smoothing, smoothed ? 1000 / 60 : 0);
    const data = smoothed;
    meter.light = 0;
    scene.draw(10000 + index * 1000 / 60, { getFrequencyData: () => data, meters: () => ({ sampleRate: 48000 }) });
    lights.push(meter.light);
  }
  return { lights, scene };
}

test("calm follows reduced motion and the animations switch; in OBS mode only the switch", () => {
  assert.equal(visualizerCalm(true, false, false), false);
  assert.equal(visualizerCalm(false, false, false), true);
  assert.equal(visualizerCalm(true, true, false), true);
  assert.equal(visualizerCalm(true, true, true), false, "OBS ignores the system setting");
  assert.equal(visualizerCalm(false, false, true), true, "OBS still follows the app switch");
});

test("calm softens the beat swing in the galaxy, the starfield and the black hole", () => {
  for (const mode of ["waveform", "particles", "pulse"]) {
    const normal = spread(run(mode).lights.slice(120));
    const calm = spread(run(mode, { calmAt: () => true }).lights.slice(120));
    assert.ok(calm < normal * .8, `${mode}: swing ${calm.toFixed(0)} vs ${normal.toFixed(0)}`);
  }
});

test("calm turns the galaxy at half speed, and switching back and forth does not compound it", () => {
  const turned = calmAt => run("waveform", { seconds: 6, calmAt }).scene.carry().galaxyLayerAngles[0];
  const start = run("waveform", { seconds: 0 }).scene.carry().galaxyLayerAngles[0];
  const normal = turned(() => false) - start;
  const calm = turned(() => true) - start;
  assert.ok(calm > normal * .35 && calm < normal * .65, `calm ${calm.toFixed(3)} vs ${normal.toFixed(3)}`);
  // On, off, on again: the speed is scaled from the slider value every time, never from an already calmed one.
  const toggled = turned(seconds => seconds < 1 || (seconds >= 2 && seconds < 3) || seconds >= 4) - start;
  assert.ok(toggled > calm * .9, `toggled ${toggled.toFixed(3)} vs calm ${calm.toFixed(3)}`);
});

test("calm: no shockwaves and no density waves are launched, the beat envelope rises and fades slower", () => {
  const scene = read("src/visualizers/visualizerScene.ts");
  assert.match(scene, /if \(!calm && !pulseShockwaves\.some\(\(wave\) => wave\.progress < 1\)\)/);
  assert.match(scene, /if \(!calm && !pulseShockwaves\.some\(wave => wave\.progress < \.3\)\)/);
  assert.match(scene, /if \(!calm\) \{\s*(\/\/[^\n]*\s*)?if \(music\.beatHit && galaxyWaveProgress >= 1\) galaxyWaveProgress = 0;/);
  // The pointer stays live with only the animations switch off: a press sends
  // no galaxy density wave, and a held press only nudges the starfield.
  assert.match(scene, /for \(const press of calm \? \[\] : presses\) \{\s*galaxyPressWaves\.push/);
  assert.match(scene, /const warp = pointerHold \* \(calm \? \.3 : 1\);/);
  assert.match(scene, /flashGain = Math\.min\(CALM_FLASH_GAIN, flashGain\);/);
  // The envelope after one kick: calm stays lower at first and lingers a little longer.
  const envelope = calm => {
    const music = new MusicDynamics({ sensitivity: 1, decaySpeed: 1 });
    music.calm = calm;
    const beats = [];
    for (let frame = 0; frame < 240; frame++) {
      const t = frame / 60;
      const kick = t >= 2 && t < 2.1 ? 230 : 40;
      music.update(Uint8Array.from({ length: 256 }, (_, index) => index < 3 ? kick : 30), 48000, t, 1 / 60);
      beats.push(music.beat);
    }
    return beats;
  };
  const normal = envelope(false), calm = envelope(true);
  const peak = values => Math.max(...values.slice(120, 160));
  assert.ok(peak(normal) > 0, "the kick is found");
  assert.ok(calm[123] < normal[123], "calm swells in slower");
  const fadeOf = values => values.slice(125).findIndex(value => value < peak(values) * .2);
  assert.ok(fadeOf(calm) > fadeOf(normal), `calm fades over ${fadeOf(calm)} frames, normal ${fadeOf(normal)}`);
});

test("the app passes calm to the canvas and the tuning panel says so in every language", () => {
  const app = readAppSource();
  assert.match(app, /const visualizerCalmed = visualizerCalm\(state\.uiSettings\.animations, reducedMotion, state\.obsMode\);/);
  assert.match(app, /calm=\{visualizerCalmed\}[^\n]*interactive=\{visualizerInteractive\} ink=\{visualizerInk\} \/>/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /linearSpectrum, vuReference \},\s*calm[,\s]/);
  assert.match(canvas, /linearSpectrum, vuReference, calm, /);
  const panel = read("src/app/VisualTuningPanel.tsx");
  assert.match(panel, /\{calm && <p className="visual-calm-note">\{t\("visual\.calmNote"\)\}<\/p>\}/);
  const messages = read("src/i18n/appearance/visualizer.ts");
  assert.equal(messages.split('"visual.calmNote"').length - 1, 3);
  assert.match(read("src/styles/appearance/visualizer.css"), /\.visual-calm-note/);
});
