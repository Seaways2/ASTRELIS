// Files opened from Explorer or the command line wait in one queue until the
// page says it can take them (electron/externalOpenQueue.ts).
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");

function harness({ initial = [], window = {} } = {}) {
  const timers = [], cleared = [], events = [], handlers = new Map();
  let mainWindow = window && { isDestroyed: () => false, webContents: { name: "page" }, ...window };
  const deps = {
    getMainWindow: () => mainWindow, showMainWindow: () => events.push(["show"]),
    authorizeFile: file => events.push(["authorize", file]),
    sendToMainWindow: (channel, files) => events.push([channel, files]), writeLog: (level, message) => events.push(["log", message])
  };
  const globals = {
    setTimeout: (callback, ms) => { const timer = { callback, ms }; timers.push(timer); return timer; },
    clearTimeout: timer => cleared.push(timer)
  };
  const queue = new (loadMainModule("externalOpenQueue", { globals }).ExternalOpenQueue)(initial, deps);
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler), on: (channel, handler) => handlers.set(channel, handler) };
  loadMainModule("ipc/externalOpenIpc", { electron: { ipcMain } }).registerExternalOpenIpc({ ...deps, externalOpens: queue });
  return {
    queue, events, timers, cleared, setWindow: value => { mainWindow = value; },
    ready: (event = { sender: mainWindow?.webContents }) => handlers.get("external-open:ready")(event),
    result: (...args) => handlers.get("external-open:result")({}, ...args),
    sent: () => events.filter(([name]) => name === "external-open-files").map(([, files]) => files)
  };
}

test("files from the command line wait for the page and are authorised before it hears of them", () => {
  const h = harness({ initial: ["C:/a.flac", "C:/b.flac"] });
  assert.deepEqual(h.events, []);
  assert.deepEqual(h.ready(), { ok: true });
  assert.deepEqual(h.events, [["authorize", "C:/a.flac"], ["authorize", "C:/b.flac"],
    ["log", "External open dispatched: 2 audio file(s)"], ["external-open-files", ["C:/a.flac", "C:/b.flac"]]]);
  h.ready();
  assert.equal(h.sent().length, 1, "each file is handed over once");
});

test("a selection opened one process per file arrives as one ordered batch without duplicates", () => {
  const h = harness();
  h.ready();
  h.queue.queue(["C:/One.flac"]); h.queue.queue(["C:/two.flac"]); h.queue.queue(["c:/one.FLAC"]);
  assert.deepEqual(h.sent(), [], "nothing before the batch window ends");
  assert.deepEqual(h.timers.map(timer => timer.ms), [120, 120, 120]);
  assert.deepEqual(h.cleared, h.timers.slice(0, 2), "each file restarts the window");
  h.timers.at(-1).callback();
  assert.deepEqual(h.sent(), [["c:/one.FLAC", "C:/two.flac"]]);
  assert.equal(h.events.filter(([name]) => name === "show").length, 3, "an open always brings the window up");
});

test("a page that reloads gets nothing until it reports ready again", () => {
  const h = harness();
  h.ready();
  h.queue.rendererLoading();
  h.queue.queue(["C:/a.flac"]);
  h.timers.at(-1).callback();
  assert.deepEqual(h.sent(), []);
  h.ready();
  assert.deepEqual(h.sent(), [["C:/a.flac"]]);
});

test("without a window the files are kept, and startup is not asked to show one", () => {
  const h = harness({ window: null });
  h.queue.queue([]);
  assert.equal(h.timers.length, 0, "no files, nothing to do");
  h.queue.queue(["C:/a.flac"]);
  h.timers.at(-1).callback();
  assert.deepEqual(h.events, []);
  h.setWindow({ isDestroyed: () => true, webContents: {} });
  h.queue.rendererReady();
  assert.deepEqual(h.sent(), [], "a destroyed window cannot take them either");
  h.setWindow({ isDestroyed: () => false, webContents: {} });
  h.queue.rendererReady();
  assert.deepEqual(h.sent(), [["C:/a.flac"]]);
});

test("only the app's own page can mark itself ready", () => {
  const h = harness({ initial: ["C:/a.flac"] });
  h.ready({ sender: { name: "another page" } });
  assert.deepEqual(h.events, []);
  h.result("7 files", 1);
  assert.deepEqual(h.events, [["log", "External open completed: 0 audio file(s), playing=true"]]);
});
