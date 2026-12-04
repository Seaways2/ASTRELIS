// 2.18.40: the optical deck (CdDeck) spins up and coasts down, keeps its angle,
// glows with the song's relative level and kicks, and no longer re-renders at 14 Hz.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const spin = {};
Function("exports", "require", ts.transpileModule(read("src/utils/discSpin.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(spin, name => {
  throw new Error(`unexpected import ${name}`);
});
const deck = read("src/components/CdDeck.tsx");
const css = read("src/styles/appearance/nowplaying.css");

test("the disc reaches full speed in about 0.8 s and coasts to a stop in about 1.2 s", () => {
  assert.equal(spin.spinRateAt(0, 1, 0), 0);
  assert.equal(spin.spinRateAt(0, 1, spin.SPIN_UP_MS), 1);
  assert.equal(spin.spinRateAt(1, 0, spin.SPIN_DOWN_MS), 0);
  assert.ok(spin.SPIN_UP_MS >= 600 && spin.SPIN_UP_MS <= 1000);
  assert.ok(spin.SPIN_DOWN_MS >= 1000 && spin.SPIN_DOWN_MS <= 1500);
  // Smooth and monotonic both ways.
  let previous = 0;
  for (let ms = 0; ms <= spin.SPIN_UP_MS; ms += 40) {
    const rate = spin.spinRateAt(0, 1, ms);
    assert.ok(rate >= previous && rate <= 1, `up ${ms}`);
    previous = rate;
  }
  previous = 1;
  for (let ms = 0; ms <= spin.SPIN_DOWN_MS; ms += 40) {
    const rate = spin.spinRateAt(1, 0, ms);
    assert.ok(rate <= previous && rate >= 0, `down ${ms}`);
    previous = rate;
  }
  // Braking starts gently: no visible jolt in the first frames.
  assert.ok(spin.spinRateAt(1, 0, 50) > .99);
});

test("a change that starts part-way takes the matching share of time", () => {
  assert.equal(spin.spinDuration(.5, 1), spin.SPIN_UP_MS / 2);
  assert.equal(spin.spinDuration(.5, 0), spin.SPIN_DOWN_MS / 2);
  assert.equal(spin.spinRateAt(.5, 0, spin.SPIN_DOWN_MS / 2), 0);
  assert.equal(spin.spinRateAt(.3, .3, 10), .3);
  assert.equal(spin.spinRateAt(0, 1, Number.NaN), 1);
});

test("the deck spins by a Web Animation that holds its angle, debounces a stop and honours reduced motion", () => {
  assert.match(deck, /element\.animate\(\[\{ transform: "rotate\(0deg\)" \}, \{ transform: "rotate\(360deg\)" \}\], \{ duration: TURN_MS, iterations: Infinity \}\)/);
  assert.match(deck, /if \(rate <= 0\) \{ animation\.playbackRate = 0; animation\.pause\(\); return; \}/);
  assert.match(deck, /const motion = animations && !lowPerformance && !reduced;/);
  assert.match(deck, /if \(!motion \|\| !visible\) \{ apply\(0\); return; \}/);
  assert.match(deck, /if \(playbackState === "stopped"\) delay = window\.setTimeout\(ramp, STOP_DEBOUNCE_MS\);/);
  assert.equal(spin.STOP_DEBOUNCE_MS, 150);
  // The CSS spin is gone in every state (it jumped back to 0 degrees on stop).
  assert.match(css, /\.cd-deck \.cd-disc,\n\.cd-deck:is\(\.playing, \.paused, \.stopped\) \.cd-disc \{ animation: none; \}/);
});

test("glow and bars are written to the elements in steps, without React state", () => {
  assert.doesNotMatch(deck, /setEnergy|setBars|useState\(idleBars\)/);
  assert.doesNotMatch(deck, /lowPerformance \? 280 : 70/);
  assert.match(deck, /export const CdDeck = memo\(/);
  assert.match(deck, /pulse\.update\(frequency, audioEngine\.analysisSampleRate, now \/ 1000, dt\)/);
  assert.match(deck, /section\.style\.setProperty\("--pulse", stepped\.toFixed\(3\)\)/);
  assert.match(deck, /bar\.style\.setProperty\("--bar", stepped\.toFixed\(4\)\)/);
  // Sampled at the old 14 Hz cadence, not at 30 ms (that repainted 2.3 times as often).
  assert.match(deck, /if \(now - writtenAt < WRITE_MS\) \{ frame = requestAnimationFrame\(tick\); return; \}/);
  assert.match(deck, /const WRITE_MS = 66;/);
  // The glow is a fixed-blur halo whose opacity follows --pulse: the disc is never re-rastered for it.
  assert.doesNotMatch(deck, /--pulse-size/);
  assert.match(css, /\.cd-deck \.cd-disc \{ box-shadow: 0 8px 30px rgba\(0,0,0,\.6\), 0 0 calc\(10px \* var\(--glow-strength\)\) /);
  assert.match(css, /\.cd-deck \.cd-scene::before,\n\.cd-deck \.laser-arm::before \{[^}]*opacity: var\(--pulse\);\n\s*will-change: opacity;/);
  // Bars scale instead of changing height (no layout per write).
  assert.match(css, /\.cd-spectrum i \{\n\s*--bar: \.04;\n\s*height: 16px;\n\s*transform: scaleY\(max\(\.125, var\(--bar\)\)\);/);
  // The glow no longer follows absolute levels.
  assert.doesNotMatch(deck, /meter\.low \* \.65 \+ meter\.rms \* 2\.2/);
});

test("the deck shows a sliding title and the artist", () => {
  assert.match(deck, /<ScrollingTitle text=\{title\} className="cd-track-title" \/>/);
  assert.match(deck, /<small className="cd-track-artist" title=\{artist\}>\{artist\}<\/small>/);
  assert.match(read("src/components/MeterPanel.tsx"), /<CdDeck coverUrl=\{coverUrl\} name=\{name\} artist=\{artist\}/);
  assert.match(read("src/App.tsx"), /name=\{displayName \|\| ""\} artist=\{displayArtist\} playbackState=\{playbackState\}/);
  // The queue uses the same component.
  assert.match(read("src/components/QueuePanel.tsx"), /import \{ ScrollingTitle as QueueTitle \} from "\.\/ScrollingTitle";/);
});
