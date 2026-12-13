// The Studio VU needle model (src/visualizers/vuBallistics.ts): the scale is
// linear in amplitude, the calibration maps the chosen dBFS RMS to 0 VU, and
// the needle reaches 99% of a step in about 300 ms with a small overshoot,
// alike at 30, 60 and 144 FPS.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const load = relative => {
  const exports = {};
  const source = fs.readFileSync(path.join(root, relative), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", output)(exports, () => ({}));
  return exports;
};
const vu = load("src/visualizers/vuBallistics.ts");

const stepResponse = (fps, target = vu.vuPosition(0)) => {
  const needle = { position: 0, velocity: 0 };
  let t = 0, t99 = -1, max = 0, at500 = 0;
  while (t < 2) {
    vu.stepVuNeedle(needle, target, 1 / fps);
    t += 1 / fps;
    if (t99 < 0 && needle.position >= target * .99) t99 = t;
    if (Math.abs(t - .5) < .5 / fps) at500 = needle.position;
    max = Math.max(max, needle.position);
  }
  return { t99, overshoot: max / target - 1, at500, final: needle.position };
};

test("the scale is linear in amplitude: 0 VU near 71% of the arc, +3 at its end", () => {
  assert.ok(Math.abs(vu.vuPosition(0) - .708) < .001);
  assert.equal(vu.vuPosition(3), 1);
  assert.ok(Math.abs(vu.vuPosition(-20) - .0708) < .001);
  assert.equal(vu.vuPosition(-Infinity), 0);
  assert.equal(vu.vuPosition(Number.NaN), 0);
  assert.equal(vu.vuPosition(20), vu.VU_PIN);
  for (let i = 1; i < vu.VU_MARKS.length; i++) assert.ok(vu.vuPosition(vu.VU_MARKS[i]) > vu.vuPosition(vu.VU_MARKS[i - 1]));
});

test("the reference RMS reads 0 VU, at each offered reference", () => {
  for (const reference of vu.VU_REFERENCE_OPTIONS) {
    const rms = 10 ** (reference / 20);
    assert.ok(Math.abs(vu.vuOfRms(rms, reference)) < 1e-9);
    assert.ok(Math.abs(vu.vuTargetOfRms(rms, reference) - vu.vuPosition(0)) < 1e-9);
  }
  // 6 dB hotter than the reference is past the end and rests on the stop.
  assert.equal(vu.vuTargetOfRms(10 ** (-12 / 20), -18), vu.VU_PIN);
  assert.equal(vu.vuReferenceOf(-14), -14);
  assert.equal(vu.vuReferenceOf(-17), vu.DEFAULT_VU_REFERENCE_DBFS);
  assert.equal(vu.vuReferenceOf("x"), vu.DEFAULT_VU_REFERENCE_DBFS);
});

test("silence and bad input give the rest position, never NaN", () => {
  for (const rms of [0, -1, Number.NaN, Infinity, undefined]) assert.equal(vu.vuTargetOfRms(rms), 0);
  assert.ok(Number.isFinite(vu.vuOfRms(0)));
  const needle = { position: Number.NaN, velocity: Number.NaN };
  vu.stepVuNeedle(needle, Number.NaN, Number.NaN);
  assert.deepEqual(needle, { position: 0, velocity: 0 });
  const falling = { position: .9, velocity: 0 };
  for (let i = 0; i < 180; i++) vu.stepVuNeedle(falling, 0, 1 / 60);
  assert.ok(falling.position >= 0 && falling.position < .001);
});

test("a step reaches 99% in about 300 ms and overshoots by 1 to 1.5%", () => {
  const { t99, overshoot, final } = stepResponse(1000);
  assert.ok(t99 > .28 && t99 < .32, `t99 ${t99}`);
  assert.ok(overshoot > .01 && overshoot < .015, `overshoot ${overshoot}`);
  assert.ok(Math.abs(final - vu.vuPosition(0)) < 1e-4);
});

test("30, 60 and 144 FPS move the needle alike", () => {
  const reference = stepResponse(144);
  for (const fps of [30, 60]) {
    const result = stepResponse(fps);
    assert.ok(Math.abs(result.at500 - reference.at500) < .005, `${fps} FPS at 0.5 s`);
    assert.ok(Math.abs(result.overshoot - reference.overshoot) < .002, `${fps} FPS overshoot`);
    assert.ok(Math.abs(result.t99 - reference.t99) < 1.5 / fps + 1 / 144, `${fps} FPS t99`);
  }
});

test("the needle falls back slower than it rises", () => {
  const target = vu.vuPosition(0);
  const timeTo = (from, to, goal) => {
    const needle = { position: from, velocity: 0 };
    let t = 0;
    while (Math.abs(needle.position - goal) > Math.abs(to - goal) && t < 3) { vu.stepVuNeedle(needle, goal, .001); t += .001; }
    return t;
  };
  const rise = timeTo(0, target * .9, target);
  const fall = timeTo(target, target * .1, 0);
  assert.ok(fall > rise * 1.2, `rise ${rise} fall ${fall}`);
});

test("each needle only follows its own channel", () => {
  const left = { position: 0, velocity: 0 }, right = { position: 0, velocity: 0 };
  for (let i = 0; i < 60; i++) {
    vu.stepVuNeedle(left, vu.vuTargetOfRms(.125, -18), 1 / 60);
    vu.stepVuNeedle(right, vu.vuTargetOfRms(0), 1 / 60);
  }
  assert.ok(left.position > .6);
  assert.equal(right.position, 0);
});

test("a long frame is not integrated past the cap", () => {
  const needle = { position: 0, velocity: 0 };
  vu.stepVuNeedle(needle, 1, 10);
  const capped = { position: 0, velocity: 0 };
  vu.stepVuNeedle(capped, 1, .25);
  assert.deepEqual(needle, capped);
});

test("the needle angle sweeps symmetrically about vertical", () => {
  const sweep = 47 * Math.PI / 180;
  assert.ok(Math.abs(vu.vuNeedleAngle(0, sweep) + sweep) < 1e-12);
  assert.ok(Math.abs(vu.vuNeedleAngle(1, sweep) - sweep) < 1e-12);
  assert.ok(Math.abs(vu.vuNeedleAngle(.5, sweep)) < 1e-12);
});
