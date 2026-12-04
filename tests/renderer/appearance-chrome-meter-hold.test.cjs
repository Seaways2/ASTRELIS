// 2.18.40: soft peak-hold cells on the channel meters, and the stream data
// panel shows the native output's rate and bit depth instead of "unavailable".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const hold = {};
Function("exports", "require", ts.transpileModule(read("src/utils/meterPeakHold.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(hold, name => {
  throw new Error(`unexpected import ${name}`);
});

test("the mark follows peaks up at once, holds, then falls about 12 dB a second", () => {
  let state = hold.stepPeakHold(hold.PEAK_HOLD_EMPTY, 80, 1000, 650);
  assert.equal(state.position, 80);
  state = hold.stepPeakHold(state, 50, 1050, 650);
  assert.equal(state.position, 80, "held");
  state = hold.stepPeakHold(state, 50, 1600, 650);
  assert.equal(state.position, 80, "still held before 650 ms");
  state = hold.stepPeakHold(state, 50, 1700, 650);
  // 100 ms of falling at 20 %/s (12 dB/s on the 60 dB scale).
  assert.ok(Math.abs(state.position - 78) < 1e-9, String(state.position));
  for (let now = 1750; now < 4000; now += 50) state = hold.stepPeakHold(state, 50, now, 650);
  assert.equal(state.position, 50, "never below the level");
  for (let now = 4000; now < 9000; now += 50) state = hold.stepPeakHold(state, 0, now, 650);
  assert.equal(state.position, 0);
  assert.equal(hold.peakHoldActive(state, 9000), false);
});

test("a long pause between ticks is not one big drop, and the clip cell stays lit 1.5 s", () => {
  let state = hold.stepPeakHold(hold.PEAK_HOLD_EMPTY, 90, 1000, 0);
  state = hold.stepPeakHold(state, 0, 10000, 0);
  assert.ok(state.position >= 80, "at most half a second of fall per tick");
  let clip = hold.stepPeakHold(hold.PEAK_HOLD_EMPTY, 99.5, 1000, 650);
  assert.equal(hold.clipLit(clip, 1000), true);
  clip = hold.stepPeakHold(clip, 40, 1200, 650);
  assert.equal(hold.clipLit(clip, 2400), true);
  assert.equal(hold.clipLit(clip, 2600), false);
  assert.ok(Math.abs(hold.CLIP_POSITION - 99.1667) < .001, "-0.5 dBFS");
});

test("MeterPanel writes the marks without extra renders and the CSS snaps them to whole cells", () => {
  const panel = read("src/components/MeterPanel.tsx");
  assert.match(panel, /track\.style\.setProperty\("--meter-hold", position\)/);
  assert.match(panel, /track\.dataset\.clip = clip/);
  assert.match(panel, /<i \/><span className="meter-hold" aria-hidden="true" \/>/);
  // No state setter for the holds: they never re-render the panel.
  assert.doesNotMatch(panel, /setHold|useState\([^)]*PEAK_HOLD/);
  const css = read("src/styles/appearance/chrome.css");
  assert.match(css, /\.meter-track \.meter-hold \{[^}]*round\(down, var\(--meter-hold, 0%\), var\(--led-pitch\)\)/);
  assert.match(css, /\.meter-track\[data-clip="true"\]::before \{ opacity: 1;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.meter-track::before \{ transition: none; \}/);
});

test("stream data: the native output's rate and bit depth, never a permanent 'unavailable'", () => {
  const panel = read("src/components/MeterPanel.tsx");
  assert.doesNotMatch(panel, /t\("meter\.unavailable"\)/);
  assert.match(panel, /outputFormat\?\.bitDepth \? <div className="data-output">/);
  const store = read("src/stores/outputFormatStore.ts");
  assert.match(store, /command\(\{ type: "device-status" \}\)/);
  const app = read("src/App.tsx");
  assert.match(app, /statusFailures = 0;\n\s*reportNativeOutputFormat\(status\);/);
  assert.match(app, /if \(!nativePlayback \|\| videoActive\) clearNativeOutputFormat\(\);/);
  assert.equal(read("src/i18n/appearance/chrome.ts").split('"meter.outputTag":').length - 1, 3);
});
