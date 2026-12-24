// 2.18.41: the native plugin windows' title bar follows the player's dark/light
// mode and theme accent (the user: no acrylic needed, but follow the colours).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { readAppSource } = require("../renderer/helpers/appSource.cjs");
const { mountHook } = require("../renderer/helpers/hook-harness.cjs");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

const load = () => {
  const listeners = new Map();
  const changes = [];
  const mainFrame = {};
  const window = { webContents: { mainFrame } };
  const electron = { ipcMain: { on: (channel, listener) => listeners.set(channel, listener) } };
  const file = path.join(root, "dist-electron/ipc/pluginWindowAppearanceIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  try {
    const loaded = require(file);
    loaded.registerPluginWindowAppearanceIpc({ getMainWindow: () => window, onChange: value => changes.push(value) });
    const send = (value, event = { sender: window.webContents, senderFrame: mainFrame }) => listeners.get("window:plugin-appearance")(event, value);
    return { loaded, changes, send, window };
  } finally { Module._load = originalLoad; }
};

test("appearance reports are checked field by field; a bad field keeps the previous value", () => {
  const { loaded } = load();
  const base = loaded.DEFAULT_PLUGIN_WINDOW_APPEARANCE;
  assert.deepEqual(base, { theme: "dark", accent: "#39d9e9", accentText: "#72dce7" });
  assert.deepEqual(loaded.normalizePluginWindowAppearance({ theme: "light", accent: "#D9A441", accentText: "#8a5a00" }),
    { theme: "light", accent: "#d9a441", accentText: "#8a5a00" });
  assert.deepEqual(loaded.normalizePluginWindowAppearance({ theme: "sepia", accent: "blue", accentText: "#12345" }), base);
  assert.deepEqual(loaded.normalizePluginWindowAppearance("garbage"), base);
  assert.deepEqual(loaded.normalizePluginWindowAppearance({ accent: 0x123456 }, { theme: "light", accent: "#111111", accentText: "#222222" }),
    { theme: "light", accent: "#111111", accentText: "#222222" });
  assert.equal(loaded.pluginWindowEditorArgument(base), "dark,#39d9e9,#72dce7");
});

test("only the main window's top frame may report, and only real changes reach the host", () => {
  const { loaded, changes, send, window } = load();
  send({ theme: "light", accent: "#d9a441", accentText: "#8a5a00" }, { sender: window.webContents, senderFrame: {} });
  send({ theme: "light", accent: "#d9a441", accentText: "#8a5a00" }, { sender: {}, senderFrame: window.webContents.mainFrame });
  assert.equal(changes.length, 0);
  send({ theme: "light", accent: "#d9a441", accentText: "#8a5a00" });
  send({ theme: "light", accent: "#D9A441", accentText: "#8a5a00" });
  assert.equal(changes.length, 1);
  assert.deepEqual(loaded.currentPluginWindowAppearance(), { theme: "light", accent: "#d9a441", accentText: "#8a5a00" });
  assert.equal(loaded.pluginWindowEditorArgument(), "light,#d9a441,#8a5a00");
});

test("every editor command and the --editor process carry the theme; the push never starts a host", () => {
  const main = readMainProcessSource();
  assert.equal((main.match(/type: "editor", id: value, owner: mainWindowHandle\(\), appearance: currentPluginWindowAppearance\(\)/g) || []).length, 1);
  assert.match(main, /command\.type === "editor" \? \{ \.\.\.command, owner: mainWindowHandle\(\), appearance: currentPluginWindowAppearance\(\) \}/);
  assert.match(main, /"--editor", pluginPath, [^\]]*String\(mainWindowHandle\(\)\), pluginWindowEditorArgument\(\)\]/);
  assert.match(main, /registerPluginWindowAppearanceIpc\(\{ getMainWindow: \(\) => mainWindow, onChange: appearance => pushPluginWindowStyle/);
  const engine = read("electron/nativePlaybackEngine.ts");
  const push = engine.slice(engine.indexOf("export function pushPluginWindowStyle"), engine.indexOf("/** Current crash and output-health state"));
  assert.match(push, /playbackEngineGate\?\.current\(\)/);
  assert.match(push, /isEngineAlive\(engine\)/);
  assert.match(push, /type: "window-style"/);
  assert.doesNotMatch(push, /acquireEngine|sendPlaybackCommand|forwardPlaybackCommand/);
});

test("the native host draws the title bar from the appearance, not fixed colours", () => {
  const style = read("native-host/src/PluginWindowStyle.h");
  const titleBar = style.slice(style.indexOf("void drawDocumentWindowTitleBar"), style.indexOf("private:\n    PluginWindowAppearance current;"));
  const button = style.slice(style.indexOf("inline void PluginFrameButton::paintButton"), style.indexOf("inline void applyPluginWindowAppearance"));
  for (const part of [titleBar, button]) assert.doesNotMatch(part, /0xff72dce7|0x3039d9e9/);
  // 2.18.43: one flat theme-accent fill, no gradient (user); text and buttons pick dark ink or white for contrast.
  assert.doesNotMatch(titleBar, /Gradient/);
  assert.match(titleBar, /const auto fill = current\.titleBar\(\);\s*g\.fillAll\(fill\);/);
  assert.match(titleBar, /PluginWindowAppearance::inkOn\(fill\)/);
  assert.match(style, /juce::Colour titleBar\(\) const \{ return accent; \}/);
  // The bar and its buttons share one fill and one ink (JUCE's last title-bar argument is not the focus).
  assert.match(button, /const auto fill = a\.titleBar\(\);\s*const auto ink = PluginWindowAppearance::inkOn\(fill\);/);
  assert.doesNotMatch(titleBar + button, /isActiveWindow/);
  // Repainting changes colours only: no new peer, no LookAndFeel swap, the window stays opaque.
  const apply = style.slice(style.indexOf("inline void applyPluginWindowAppearance"), style.indexOf("inline void configurePluginPin"));
  assert.doesNotMatch(apply, /setOpaque|setLookAndFeel|sendLookAndFeelChange|addToDesktop/);
  const engine = read("native-host/src/PlaybackEngine.cpp");
  assert.match(engine, /if \(type == "window-style"\) \{\s*windowAppearance = PluginWindowAppearance::fromVar\(object->getProperty\("appearance"\)\);\s*for \(auto& window : editorWindows\) window->applyAppearance\(windowAppearance\);/);
  assert.match(engine, /std::make_unique<EnginePluginWindow>\(\*plugin\.instance, owner, plugin\.id, windowAppearance\)/);
  const host = read("native-host/src/Main.cpp");
  assert.match(host, /argc >= 6 \? PluginWindowAppearance::fromArgument\(juce::String::fromUTF8\(argv\[5\]\)\)/);
});

test("the renderer reports dark/light, the theme accent and the readable accent as hex", () => {
  const app = readAppSource();
  assert.match(app, /const chromeAccent = shell\?\.accent \?\? interfaceAccent/);
  assert.match(app, /const shellLight = shell\?\.light \?\? lightTheme/);
  const sent = [];
  const props = { state: { obsMode: false, uiSettings: { glassMaterial: "none", colorMode: "dark" } }, shell: null, fixedShell: false, shellLight: false, lightTheme: false,
    accentTarget: "rgb(16, 32, 110)", chromeAccent: "#8899ff", lowPerformanceMode: false, customBackgroundActive: false };
  const appearance = mountHook({ file: "src/hooks/useWindowAppearance", globals: {
    window: { desktop: { setWindowGlass() {}, setColorTheme() {}, setPluginWindowAppearance: value => sent.push(value) } }, document: { documentElement: { style: {} } } } }, props);
  assert.deepEqual(sent, [{ theme: "dark", accent: "#10206e", accentText: "#8899ff" }]);
  appearance.update({ ...props, customBackgroundActive: true });
  assert.equal(sent.length, 1, "only a change of the theme is sent");
  // Each of the four values is one; a skin's own accent goes before the chosen one.
  appearance.update({ ...props, shellLight: true });
  appearance.update({ ...props, shellLight: true, accentTarget: "#112233" });
  appearance.update({ ...props, shellLight: true, accentTarget: "#112233", chromeAccent: "#445566" });
  appearance.update({ ...props, shellLight: true, accentTarget: "#112233", chromeAccent: "#445566", shell: { accent: "#778899" } });
  assert.deepEqual(sent.slice(1).map(value => [value.theme, value.accent, value.accentText]),
    [["light", "#10206e", "#8899ff"], ["light", "#112233", "#8899ff"], ["light", "#112233", "#445566"], ["light", "#778899", "#445566"]]);
  assert.match(read("electron/preload.ts"), /setPluginWindowAppearance: \(appearance: [^)]*\) => ipcRenderer\.send\("window:plugin-appearance", appearance\)/);
});
