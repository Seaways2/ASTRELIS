const { readAppSource } = require("./helpers/appSource.cjs");
const { createPlayback } = require("./helpers/hook-harness.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("the App shell does not re-render for volume changes", () => {
  const app = readAppSource();
  assert.doesNotMatch(app, /usePlayerStore\(\)/, "a bare store subscription re-renders the whole window on every fader move");
  assert.match(app, /usePlayerStore\(useShallow\(selectShellState\)\)/);
  assert.match(app, /const \{ volume, currentTime, \.\.\.shell \} = store;/);
  assert.doesNotMatch(app, /state\.volume/);
});

test("the App shell does not re-render for playback ticks", () => {
  const app = readAppSource();
  // currentTime changes several times per second while playing.
  assert.doesNotMatch(app, /state\.currentTime/);
  assert.match(app, /<WithDisplayTime online=\{onlineSession\}>\{displayTime => <>\s*<time>\{formatTime\(displayTime\)\}<\/time>/);
  assert.match(app, /currentTime=\{displayTime\} duration=\{displayDuration\}/);
  // The shell only needs to know whether playback has left zero.
  assert.match(app, /const hasPlaybackProgress = usePlayerStore\(store => \(onlineSession \? store\.onlineMedia\?\.currentTime \?\? 0 : store\.currentTime\) > \.05\);/);
  // Volume consumers subscribe on their own.
  assert.match(app, /<WithStoreVolume>\{\(volume, muted\) => <ChannelStripPopover/);
  assert.match(app, /usePlayerStore\.subscribe\(\(next, previous\) => \{\s*if \(next\.volume !== previous\.volume/);
});

test("native volume commands are coalesced to the newest value", () => {
  const app = readAppSource();
  assert.match(app, /function createLatestNativeVolumeSender\(\)/);
  assert.match(app, /if \(nativePlayback\) sendNativeVolume\(muted \? 0 : volume\);/);
});

test("fader reads its track geometry once per gesture", () => {
  const fader = read("src/components/MainVolumeFader.tsx");
  assert.match(fader, /if \(phase === "start" \|\| !dragBounds\.current\)/);
  assert.equal((fader.match(/getBoundingClientRect\(\)/g) || []).length, 1);
});

test("volume persistence is debounced and flushed on pagehide", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, persisted, events } = loadPlayerStore();
  for (const volume of [.3, .4, .5]) { store.getState().setVolume(volume); t.mock.timers.tick(200); }
  assert.equal(store.getState().volume, .5);
  assert.equal(persisted.has("auralis.volume"), false, "nothing is written while the fader moves");
  t.mock.timers.tick(50);
  assert.equal(persisted.get("auralis.volume"), "0.5");
  store.getState().setVolume(.6);
  events.pagehide();
  assert.equal(persisted.get("auralis.volume"), "0.6");
});

test("the module overview and its thumbnail mode are gone", () => {
  assert.equal(fs.existsSync(path.join(root, "src/visualizers/VisualizerOverview.tsx")), false);
  const canvas = read("src/visualizers/visualizerScene.ts");
  assert.doesNotMatch(canvas, /thumbnail|thinned|framePhase|THUMBNAIL_PARTICLE_DENSITY/);
  assert.match(canvas, /const particleCount = starCount;/);
  // The canvas size comes from ResizeObserver, not a forced layout every frame.
  // The periodic size re-read (a forced layout) lives on the page side, once a second.
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /if \(now - this\.lastSizeCheck >= CANVAS_SIZE_RECHECK_MS\) \{\s*this\.lastSizeCheck = now;\s*this\.syncLayout\(\);/);
  assert.doesNotMatch(canvas, /getBoundingClientRect|documentElement|devicePixelRatio/);
});

test("particle populations stop growing above the default bar count", () => {
  const canvas = read("src/visualizers/visualizerScene.ts");
  assert.match(canvas, /export const PARTICLE_EFFECT_UNIT_CAP = 90;/);
  // Since 2.18.40 the visual quality level scales the capped population (see visualizerBudgetOf).
  assert.match(canvas, /const particleUnits = Math\.min\(settings\.barCount, PARTICLE_EFFECT_UNIT_CAP\) \* particleScaleOf\(options\);/);
  // Particle counts never scale with the raw bar setting...
  assert.doesNotMatch(canvas, /settings\.barCount \*/);
  // ...while the spectrum still draws every requested bar.
  assert.match(canvas, /const bars = Math\.max\(12, Math\.min\(settings\.barCount, data\.length\)\);/);
});

test("a titlebar press closes the volume strip, queue and visual settings", () => {
  const app = readAppSource();
  // While a popover is open the titlebar stops being a drag region, so the press
  // reaches the page as a pointerdown and the click-outside handlers run.
  assert.match(app, /const transientPopoverOpen = queueOpen \|\| videoVolumeOpen \|\| visualSettingsOpen \|\| channelStripOpen;/);
  assert.match(app, /const titlebarHoldsForDoubleClick = titlebarGrace \|\| transientPopoverOpen;/);
  assert.match(app, /\$\{titlebarHoldsForDoubleClick \? "popover-open" : ""\}/);
  assert.match(readGlobalStyles(), /\.app-shell\.popover-open :is\(\.titlebar, \.immersive-drag-zone\) \{ -webkit-app-region: no-drag; \}/);
  assert.doesNotMatch(app, /onCaptionPointerDown/);
});

test("the wheel changes volume by the same fader step everywhere", async () => {
  const shortcuts = read("src/hooks/usePlaybackShortcuts.ts");
  const fader = read("src/components/MainVolumeFader.tsx");
  // The fader: one nudge step per wheel event.
  assert.match(fader, /onWheel=\{event => \{ if \(disabled\) return; event\.preventDefault\(\); nudge\(event\.deltaY < 0 \? 1 : -1\); \}\}/);
  // Elsewhere: the same step through the same fader scale, with no linear 5% jumps or throttle.
  assert.match(shortcuts, /act\("volumeDb", event\.deltaY < 0 \? 1 : -1\);/);
  // A volume at zero resumes from the last audible level, as the fader does.
  assert.match(shortcuts, /const base = state\.volume > \.001 \? state\.volume : latest\.current\.restoreVolume\?\.\(\) \?\? 0;\s*const next = nudgeFaderAmplitude\(base, amount\);/);
  const player = createPlayback();
  player.withControls = true;
  await player.settle();
  assert.equal(player.shortcuts.restoreVolume(), .7);
  player.lastAudibleVolume.current = .4;
  assert.equal(player.shortcuts.restoreVolume(), .4, "the level at that moment");
  assert.doesNotMatch(shortcuts, /wheelAt|act\("volume", event\.deltaY/);
});
