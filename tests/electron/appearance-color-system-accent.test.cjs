// 2.18.40: the "follow Windows" accent source reads systemPreferences.getAccentColor().
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

const load = () => {
  const handlers = new Map();
  const listeners = new Map();
  const sent = [];
  const mainFrame = {};
  const window = { isDestroyed: () => false, webContents: { mainFrame, send: (channel, value) => sent.push([channel, value]) } };
  let accent = "3a7bd5ff";
  const electron = {
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    systemPreferences: { getAccentColor: () => accent, on: (name, listener) => listeners.set(name, listener) }
  };
  const file = path.join(__dirname, "../../dist-electron/ipc/systemAccentIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  try {
    const loaded = require(file);
    loaded.registerSystemAccentIpc({ getMainWindow: () => window });
    return { loaded, handlers, listeners, sent, window, setAccent: value => { accent = value; } };
  } finally { Module._load = originalLoad; }
};

test("the accent colour is normalised to #rrggbb", () => {
  const { loaded } = load();
  assert.equal(loaded.normalizeSystemAccent("3A7BD5FF"), "#3a7bd5");
  assert.equal(loaded.normalizeSystemAccent("#0078d4"), "#0078d4");
  for (const bad of ["", "blue", "12345", 0x0078d4, null, "0078d4ff00"]) assert.equal(loaded.normalizeSystemAccent(bad), null);
});

test("only the main window's top frame may read it, and changes are pushed", () => {
  const { handlers, listeners, sent, window, setAccent } = load();
  const get = handlers.get("system-accent:get");
  assert.equal(get({ sender: window.webContents, senderFrame: window.webContents.mainFrame }), "#3a7bd5");
  assert.equal(get({ sender: window.webContents, senderFrame: {} }), null);
  assert.equal(get({ sender: {}, senderFrame: window.webContents.mainFrame }), null);
  if (process.platform === "win32") {
    setAccent("ff8800ff");
    listeners.get("accent-color-changed")({}, "ff8800ff");
    assert.deepEqual(sent, [["system-accent:changed", "#ff8800"]]);
  }
});
