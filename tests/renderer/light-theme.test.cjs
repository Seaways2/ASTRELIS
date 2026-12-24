// The light theme used the chosen accent as is: with a pale accent (Ice Blue,
// Monochrome, a light custom colour) the active tab, the import buttons, time
// readouts and peak values could hardly be read, and the visualizers, which
// add light, almost vanished on the pale window.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { mountShellAccent } = require("./helpers/hook-harness.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const color = (() => {
  const exports = {};
  Function("exports", ts.transpileModule(read("src/utils/color.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(exports);
  return exports;
})();

const BRIGHT_SURFACE = "rgb(239 247 248)";
const DIM_SURFACE = "rgb(178 198 202)";
const THEMES = { "Cyber Cyan": "#38d3e1", "Neon Purple": "#9b7cff", "Signal Green": "#45e397", "Amber Console": "#ffb44d", "Ice Blue": "#9edcff", Monochrome: "#d7dde2" };

test("every theme colour reads as text on the light window, at any window opacity", () => {
  for (const [name, accent] of Object.entries(THEMES)) {
    for (const surface of [BRIGHT_SURFACE, DIM_SURFACE]) {
      const ink = color.readableAccent(accent, surface);
      const ratio = color.contrastRatio(color.parseColor(ink), color.parseColor(surface));
      assert.ok(ratio >= 4.5, `${name} on ${surface}: ${ink} only reaches ${ratio.toFixed(2)}:1`);
    }
  }
});

test("the accent keeps its hue and is only deepened as far as needed", () => {
  // Already readable: unchanged.
  assert.equal(color.readableAccent("#1d5f8a", BRIGHT_SURFACE), "#1d5f8a");
  const ice = color.parseColor(color.readableAccent(THEMES["Ice Blue"], BRIGHT_SURFACE));
  assert.ok(ice[2] > ice[0], "Ice Blue stays blue");
  const amber = color.parseColor(color.readableAccent(THEMES["Amber Console"], BRIGHT_SURFACE));
  assert.ok(amber[0] > amber[2], "Amber stays warm");
  // Not darker than it has to be: one step lighter would fall short.
  assert.ok(color.contrastRatio(ice, color.parseColor(BRIGHT_SURFACE)) < 6);
  // Unparseable input passes through.
  assert.equal(color.readableAccent("var(--x)", BRIGHT_SURFACE), "var(--x)");
});

// Since 2.18.40 the dark theme corrects too (a deep blue is lifted); see appearance-color-oklch.test.cjs.
test("the interface uses the readable accent against the theme's surface; visualizers keep the chosen colour", () => {
  const app = readAppSource();
  // 2.18.40: the accent may follow the cover or Windows (accentTarget / visualizerAccent,
  // both state.accent with the default manual source), and useSteppedAccent writes
  // --accent (readable) and --accent-raw (as chosen) onto the shell; see
  // appearance-color-accent-source.test.cjs.
  const pale = mountShellAccent({ state: { accent: "#f2f0b0", uiSettings: { accentSource: "manual" } }, lightTheme: true, lightSurface: "#ffffff", motionEnabled: true, reducedMotion: false }).result;
  assert.equal(pale.interfaceAccent, color.readableAccent("#f2f0b0", "#ffffff"));
  assert.notEqual(pale.interfaceAccent, "#f2f0b0");
  assert.equal(pale.accentTarget, "#f2f0b0", "the visualizers' colour");
  const hook = read("src/app/useSteppedAccent.ts");
  assert.match(hook, /setProperty\("--accent", readableAccent\(raw, surface\)\);\n\s*node\.style\.setProperty\("--accent-raw", raw\);/);
  assert.match(app, /<VisualizerCanvas mode=\{displayedVisualizer\} onFallback=\{showGlFallbackNote\} accent=\{visualizerAccent\}/);
});

test("in the light theme the visualizers are drawn as ink, with no stage or edge", () => {
  const modules = read("src/styles/workspace-modules.css");
  assert.match(modules, /\.app-shell\.visual-light:not\(\.has-custom-background\):not\(\.obs-mode\) \.visualizer-transition-layer:not\(\.visual-mode-studioVu\):not\(\.visual-mode-liquidAurora\) \.visualizer-canvas:not\(\[data-aurora="true"\]\) \{\s*filter: invert\(1\) hue-rotate\(180deg\) saturate\(1\.45\) contrast\(\.86\) var\(--visual-bloom,\);\s*\}/);
  // The dark stage that read as an old TV set is gone.
  assert.doesNotMatch(modules, /#08141a|deep-space screen/);
  // The page tells the scene, which paints the black hole's silhouette to show dark after inversion.
  const app = readAppSource();
  assert.match(app, /const visualizerInk = shellLight && aurora\.palette\.preset === "theme" && !studio\.options\s*&& \(fixedShell \? displayedVisualizer !== "liquidAurora" : !customBackgroundActive\) && !state\.obsMode;/);
  assert.match(app, /interactive=\{visualizerInteractive\} ink=\{visualizerInk\} \/>/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  assert.match(canvas, /backgroundOpacity, interactive, ink,\s*settings:/);
  assert.match(canvas, /playbackActive, visible, interactive, ink,/);
  assert.match(read("src/visualizers/visualizerScene.ts"), /const shade = \(red: number, green: number, blue: number, alpha: number\) => options\.ink\s*\? `rgba\(\$\{255 - red\}/);
});

test("dark visualizers reveal the window between stars", () => {
  const css = readGlobalStyles();
  assert.match(css, /\.visual-area \.visualizer-canvas\s*\{\s*background: transparent;/);
  assert.doesNotMatch(css, /\.theme-dark[^{}]*\.visualizer-canvas\s*\{[^}]*background[^;]*gradient/);
  const shader = read("src/visualizers/scenes/celestialShaders.ts").split("export const galaxyFragment")[1].split("export const horizonFragment")[0];
  assert.match(shader, /result\s*=\s*light\(c,\s*0\.\);/);
});
