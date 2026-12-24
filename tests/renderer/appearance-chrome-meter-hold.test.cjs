// 2.18.40: soft peak-hold cells on the channel meters, and the stream data
// panel shows the native output's rate and bit depth instead of "unavailable".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { createPlayback } = require("./helpers/hook-harness.cjs");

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
  assert.match(css, /\.meter-track \.meter-hold \{[^}]*mask: linear-gradient\(to right, transparent calc\(round\(down, calc\(var\(--meter-hold, 0%\) \+ var\(--device-px, 1px\) \/ 2\), var\(--led-pitch\)\) - var\(--led-pitch\)\), #000 0 /);
  assert.match(css, /\.meter-track::before \{[^}]*linear-gradient\(to left, var\(--meter-clip\) var\(--led-cell\), transparent 0\)/, "the clip light is one cell, without its gap");
  assert.match(css, /\.meter-track\[data-clip="true"\]::before \{ opacity: 1;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.meter-track::before \{ transition: none; \}/);
});

test("the channel strip's level columns hold their peaks too, upright and without extra renders (2.18.54)", () => {
  const strip = read("src/components/ChannelStripPopover.tsx");
  assert.match(strip, /import \{ clipLit, PEAK_HOLD_EMPTY, stepPeakHold, type PeakHold \} from "\.\.\/utils\/meterPeakHold";/);
  assert.match(strip, /holds\.current = \{ left: PEAK_HOLD_EMPTY, right: PEAK_HOLD_EMPTY \};/, "opening starts from no marks");
  assert.match(strip, /stepPeakHold\(holds\.current\[side\], amplitudeToMeterPosition\(level\), now, holdMs\)/);
  assert.match(strip, /usePlayerStore\.getState\(\)\.visualSettings\.peakHoldMs/, "the same hold time as the channel monitor");
  assert.match(strip, /column\.style\.setProperty\("--meter-hold", position\)/);
  assert.match(strip, /column\.dataset\.clip = clip/);
  assert.match(strip, /ref=\{node => \{ columns\.current\[side\] = node; \}\}[^>]*><span \/><b className="channel-meter-hold" aria-hidden="true" \/><\/i>/);
  assert.match(strip, /\}, \[open, lowPerformance, visible\]\);/, "the meter timer does not restart while typing in the plug-in search");
  assert.doesNotMatch(strip, /setHold|useState\([^)]*PEAK_HOLD/);
  const css = read("src/styles/appearance/chrome.css");
  assert.match(css, /\.channel-meter i \.channel-meter-hold \{[^}]*mask: linear-gradient\(to top, transparent calc\(round\(down, [^;]*#000 0 [^}]*linear-gradient\(to top,/);
  assert.match(css, /\.channel-meter i \.channel-meter-hold \{[^}]*filter: brightness\(calc\(1 \+ \(\.1 \* var\(--glow-strength\)\)\)\);/, "as bright as the lit run it caps");
  assert.match(css, /\.channel-meter i\[data-clip="true"\]::before \{ opacity: 1;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.channel-meter i::before \{ transition: none; \}/);
  // The lit run is a span and every span in the column is styled as one; the hold cell must not be.
  assert.doesNotMatch(strip, /<span className="channel-meter-hold"/);
});

test("stream data: the native output's rate and bit depth, never a permanent 'unavailable'", async () => {
  const panel = read("src/components/MeterPanel.tsx");
  assert.doesNotMatch(panel, /t\("meter\.unavailable"\)/);
  assert.match(panel, /outputFormat\?\.bitDepth \? <div className="data-output">/);
  const store = read("src/stores/outputFormatStore.ts");
  assert.match(store, /command\(\{ type: "device-status" \}\)/);
  // Each good status reports the format (null: cleared); it is gone when something else plays.
  let status = { ok: true, position: 1, duration: 200, sampleRate: 96000 };
  const player = createPlayback({ tracks: [{ id: "A", name: "A", format: "FLAC", url: "a", sourcePath: "C:/a.flac", nativePath: "C:/a.flac" }],
    props: { nativePlayback: true }, reply: command => command.type === "status" ? status : { ok: true } });
  await player.settle();
  assert.deepEqual(player.formats, []);
  await player.window.run("interval");
  assert.deepEqual(player.formats, [status]);
  await player.update({ videoActive: true });
  assert.deepEqual(player.formats.slice(1), [null]);
  await player.update({ videoActive: false });
  status = { ok: false, error: "busy" };
  await player.window.run("interval");
  assert.equal(player.formats.length, 2, "a failed status says nothing about the format");
  await player.update({ nativePlayback: false });
  assert.equal(player.formats.at(-1), null);
  assert.equal(player.formats.length, 3);
  assert.equal(read("src/i18n/appearance/chrome.ts").split('"meter.outputTag":').length - 1, 3);
});

test("the channel monitor scale puts each label at its own level on the track", () => {
  const panel = read("src/components/MeterPanel.tsx"), css = read("src/styles/global/workspace.css");
  assert.match(panel, /<span key=\{tick\} style=\{\{ "--at": dbToMeterPosition\(tick\) \/ 100 \} as CSSProperties\}>/);
  // 14 + 7 and 54 + 7: the columns beside the track, whose width the scale repeats.
  assert.match(css, /\.channel \{[^}]*grid-template-columns: 14px 1fr 54px; gap: 7px;/);
  assert.match(css, /\.scale \{[^}]*width: calc\(round\(down, 100% - 82px \+ var\(--led-gap\), var\(--led-pitch\)\) - var\(--led-gap\)\); margin: 7px 0 0 21px;/);
  assert.match(css, /\.scale > span \{[^}]*display: flex; justify-content: center; width: 0;/);
  // Digits only, so they are centred under their mark.
  assert.match(panel, /\{formatFaderScaleTick\(tick\)\}/);
  assert.match(css, /\.scale > span::before \{[^}]*left: 0; bottom: calc\(100% \+ 1px\);/);
});
