// 2.18.40: a line under the quality select says what the level turns on; for
// "custom" it marks what differs from the nearest level.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const quality = {};
Function("exports", "require", ts.transpileModule(read("src/utils/visualQuality.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(quality, name => {
  throw new Error(`unexpected import ${name}`);
});

test("the fields come from the presets themselves", () => {
  assert.deepEqual(quality.visualQualityFields(), Object.keys(quality.VISUAL_QUALITY_PRESETS.medium));
  for (const level of ["high", "medium", "low"]) {
    assert.deepEqual(quality.visualQualityDifferences({ ...quality.VISUAL_QUALITY_PRESETS[level] }, level), []);
    assert.equal(quality.nearestVisualQualityPreset({ ...quality.VISUAL_QUALITY_PRESETS[level] }), level);
  }
});

test("custom values name the nearest level and the fields that differ", () => {
  const { medium, high } = quality.VISUAL_QUALITY_PRESETS;
  const custom = { ...medium, glowStrength: 1.6, lowPerformanceMode: false, unrelated: true };
  assert.equal(quality.nearestVisualQualityPreset(custom), "medium");
  assert.deepEqual(quality.visualQualityDifferences(custom, "medium"), ["glowStrength"]);
  // Floats saved as .30000000000000004 are not a difference.
  assert.deepEqual(quality.visualQualityDifferences({ ...medium, intensity: .1 + .2 }, "medium"), []);
  const nearHigh = { ...high, orbitParticles: false };
  assert.equal(quality.nearestVisualQualityPreset(nearHigh), "high");
  // Fields the values do not carry are skipped, not counted as different.
  assert.deepEqual(quality.visualQualityDifferences({ glowStrength: 1 }, "medium"), []);
});

test("the summary renders under the select with copy in every language", () => {
  const setting = read("src/components/VisualQualitySetting.tsx");
  assert.match(setting, /<VisualQualitySummary level=\{level\} values=\{\{ \.\.\.atmosphere, \.\.\.ui \}\} \/>/);
  assert.match(setting, /visualQualityFields\(nearest\)/);
  assert.match(setting, /className=\{changed \? "differs" : undefined\}/);
  const messages = read("src/i18n/appearance/chrome.ts");
  for (const key of ["appearance.qualitySummary.eco", "appearance.qualitySummary.nearest", "appearance.qualitySummary.presetValue", "appearance.qualityValue.on", "appearance.qualityValue.off",
    "appearance.qualityField.gpu", "appearance.qualityField.gpuQuality", "appearance.qualityField.glow", "appearance.qualityField.reflection", "appearance.qualityField.particles", "appearance.qualityField.decoration",
    "appearance.qualityValue.gpuQuality.eco", "appearance.qualityValue.gpuQuality.standard", "appearance.qualityValue.gpuQuality.cosmic"])
    assert.equal(messages.split(`"${key}":`).length - 1, 3, key);
  assert.match(read("src/styles/appearance/chrome.css"), /\.visual-quality-summary \{[^}]*flex-wrap: wrap;/);
});
