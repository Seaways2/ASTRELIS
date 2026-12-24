// window:* handlers with the real WindowModes and WindowSurface behind them:
// who may resize, shape or rename the window, and what the modes leave behind.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");

function harness({ fullscreen = false } = {}) {
  const handlers = new Map(), calls = [], outlines = [], bands = [];
  const mainFrame = {}, webContents = { mainFrame };
  const window = {
    webContents, maximized: false, top: false, isDestroyed: () => false, isMaximized: () => window.maximized,
    getBounds: () => ({ x: 10, y: 20, width: 900, height: 600 }), minimize: () => calls.push(["minimize"]), close: () => calls.push(["close"]),
    setIgnoreMouseEvents: (...args) => calls.push(["ignoreMouse", ...args]), isAlwaysOnTop: () => window.top, setAlwaysOnTop(on) { window.top = on; },
    setMinimumSize() {}, setSize() {}, setResizable() {}, setBounds() {}, setHasShadow() {}, setBackgroundMaterial() {}
  };
  const nativeTheme = { themeSource: "system" };
  const fakes = {
    electron: {
      nativeTheme, screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 2200, height: 1400 } }) },
      ipcMain: { on: (channel, handler) => handlers.set(channel, handler), handle: (channel, handler) => handlers.set(channel, handler) }
    },
    modules: {
      nativeWindowOutline: { applyNativeWindowOutline: (_window, _covers, raised) => outlines.push(raised), setNativeAccentAcrylic() {}, setNativeAccentBlur() {}, restoreNativeTransparency() {} },
      pawOutline: { attachPawOutline: (_window, refresh) => {
        const controller = fraction => { bands.push(fraction); refresh(); return fraction > 0; };
        return Object.assign(controller, { raised: () => bands.at(-1) > 0, sync() {} });
      } }
    },
    globals: { process: { platform: "win32", env: {} } }
  };
  let mainWindow = window;
  const getMainWindow = () => mainWindow, sendToMainWindow = (...args) => calls.push(["send", ...args]);
  const windowResize = { begin: edge => calls.push(["begin", edge]), update: () => calls.push(["update"]), end: () => calls.push(["end"]) };
  const windowModes = new (loadMainModule("windowModes").WindowModes)({
    getMainWindow, windowResize, sendToMainWindow, syncWindowFit() {}, windowSnapshot: () => ({}), windowState: { enterMode() {}, leaveMode: () => undefined }
  });
  const windowSurface = new (loadMainModule("windowSurface", fakes).WindowSurface)({
    getMainWindow, isImmersive: () => windowModes.immersive, isInFullscreen: () => fullscreen, writeLog() {}
  });
  loadMainModule("ipc/windowControlsIpc", fakes).registerWindowControlsIpc({
    getMainWindow, windowModes, windowSurface, windowResize,
    toggleMaximize: (target, source) => calls.push(["toggle", target === window, source]),
    rememberNormalSize: size => calls.push(["size", size]), setDisplayLanguage: language => calls.push(["language", language])
  });
  const trusted = { sender: webContents, senderFrame: mainFrame };
  return {
    window, windowModes, windowSurface, nativeTheme, calls, outlines, bands, trusted,
    strangers: [{ sender: {}, senderFrame: mainFrame }, { sender: webContents, senderFrame: {} }, { sender: webContents, senderFrame: null }],
    closeWindow: () => { mainWindow = null; },
    send: (channel, event, ...args) => handlers.get(channel)(event, ...args),
    take: () => calls.splice(0)
  };
}

test("only the app page's top frame may resize, shape or name the window", () => {
  const h = harness();
  h.windowModes.setImmersive(true); h.take();
  for (const event of h.strangers) {
    h.send("window:resize-start", event, "e"); h.send("window:resize-move", event); h.send("window:resize-end", event);
    h.send("window:display-language", event, "ja-JP");
    assert.equal(h.send("window:paw-band", event, .2), false);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.bands, []);
  h.send("window:resize-start", h.trusted, "e"); h.send("window:resize-move", h.trusted); h.send("window:resize-end", h.trusted);
  assert.deepEqual(h.take(), [["begin", "e"], ["update"], ["end"]], "immersive mode resizes without changing the remembered floating size");
  h.send("window:display-language", h.trusted, "fr-FR");
  assert.deepEqual(h.calls, []);
  h.send("window:display-language", h.trusted, "ja-JP");
  assert.deepEqual(h.take(), [["language", "ja-JP"]]);
});

test("outside immersive mode only a raised paw title bar resizes, and only from the top edge", () => {
  const h = harness();
  h.send("window:resize-start", h.trusted, "n");
  assert.deepEqual(h.calls, [], "Windows' own border does it");
  h.send("window:glass", h.trusted, "none");
  assert.equal(h.send("window:paw-band", h.trusted, .2), true);
  for (const edge of ["n", "ne", "nw", "e", "s", "sw"]) h.send("window:resize-start", h.trusted, edge);
  assert.deepEqual(h.take(), [["begin", "n"], ["begin", "ne"], ["begin", "nw"]]);
  h.send("window:resize-move", h.trusted);
  assert.deepEqual(h.take(), [["update"], ["size", { width: 900, height: 600 }]]);
  h.window.maximized = true;
  h.send("window:resize-move", h.trusted);
  assert.deepEqual(h.take(), [["update"]], "a maximized size is not the floating size");
});

test("the paw band needs a transparent window that is neither immersive nor fullscreen", () => {
  const h = harness();
  h.send("window:paw-band", h.trusted, .2);
  h.send("window:glass", h.trusted, "none");
  h.send("window:paw-band", h.trusted, .2);
  assert.equal(h.outlines.at(-1), true, "the native outline is told about raised ears");
  h.windowModes.setImmersive(true);
  h.send("window:paw-band", h.trusted, .2);
  assert.deepEqual(h.bands, [0, .2, 0], "mica draws no band, nor does immersive mode");
  const full = harness({ fullscreen: true });
  full.send("window:glass", full.trusted, "none");
  full.send("window:paw-band", full.trusted, .2);
  assert.deepEqual(full.bands, [0]);
});

test("click-through reports its state, and the bypass works only while it is on", () => {
  const h = harness();
  h.send("window:click-through-bypass", h.trusted, true);
  assert.deepEqual(h.calls, []);
  h.send("window:click-through", h.trusted, true);
  assert.deepEqual(h.take(), [["end"], ["ignoreMouse", true, { forward: true }], ["send", "window:click-through-state", true]]);
  h.send("window:click-through-bypass", h.trusted, true); h.send("window:click-through-bypass", h.trusted, false);
  assert.deepEqual(h.take(), [["ignoreMouse", false, { forward: true }], ["ignoreMouse", true, { forward: true }]]);
});

test("the titlebar buttons and the theme act on the window that exists", () => {
  const h = harness();
  h.send("window:minimize", h.trusted); h.send("window:maximize", h.trusted); h.send("window:close", h.trusted);
  assert.deepEqual(h.take(), [["minimize"], ["toggle", true, "button"], ["close"]]);
  h.send("window:theme", h.trusted, "light");
  assert.equal(h.nativeTheme.themeSource, "light");
  h.closeWindow();
  for (const channel of ["window:minimize", "window:maximize", "window:close"]) h.send(channel, h.trusted);
  assert.equal(h.send("window:paw-band", h.trusted, .2), false);
  assert.deepEqual(h.calls, []);
});
