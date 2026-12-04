// 2.18.40: the accent can follow the cover art or the Windows accent colour.
// "Manual" stays the default so nothing changes for existing users, and the
// chosen accent is never overwritten by the dynamic one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("the accent source is a validated ui setting that defaults to manual", () => {
  const store = read("src/stores/playerStore.ts");
  assert.match(store, /export type AccentSource = "manual" \| "cover" \| "system";/);
  assert.match(store, /accentSource: AccentSource;/);
  assert.match(store, /colorMode: "dark",\n  accentSource: "manual",/);
  assert.match(store, /accentSource: stored\.accentSource === "cover" \|\| stored\.accentSource === "system" \? stored\.accentSource : "manual",/);
  // The chosen accent keeps its own key and is only written by setAccent.
  assert.equal((store.match(/localStorage\.setItem\("auralis\.accent"/g) || []).length, 1);
});

test("the app derives the accent without writing it back", () => {
  const app = read("src/App.tsx");
  assert.match(app, /const systemAccent = useSystemAccent\(accentSource === "system"\);/);
  assert.match(app, /const coverAccentColors = useCoverPalette\(displayCover, accentSource === "cover"\);/);
  assert.match(app, /const accentTarget = accentSource === "system" \? systemAccent \?\? state\.accent\n\s*: accentSource === "cover" \? \(coverAccentColors && coverAccent\(coverAccentColors\)\) \?\? state\.accent\n\s*: state\.accent;/);
  // Stepped only for a dynamic source and with motion allowed.
  assert.match(app, /useSteppedColors\(\[accentTarget\], accentSource !== "manual" && motionEnabled && !reducedMotion\)/);
  assert.doesNotMatch(app, /setAccent\((effectiveAccent|accentTarget|systemAccent)/);
  // Workers and the visualizer scene take the final colour once, not every step.
  assert.match(app, /<AmbientBackground[^>]*\n\s*accent=\{ambientAccent\}/);
  assert.match(app, /<VisualizerCanvas mode=\{state\.visualizer\} accent=\{accentTarget\}/);
  assert.match(app, /<AtmosphereLayer accent=\{accentTarget\}/);
  assert.match(app, /"--meter-peak": contrastPeakColor\(effectiveAccent\),/);
});

test("the setting row sits on the theme card in all three languages", () => {
  const row = read("src/components/AccentSourceSetting.tsx");
  assert.match(row, /<span className="setting-title"><b>\{t\("appearance\.accentSource"\)\}<\/b><Hint>\{t\("appearance\.accentSourceHint"\)\}<\/Hint><\/span>/);
  assert.match(row, /const SOURCES: AccentSource\[\] = \["manual", "cover", "system"\];/);
  assert.match(read("src/components/WorkspacePage.tsx"), /<div className="appearance-controls accent-source-controls"><AccentSourceSetting \/><\/div>\n\s*<div className="theme-swatches">/);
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
});
