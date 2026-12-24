// 2.18.40: the accent's readability correction works in OKLCH. The old RGB mix
// towards a teal ink turned Amber khaki and Ice Blue slate, and the dark theme
// was never corrected, so a deep custom blue could hardly be read there.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { mountShellAccent } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const color = (() => {
  const exports = {};
  Function("exports", ts.transpileModule(read("src/utils/color.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
  return exports;
})();

const BRIGHT_SURFACE = "rgb(239 247 248)";
const DIM_SURFACE = "rgb(178 198 202)";
const hueGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const ratioOn = (ink, surface) => color.contrastRatio(color.parseColor(ink), color.parseColor(surface));

// What 2.18.39 returned (RGB mix towards [15, 42, 51]), to show the difference.
const oldRgbMix = (accent, surface) => {
  const ink = [15, 42, 51], source = color.parseColor(accent), background = color.parseColor(surface);
  for (let step = 1; step <= 25; step++) {
    const mixed = source.map((channel, index) => Math.round(channel + (ink[index] - channel) * step / 25));
    if (color.contrastRatio(mixed, background) >= 4.5) return `rgb(${mixed.join(" ")})`;
  }
};

test("amber stays amber on the light window instead of turning khaki", () => {
  const amber = "#ffb84d";
  const [, sourceChroma, sourceHue] = color.toOklch(amber);
  for (const surface of [BRIGHT_SURFACE, DIM_SURFACE]) {
    const ink = color.readableAccent(amber, surface);
    assert.ok(ratioOn(ink, surface) >= 4.5, `${ink} on ${surface}`);
    const [, chroma, hue] = color.toOklch(ink);
    assert.ok(hueGap(hue, sourceHue) < 3, `amber hue moved to ${hue}`);
    assert.ok(chroma > .085, `amber kept only ${chroma} chroma`);
    // The old mix drifted towards olive and lost far more colour.
    const [, oldChroma, oldHue] = color.toOklch(oldRgbMix(amber, surface));
    assert.ok(hueGap(oldHue, sourceHue) > hueGap(hue, sourceHue));
    assert.ok(oldChroma < chroma);
  }
  assert.ok(sourceChroma > .14);
  assert.equal(color.readableAccent(amber, BRIGHT_SURFACE), "#9b6600");
});

test("ice blue stays blue rather than slate, and is not darker than needed", () => {
  const ice = "#9edcff";
  const [, sourceChroma, sourceHue] = color.toOklch(ice);
  const ink = color.readableAccent(ice, BRIGHT_SURFACE);
  const [, chroma, hue] = color.toOklch(ink);
  assert.ok(hueGap(hue, sourceHue) < 3);
  assert.ok(chroma > sourceChroma * .9, "the chroma survives");
  const ratio = ratioOn(ink, BRIGHT_SURFACE);
  assert.ok(ratio >= 4.5 && ratio < 4.7, `just legible: ${ratio}`);
});

test("monochrome darkens to a neutral grey", () => {
  for (const surface of [BRIGHT_SURFACE, DIM_SURFACE]) {
    const ink = color.readableAccent("#d7dde2", surface);
    assert.ok(ratioOn(ink, surface) >= 4.5);
    assert.ok(color.toOklch(ink)[1] < .03, `${ink} stays neutral`);
  }
});

test("the dark theme lifts a deep blue so it reads as text, and leaves the presets alone", () => {
  const deep = "#1a2a80";
  assert.ok(ratioOn(deep, color.DARK_THEME_SURFACE) < 2, "a deep blue was unreadable on the dark window");
  const lifted = color.readableAccent(deep, color.DARK_THEME_SURFACE);
  assert.ok(ratioOn(lifted, color.DARK_THEME_SURFACE) >= 4.5);
  const [lightness, chroma, hue] = color.toOklch(lifted);
  assert.ok(lightness > color.toOklch(deep)[0], "lifted, not darkened");
  assert.ok(hueGap(hue, color.toOklch(deep)[2]) < 3);
  assert.ok(chroma > .13);
  // The six presets already read on the dark window and pass through unchanged.
  for (const preset of ["#38d3e1", "#9b7cff", "#45e397", "#ffb44d", "#9edcff", "#d7dde2"])
    assert.equal(color.readableAccent(preset, color.DARK_THEME_SURFACE), preset);
});

test("OKLab mixing and artwork accents", () => {
  assert.equal(color.mixColors("#ff0000", "#0000ff", 0), "#ff0000");
  assert.equal(color.mixColors("#ff0000", "#0000ff", 1), "#0000ff");
  // Halfway between red and blue is a clear violet, not the muddy sRGB midpoint #800080.
  const middle = color.parseColor(color.mixColors("#ff0000", "#0000ff", .5));
  assert.ok(middle[0] > 128 && middle[2] > 128, `violet midpoint ${middle}`);
  assert.equal(color.mixColors("var(--x)", "#000000", .2), "var(--x)");
  // A grey cover keeps the chosen accent; a dark brown first colour gives way to a vivid second one.
  assert.equal(color.coverAccent(["rgb(120, 120, 122)"]), undefined);
  const red = color.toOklch(color.coverAccent(["rgb(40, 30, 20)", "rgb(200, 40, 50)"]));
  assert.ok(red[0] >= .6 && red[0] <= .87, "kept in the readable lightness band");
  assert.ok(hueGap(red[2], color.toOklch("rgb(200, 40, 50)")[2]) < 3);
  // A dark cover colour is lifted into the band.
  assert.ok(color.toOklch(color.coverAccent(["rgb(20, 40, 110)"]))[0] >= .615);
});

test("the app corrects the accent in both themes", () => {
  const light = "#f4f6f8";
  for (const accent of ["#10206e", "#f2f0b0"]) for (const lightTheme of [false, true]) {
    const surface = lightTheme ? light : color.DARK_THEME_SURFACE;
    const { result, steps } = mountShellAccent({ state: { accent, uiSettings: { accentSource: "manual" } }, lightTheme, lightSurface: light, motionEnabled: true, reducedMotion: false });
    assert.equal(result.interfaceAccent, color.readableAccent(accent, surface));
    // The stepped shell variables are corrected against the same surface.
    assert.deepEqual([steps[0].target, steps[0].surface], [accent, surface]);
  }
  assert.match(read("src/app/useSteppedAccent.ts"), /readableAccent\(raw, surface\)/);
});
