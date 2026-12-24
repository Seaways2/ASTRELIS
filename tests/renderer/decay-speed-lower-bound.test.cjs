const { readAppSource } = require("./helpers/appSource.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const app = readAppSource();
const canvas = fs.readFileSync(path.join(root, "src/visualizers/visualizerScene.ts"), "utf8");

test("Decay Speed uses the requested direct 0.05 to 1.0 range", () => {
  assert.match(app, /decaySpeed: \["visual\.decay", \.05, 1, \.05\]/);
  assert.match(app, /onDoubleClick=\{\(\) => setVisualSetting\(key, defaultVisualizerSettings\[key\]\)\}/);
  assert.match(canvas, /visualDecaySpeed = settings\.decaySpeed \* \(playbackActive \? 1 : \.28\)/);
  assert.doesNotMatch(canvas, /effectiveDecaySpeed|normalizedDecaySpeed/);
});

test("Decay Speed defaults and clamps stored values to the new upper bound", () => {
  const { store } = loadPlayerStore();
  const decay = instance => instance.getState().visualSettings.decaySpeed;
  assert.equal(decay(store), 1);
  for (const [value, expected] of [[3, 1], [.01, .05], [.5, .5]]) {
    assert.equal(decay(loadPlayerStore({ initialStorage: [["auralis.visual.settings", JSON.stringify({ decaySpeed: value })]] }).store), expected, `stored ${value}`);
    store.getState().setVisualSetting("decaySpeed", value);
    assert.equal(decay(store), expected, `set ${value}`);
  }
});
