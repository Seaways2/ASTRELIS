// Main-window lifecycle in electron/main.ts, run in a vm against a fake
// BrowserWindow that emulates the transparent-window maximize measured on Electron 33:
// isMaximized() means "bounds equal the work area (and not minimized)", and the
// restore rectangle is empty until maximize() records it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");
const { readMainProcessSource } = require("../helpers/mainProcessSource.cjs");

const mainSource = fs.readFileSync(path.resolve(__dirname, "../../electron/main.ts"), "utf8");
function sourceBlock(startText, endText) {
  const start = mainSource.indexOf(startText), end = mainSource.indexOf(endText, start);
  assert.ok(start >= 0 && end > start, `${startText} .. ${endText}`);
  return ts.transpileModule(mainSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
}
const same = (a, b) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

function harness(t, { work = { x: 0, y: 0, width: 1280, height: 672 }, stored, preferences = {}, startupComplete = true, snapEnabled = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-window-startup-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const stateFile = path.join(directory, "window-state.json");
  if (stored) fs.writeFileSync(stateFile, JSON.stringify(stored));
  const display = { bounds: { ...work, height: work.height + 48 }, workArea: work };
  const timers = new Set(), immediates = [], constructed = [], handlers = new Map();
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super(); constructed.push(this); this.options = options;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      this.restoreRect = { x: 0, y: 0, width: 0, height: 0 };
      this.minimized = false; this.top = undefined;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = () => {};
      this.webContents.isDestroyed = () => false;
    }
    loadFile() {} loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; } isFullScreen() { return false; } isMinimized() { return this.minimized; }
    isMaximized() { return !this.minimized && same(this.bounds, work); }
    getBounds() { return { ...this.bounds }; }
    getNormalBounds() { return this.isMaximized() ? { ...this.restoreRect } : { ...this.bounds }; }
    maximize() { if (this.isMaximized()) return; this.restoreRect = { ...this.bounds }; this.bounds = { ...work }; this.emit("maximize"); this.emit("resize"); }
    unmaximize() { if (!this.isMaximized()) return; this.bounds = { ...this.restoreRect }; this.emit("unmaximize"); this.emit("resize"); }
    setBounds(bounds) {
      const next = { ...this.bounds, ...bounds };
      // Windows applies the minimum size (640x400 DIP here).
      this.bounds = { ...next, width: Math.max(next.width, 640), height: Math.max(next.height, 400) };
      this.emit("resize");
    }
    setSize(width, height) { this.bounds = { ...this.bounds, width, height }; this.emit("resize"); }
    setAlwaysOnTop(on, level) { this.top = [on, level]; } isAlwaysOnTop() { return Boolean(this.top?.[0]); }
    setMinimumSize() {} setResizable() {}
    hookWindowMessage(message, callback) { (this.hooks ||= {})[message] = callback; } setHasShadow() {} setBackgroundMaterial() {}
    showInactive() { this.visible = true; } hide() { this.visible = false; } destroy() { this.destroyed = true; }
    // Any z-order call is recorded: a drag must never restack the main window.
    moveAbove(id) { (this.restacked ||= []).push(["moveAbove", id]); } moveTop() { (this.restacked ||= []).push(["moveTop"]); }
    getMediaSourceId() { return "window:1:0"; }
    setIgnoreMouseEvents() {} setFocusable() {} setSkipTaskbar() {} setOpacity() {} blur() {}
    show() { this.shown = (this.shown || 0) + 1; } focus() {} restore() { this.minimized = false; this.emit("restore"); }
  }
  const preferencesState = { alwaysOnTop: false, rememberWindowState: true, mediaKeysEnabled: true, closeBehavior: "tray", ...preferences };
  const windowFit = require("../../dist-electron/windowFit");
  const machine = require("../../dist-electron/windowStateMachine");
  const screen = { on() {}, removeListener() {}, getDisplayMatching: () => display, getAllDisplays: () => [display],
    getCursorScreenPoint: () => ({ ...context.cursor }), getDisplayNearestPoint: () => display };
  const fakeSetImmediate = callback => immediates.push(callback);
  // main.ts's own wiring of the window's modes, surface and caption drags runs below, with the real classes.
  const fakes = {
    electron: {
      BrowserWindow: FakeWindow, screen,
      ipcMain: { on: (name, handler) => handlers.set(name, handler), handle: (name, handler) => handlers.set(name, handler) }
    },
    modules: {
      nativeWindowOutline: { applyNativeWindowOutline() {}, setNativeAccentAcrylic() {}, setNativeAccentBlur() {}, restoreNativeTransparency() {} },
      windowDragSnap: { ...require("../../dist-electron/windowDragSnap"), readWindowsSnapEnabled: async () => snapEnabled }
    },
    globals: { setImmediate: fakeSetImmediate, process: { platform: "win32", env: {} } }
  };
  const context = vm.createContext({
    ...windowFit, ...machine,
    ...loadMainModule("captionDragSnap", fakes), ...loadMainModule("windowModes", fakes), ...loadMainModule("windowSurface", fakes),
    ...loadMainModule("ipc/windowControlsIpc", fakes),
    syncWindowFit() {}, windowFitTimer: undefined, windowResize: { end() {} }, displayLog: { schedule() {}, dispose() {} },
    fs, path, pathToFileURL, __dirname: path.resolve(__dirname, "../../dist-electron"),
    process: { env: {}, platform: "win32" }, desktopPreferences: { get: () => ({ ok: true, preferences: preferencesState }) },
    writeLog() {}, sendToMainWindow() {},
    windowStatePath: () => stateFile,
    screen, cursor: { x: 0, y: 0 },
    BrowserWindow: FakeWindow, mainWindow: null, mainWindowStartupComplete: startupComplete, externalOpens: { rendererLoading() {} },
    trayConcealed: false, isQuitting: false,
    resolveAppIconPath: () => null, appTray: { setLanguage() {} }, app: { quit() {} },
    safeExternalUrl: () => false, sameOriginNavigation: () => false, shell: { openExternal() {} },
    online: { scheduleBoundsResync() {} },
    setTimeout: callback => { timers.add(callback); return callback; }, clearTimeout: callback => timers.delete(callback),
    setImmediate: fakeSetImmediate
  });
  vm.runInContext(sourceBlock("function loadWindowState()", "const online = createOnlineView(")
    + sourceBlock("function createWindow()", "const appTray = createAppTray(")
    + sourceBlock("  registerWindowControlsIpc({", "  registerDesktopPreferencesIpc("), context);
  return {
    context, constructed, handlers, stateFile,
    get window() { return context.mainWindow; },
    flush: () => { for (const callback of [...timers]) { timers.delete(callback); callback(); } },
    immediate: () => { for (const callback of immediates.splice(0)) callback(); },
    saved: () => JSON.parse(fs.readFileSync(stateFile, "utf8"))
  };
}

test("a default size larger than the screen opens truly maximized and restores to a centred window (W02/LV03)", t => {
  // 3840x2160@300% or 1920x1080@150%: the 1500x940 default exceeds the 1280x672 DIP work area.
  const h = harness(t);
  h.context.createWindow();
  const w = h.window;
  assert.deepEqual({ x: w.options.x, y: w.options.y, width: w.options.width, height: w.options.height },
    { x: 160, y: 84, width: 960, height: 504 }, "created at the centred floating size");
  assert.equal(w.isMaximized(), true, "then really maximized, so Electron has a restore rectangle");
  w.emit("close", { preventDefault() {} });
  assert.deepEqual(h.saved(), { x: 160, y: 84, width: 960, height: 504, maximized: true });
  h.context.toggleMaximize(w, "button");
  assert.deepEqual(w.bounds, { x: 160, y: 84, width: 960, height: 504 }, "not 640x400 in the top-left corner");
  assert.equal(w.isMaximized(), false);
});

test("even a window that only looks maximized (never maximize()d) restores to a usable size", t => {
  const h = harness(t);
  h.context.createWindow();
  const w = h.window;
  w.restoreRect = { x: 0, y: 0, width: 0, height: 0 }; // what Electron holds before any maximize()
  h.context.toggleMaximize(w, "caption");
  assert.deepEqual(w.bounds, { x: 160, y: 84, width: 960, height: 504 });
});

test("a default size that fits stays a floating window", t => {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 } });
  h.context.createWindow();
  assert.equal(h.window.options.width, 1500);
  assert.equal(h.window.isMaximized(), false);
});

test("only one main window is ever created, also for a second instance during startup (W01)", t => {
  const h = harness(t, { startupComplete: false });
  // second-instance arrives while startup still awaits the library.
  h.context.showMainWindow();
  assert.equal(h.constructed.length, 0, "no window before startup creates it");
  h.context.mainWindowStartupComplete = true;
  h.context.createWindow();
  h.context.createWindow();
  h.context.showMainWindow();
  assert.equal(h.constructed.length, 1);
  assert.equal(h.window.shown, 1);
  const main = mainSource;
  const startup = main.slice(main.indexOf("await Promise.race([libraryRootsReady"));
  assert.ok(startup.indexOf("mainWindowStartupComplete = true;") < startup.indexOf("\n  createWindow();"));
});

test("always-on-top uses a level Windows keeps above the taskbar, at startup and everywhere else (LV04)", t => {
  const h = harness(t, { preferences: { alwaysOnTop: true } });
  h.context.createWindow();
  assert.equal("alwaysOnTop" in h.window.options, false, "the constructor option would use the floating level");
  assert.deepEqual(h.window.top, [true, "pop-up-menu"]);
  const calls = readMainProcessSource().match(/setAlwaysOnTop\([^)]*\)/g).filter(call => !/setAlwaysOnTop\(enabled(?:: boolean)?\)$/.test(call));
  assert.ok(calls.length >= 5);
  for (const call of calls) assert.match(call, /, "pop-up-menu"\)$/, call);
});

test("maximized -> compact -> back returns maximized, and a relaunch from compact mode is maximized (LV05)", t => {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 }, stored: { x: 100, y: 90, width: 1300, height: 850, maximized: true } });
  h.context.createWindow();
  const w = h.window, compact = h.handlers.get("window:compact");
  assert.equal(w.isMaximized(), true);
  compact({}, true);
  assert.deepEqual({ width: w.bounds.width, height: w.bounds.height }, { width: 420, height: 124 });
  assert.deepEqual(w.top, [true, "pop-up-menu"]);
  h.flush();
  assert.deepEqual(h.saved(), { x: 100, y: 90, width: 1300, height: 850, maximized: true });
  compact({}, false);
  assert.equal(w.isMaximized(), true);
  assert.deepEqual(w.restoreRect, { x: 100, y: 90, width: 1300, height: 850 }, "the next restore returns to the floating bounds");
  assert.deepEqual(w.top, [false, "pop-up-menu"]);
});

test("a floating window leaves compact mode floating", t => {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 }, stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  h.context.createWindow();
  const w = h.window, compact = h.handlers.get("window:compact");
  compact({}, true); compact({}, false);
  assert.deepEqual(w.bounds, { x: 100, y: 90, width: 1300, height: 850 });
  assert.equal(w.isMaximized(), false);
});

test("a restore made inside immersive mode stands when leaving it", t => {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 }, stored: { x: 100, y: 90, width: 1300, height: 850, maximized: true } });
  h.context.createWindow();
  const w = h.window, immersive = h.handlers.get("window:immersive");
  assert.equal(w.isMaximized(), true);
  immersive({}, true);
  // The immersive drag zone: double-click restores the window.
  h.context.toggleMaximize(w, "caption");
  assert.equal(w.isMaximized(), false);
  h.flush();
  assert.equal(h.saved().maximized, false, "immersive mode saves the state it is in now");
  immersive({}, false);
  assert.equal(w.isMaximized(), false, "not maximized again");
  assert.deepEqual(w.bounds, { x: 100, y: 90, width: 1300, height: 850 });
  // Maximized in immersive mode and left that way: still maximized afterwards, and saved so.
  immersive({}, true);
  h.context.toggleMaximize(w, "caption");
  h.flush();
  assert.deepEqual(h.saved(), { x: 100, y: 90, width: 1300, height: 850, maximized: true });
  immersive({}, false);
  assert.equal(w.isMaximized(), true);
});

test("the shrunken corner window earlier builds saved is not reused as the floating size (LV03)", t => {
  const h = harness(t, { stored: { x: 0, y: 0, width: 640, height: 400, maximized: true } });
  h.context.createWindow();
  const w = h.window;
  assert.equal(w.isMaximized(), true);
  h.context.toggleMaximize(w, "button");
  assert.deepEqual(w.bounds, { x: 160, y: 84, width: 960, height: 504 });
  // Floating at that size too: it opens centred instead of in the corner.
  const floating = harness(t, { stored: { x: 1, y: 0, width: 641, height: 400, maximized: false } });
  floating.context.createWindow();
  assert.deepEqual(floating.window.bounds, { x: 160, y: 84, width: 960, height: 504 });
  assert.equal(floating.window.isMaximized(), false);
  // A minimum-size window the user placed elsewhere is left alone.
  const placed = harness(t, { stored: { x: 300, y: 200, width: 640, height: 400, maximized: false } });
  placed.context.createWindow();
  assert.deepEqual(placed.window.bounds, { x: 300, y: 200, width: 640, height: 400 });
});

test("minimizing a maximized window keeps maximized:true in window-state.json (LV10)", t => {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 }, stored: { x: 100, y: 90, width: 1300, height: 850, maximized: true } });
  h.context.createWindow();
  const w = h.window;
  const minimize = () => { w.minimized = true; w.emit("minimize"); w.emit("move"); };
  minimize(); // Electron: isMaximized() is false now; getBounds() stays the work area.
  h.flush();
  assert.deepEqual(h.saved(), { x: 100, y: 90, width: 1300, height: 850, maximized: true });
  fs.rmSync(h.stateFile);
  w.restore(); h.flush();
  assert.deepEqual(h.saved(), { x: 100, y: 90, width: 1300, height: 850, maximized: true }, "restoring saves the shown state");
  minimize();
  w.emit("close", { preventDefault() {} });
  assert.equal(h.saved().maximized, true, "closing to the tray while minimized");
});

// Caption drags: Windows' move loop is SC_MOVE|HTCAPTION, then WM_MOVING steps
// (Electron's will-move, which can be prevented), then WM_EXITSIZEMOVE.
function dragHarness(t, options) {
  const h = harness(t, { work: { x: 0, y: 0, width: 2200, height: 1400 }, ...options });
  h.context.createWindow();
  const w = h.window;
  const sysCommand = value => { const buffer = Buffer.alloc(8); buffer.writeUInt32LE(value); w.hooks[0x0112](buffer); };
  return {
    ...h, w,
    begin(cursor) { h.context.cursor = cursor; sysCommand(0xF012); h.immediate(); },
    /** One WM_MOVING step; a step not prevented moves the window by Windows' own rule (offset kept). */
    step(cursor, windowsMovesTo) {
      h.context.cursor = cursor;
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      w.emit("will-move", event, windowsMovesTo);
      if (!event.prevented && windowsMovesTo) { w.bounds = { ...w.bounds, ...windowsMovesTo }; w.emit("move"); }
      return event.prevented;
    },
    end() { w.hooks[0x0232](); h.immediate(); },
    get preview() { return h.constructed[1]; }
  };
}

test("dragging a maximized window down restores it under the cursor; small jitters leave it maximized", t => {
  const d = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: true } });
  assert.equal(d.w.isMaximized(), true);
  d.begin({ x: 1100, y: 20 }); // the middle of the titlebar
  assert.equal(d.step({ x: 1103, y: 22 }), true, "under the drag threshold the window stays put");
  assert.equal(d.w.isMaximized(), true);
  assert.equal(d.step({ x: 1110, y: 200 }), true, "Windows' full-size rectangle is replaced");
  // Half of 1300 left of the cursor, the same 20 DIP below the top.
  assert.deepEqual(d.w.bounds, { x: 460, y: 180, width: 1300, height: 850 });
  assert.equal(d.w.isMaximized(), false);
  d.step({ x: 1210, y: 260 });
  assert.deepEqual(d.w.bounds, { x: 560, y: 240, width: 1300, height: 850 }, "it keeps following the cursor");
  d.end();
  assert.equal(d.w.isMaximized(), false, "dropped in the middle of the screen it stays restored");
  d.flush();
  assert.deepEqual(d.saved(), { x: 560, y: 240, width: 1300, height: 850, maximized: false });
  d.context.toggleMaximize(d.w, "button");
  d.context.toggleMaximize(d.w, "button");
  assert.deepEqual(d.w.bounds, { x: 560, y: 240, width: 1300, height: 850 }, "a later restore returns to where it was dropped");
});

test("a drop on the top edge maximizes, shows the outline meanwhile, and a restore returns to the drop spot on that screen", t => {
  const d = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  d.begin({ x: 700, y: 110 });
  assert.ok(d.preview, "the outline window is made ready when the drag begins");
  assert.equal(d.step({ x: 900, y: 300 }, { x: 300, y: 280 }), false, "a floating window moves as Windows says");
  assert.notEqual(d.preview.visible, true);
  d.step({ x: 900, y: 0 }, { x: 300, y: -20 });
  assert.equal(d.preview.visible, true, "outline shown with the cursor on the top edge");
  assert.deepEqual(d.preview.bounds, { x: 8, y: 8, width: 2184, height: 1384 }, "the work area, inset");
  // A topmost overlay; the main window is never restacked (2.19.8 sank it behind a fullscreen program).
  assert.deepEqual(d.preview.top, [true, "pop-up-menu"]);
  assert.equal(d.w.restacked, undefined);
  d.step({ x: 900, y: 40 }, { x: 300, y: 20 });
  assert.equal(d.preview.visible, false, "and hidden again off the edge");
  d.step({ x: 900, y: 1 }, { x: 300, y: -19 });
  d.end();
  assert.equal(d.preview.visible, false);
  assert.equal(d.w.isMaximized(), true);
  d.flush();
  // Let go at x 300 (window top 19 DIP above the screen): restore there, pulled down onto the screen.
  assert.deepEqual(d.saved(), { x: 300, y: 0, width: 1300, height: 850, maximized: true }, "not where the drag began");
  d.context.toggleMaximize(d.w, "button");
  assert.deepEqual(d.w.bounds, { x: 300, y: 0, width: 1300, height: 850 });
});

test("a drop on a side edge fills that half; dragging it away brings back the size from before", t => {
  const d = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  d.begin({ x: 700, y: 110 });
  d.step({ x: 300, y: 500 }, { x: -300, y: 480 });
  d.step({ x: 0, y: 500 }, { x: -600, y: 480 });
  assert.equal(d.preview.visible, true);
  assert.deepEqual(d.preview.bounds, { x: 8, y: 8, width: 1084, height: 1384 }, "the left half, inset");
  d.end();
  assert.deepEqual(d.w.bounds, { x: 0, y: 0, width: 1100, height: 1400 });
  assert.equal(d.w.isMaximized(), false);
  // Grab the snapped window's titlebar in the middle and pull it away.
  d.begin({ x: 550, y: 20 });
  assert.equal(d.step({ x: 553, y: 22 }), true, "it holds still under the threshold");
  assert.deepEqual(d.w.bounds, { x: 0, y: 0, width: 1100, height: 1400 });
  assert.equal(d.step({ x: 900, y: 300 }), true);
  assert.deepEqual(d.w.bounds, { x: 250, y: 280, width: 1300, height: 850 }, "the size from before the snap, under the cursor");
  d.end();
  // And over to the right edge.
  d.begin({ x: 900, y: 300 });
  d.step({ x: 2199, y: 600 }, { x: 1549, y: 580 });
  d.end();
  assert.deepEqual(d.w.bounds, { x: 1100, y: 0, width: 1100, height: 1400 });
});

test("closing the window ends the drag and destroys the outline", t => {
  const d = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  d.begin({ x: 700, y: 110 });
  d.step({ x: 900, y: 0 }, { x: 300, y: -20 });
  d.w.emit("closed");
  assert.equal(d.preview.destroyed, true);
  d.end();
  assert.equal(d.w.isMaximized(), false, "no drop is left to act on");
});

test("the outline window runs no script, takes no input and goes nowhere", t => {
  const d = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  d.begin({ x: 700, y: 110 });
  assert.deepEqual(d.preview.options.webPreferences, { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false });
  assert.equal(d.preview.options.focusable, false);
  let prevented = 0;
  d.preview.webContents.emit("will-navigate", { preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
});

test("no maximize for a click without a drag, a cancelled drag, Windows' snapping switched off, or compact mode", async t => {
  // A floating window already at the top of the screen, clicked on its top row.
  const click = dragHarness(t, { stored: { x: 100, y: 0, width: 1300, height: 850, maximized: false } });
  click.begin({ x: 700, y: 1 });
  click.end();
  assert.equal(click.w.isMaximized(), false);
  // Esc: Windows puts the window back where the drag began.
  const cancel = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false } });
  cancel.begin({ x: 700, y: 110 });
  cancel.step({ x: 700, y: 0 }, { x: 100, y: -20 });
  cancel.w.bounds = { x: 100, y: 90, width: 1300, height: 850 };
  cancel.end();
  assert.equal(cancel.w.isMaximized(), false);
  // Settings → System → Multitasking → Snap windows off.
  const off = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: false }, snapEnabled: false });
  await new Promise(resolve => setImmediate(resolve));
  off.begin({ x: 700, y: 110 });
  off.step({ x: 700, y: 0 }, { x: 100, y: -20 });
  assert.equal(off.preview, undefined, "no outline either");
  off.end();
  assert.equal(off.w.isMaximized(), false);
  // Compact mode never takes part.
  const compact = dragHarness(t, { stored: { x: 100, y: 90, width: 1300, height: 850, maximized: true } });
  compact.handlers.get("window:compact")({}, true);
  compact.w.maximize(); // filling the screen, a drag would otherwise pull the window off the edge
  compact.begin({ x: 1100, y: 20 });
  assert.equal(compact.step({ x: 1110, y: 200 }), false);
});
