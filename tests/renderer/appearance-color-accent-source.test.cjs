// 2.18.40: the accent can follow the cover art or the Windows accent colour.
// "Manual" stays the default so nothing changes for existing users, and the
// chosen accent is never overwritten by the dynamic one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");
const { moduleLoader, mountHook, mountShellAccent } = require("./helpers/hook-harness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { readPlayerStoreSource } = require("./helpers/playerStoreSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the accent source is a validated ui setting that defaults to manual", () => {
  const types = read("src/stores/player/uiSettings.ts");
  assert.match(types, /export type AccentSource = "manual" \| "cover" \| "system";/);
  assert.match(types, /accentSource: AccentSource;/);
  const sourceOf = accentSource => loadPlayerStore({ initialStorage: [["auralis.ui.settings", JSON.stringify({ accentSource })]] }).store.getState().uiSettings.accentSource;
  for (const [stored, expected] of [["cover", "cover"], ["system", "system"], ["manual", "manual"], [undefined, "manual"], ["neon", "manual"], [1, "manual"]])
    assert.equal(sourceOf(stored), expected, String(stored));
  // The chosen accent keeps its own key and is only written by setAccent.
  const { store, persisted } = loadPlayerStore();
  assert.deepEqual([store.getState().uiSettings.colorMode, store.getState().uiSettings.accentSource], ["dark", "manual"]);
  store.getState().setAccent("#123456");
  store.getState().setUiSetting("accentSource", "cover");
  assert.equal(persisted.get("auralis.accent"), "#123456");
  assert.equal(store.getState().accent, "#123456");
  assert.equal((readPlayerStoreSource().match(/localStorage\.setItem\("auralis\.accent"/g) || []).length, 1);
});

test("the app derives the accent without writing it back", () => {
  const app = readAppSource();
  const { coverAccent, readableAccent } = moduleLoader({})("src/utils/color");
  const props = (accentSource, more = {}) => ({ state: { accent: "#d7dde2", uiSettings: { accentSource } }, displayCover: "cover.jpg",
    lightTheme: false, lightSurface: "#ffffff", motionEnabled: true, reducedMotion: false, ...more });
  const sources = { system: "#0078d4", cover: ["rgb(200, 40, 50)"] };
  const targetOf = (source, more) => mountShellAccent({ ...sources, ...props(source), ...more }).result.accentTarget;
  assert.equal(targetOf("manual"), "#d7dde2");
  assert.equal(targetOf("system"), "#0078d4");
  assert.equal(targetOf("cover"), coverAccent(sources.cover));
  // Without a dynamic colour the chosen one is the fallback.
  assert.equal(targetOf("system", { system: undefined }), "#d7dde2");
  assert.equal(targetOf("cover", { displayCover: undefined }), "#d7dde2");
  assert.equal(targetOf("cover", { cover: ["rgb(120, 120, 122)"] }), "#d7dde2", "a grey cover gives none");
  // Stepped only for a dynamic source, with motion allowed, and not for the
  // first dynamic colour after launch (that would morph on every start).
  const shell = mountShellAccent({ ...sources, ...props("system") });
  assert.deepEqual([shell.steps[0].target, shell.steps[0].animate], ["#0078d4", false]);
  shell.sources.system = "#e81123";
  shell.update();
  assert.deepEqual([shell.steps.at(-1).target, shell.steps.at(-1).animate], ["#e81123", true]);
  for (const still of [{ motionEnabled: false }, { reducedMotion: true }]) {
    shell.update(props("system", still));
    assert.equal(shell.steps.at(-1).animate, false, JSON.stringify(still));
  }
  shell.update(props("manual"));
  assert.deepEqual([shell.steps.at(-1).target, shell.steps.at(-1).animate], ["#d7dde2", false]);
  assert.equal(shell.steps[0].shell, shell.result.shellRef, "written onto the shell element");
  assert.match(app, /<main\n\s*ref=\{shellRef\}/);
  assert.doesNotMatch(app, /setAccent\((accentTarget|systemAccent|dynamicAccent)/);
  // The steps are written onto the shell, not through the style prop (no shell re-render per step).
  assert.doesNotMatch(app, /"--accent(-raw)?":|"--meter-peak":/);
  // Workers take the final colour once, not every step; the ambient backing is
  // only corrected on the light window, as before.
  assert.equal(shell.result.ambientAccent, "#d7dde2");
  shell.update(props("manual", { lightTheme: true }));
  assert.equal(shell.result.ambientAccent, readableAccent("#d7dde2", "#ffffff"));
  assert.notEqual(shell.result.ambientAccent, "#d7dde2");
  assert.match(app, /<AmbientBackground[^>]*\n\s*accent=\{ambientAccent\}/);
  assert.match(app, /<AtmosphereLayer accent=\{accentTarget\}/);
  // The visualizer scene fades to a new accent in place (merged with the visualizer
  // upgrade), so it follows the cover and Windows colours too.
  assert.match(app, /const visualTheme = shell\?\.visual \?\? accentTarget;/);
  const auroras = [];
  const backend = mountHook({ file: "src/hooks/useVisualizerBackend", globals: { window: {} }, stubs: {
    "src/app/AuroraControls": { useAurora: (mode, theme) => { auroras.push([mode, theme]); return { accent: `aurora:${theme}`, prefs: {} }; } },
    "src/app/StarfieldBackend": { useStarfieldBackend() {} }, "src/app/StudioControls": { useStudio() {} }, "src/visualizers/visualizerScene": { GL_VISUALIZER_MODES: ["particleBloom"] }
  } }, { state: { visualizer: "particleBloom", obsMode: false }, glVisualsAvailable: false, visualTheme: "#e81123" });
  assert.deepEqual(auroras[0], ["spectrum", "#e81123"], "the mode that is really drawn, in the theme's colour");
  assert.equal(backend.result.visualizerAccent, "aurora:#e81123");
  assert.match(read("src/visualizers/visualizerScene.ts"), /ACCENT_FADE_STEPS/);
  assert.match(app, /<VisualizerCanvas mode=\{displayedVisualizer\} onFallback=\{showGlFallbackNote\} accent=\{visualizerAccent\}/);
});

test("the shell's accent variables step from a timer, not through React state", () => {
  const hook = read("src/app/useSteppedAccent.ts");
  assert.match(hook, /useLayoutEffect\(/);
  assert.doesNotMatch(hook, /useState/);
  assert.match(hook, /node\.style\.setProperty\("--accent", readableAccent\(raw, surface\)\);/);
  assert.match(hook, /node\.style\.setProperty\("--accent-raw", raw\);/);
  assert.match(hook, /node\.style\.setProperty\("--meter-peak", contrastPeakColor\(raw\)\);/);
  assert.match(hook, /colorStepFrames\(\[from\], \[target\], COLOR_STEPS\)/);
  assert.match(hook, /window\.setTimeout\(tick, COLOR_STEP_MS\)/);
  assert.match(hook, /return \(\) => window\.clearTimeout\(timer\);/);
});

test("the setting row sits on the theme card in all three languages", () => {
  const row = read("src/components/AccentSourceSetting.tsx");
  assert.match(row, /<span className="setting-title"><b>\{t\("appearance\.accentSource"\)\}<\/b><Hint>\{t\("appearance\.accentSourceHint"\)\}<\/Hint><\/span>/);
  assert.match(row, /const SOURCES: AccentSource\[\] = \["manual", "cover", "system"\];/);
  assert.match(read("src/components/WorkspacePage.tsx"), /<div className="appearance-controls accent-source-controls" \{\.\.\.lock\}><AccentSourceSetting \/><\/div>\n\s*<div className="theme-swatches" \{\.\.\.lock\}>/);
  const messages = read("src/i18n/appearance/color.ts");
  const keys = ["appearance.accentSource", "appearance.accentSourceHint", "appearance.accentSource.manual", "appearance.accentSource.cover", "appearance.accentSource.system"];
  const blocks = ["zh-CN", "en-US", "ja-JP"].map(language => messages.split(`"${language}": {`)[1].split("\n  }")[0]);
  for (const block of blocks) for (const key of keys) assert.ok(block.includes(`"${key}":`), key);
});

test("the Windows accent comes from a sender-checked bridge and follows changes", () => {
  const ipc = read("electron/ipc/systemAccentIpc.ts");
  assert.match(ipc, /event\.sender === window!\.webContents && event\.senderFrame === window!\.webContents\.mainFrame/);
  assert.match(ipc, /ipcMain\.handle\("system-accent:get", event => trusted\(event\) \? read\(\) : null\);/);
  assert.match(ipc, /systemPreferences\.on\("accent-color-changed"/);
  assert.match(read("electron/main.ts"), /registerSystemAccentIpc\(\{ getMainWindow: \(\) => mainWindow \}\);/);
  assert.match(read("electron/preload.ts"), /systemAccent: \{\n\s*get: \(\) => ipcRenderer\.invoke\("system-accent:get"\),\n\s*onChanged: \(listener: \(color: string \| null\) => void\) => subscribe\("system-accent:changed", listener\)/);
  const hook = read("src/app/useSystemAccent.ts");
  assert.match(hook, /\/\^#\[0-9a-f\]\{6\}\$\/i\.test\(value\)/);
  assert.match(hook, /return \(\) => \{ live = false; unsubscribe\(\); \};/);
  // A launch starts in the last Windows accent seen instead of switching to it a moment later.
  assert.match(hook, /useState<string \| undefined>\(rememberedAccent\)/);
  assert.match(hook, /localStorage\.setItem\(SYSTEM_ACCENT_STORAGE_KEY, next\)/);
});
