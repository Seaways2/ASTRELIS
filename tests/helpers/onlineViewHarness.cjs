// The embedded YouTube Music view (electron/onlineView.ts) and its IPC
// (electron/ipc/onlineViewIpc.ts), run for real against a fake Electron.
const { EventEmitter } = require("node:events");
const { loadMainModule } = require("./loadMainModule.cjs");

class FakeContents extends EventEmitter {
  constructor(session) {
    super();
    Object.assign(this, { session, loaded: [], scripts: [], sent: [], muted: undefined, zoom: 1, destroyed: false, reloads: 0, url: "" });
    this.navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  }
  setBackgroundThrottling() {} setWindowOpenHandler(handler) { this.windowOpen = handler; }
  setZoomFactor(zoom) { this.zoom = zoom; } getZoomFactor() { return this.zoom; }
  setAudioMuted(muted) { this.muted = muted; } isDestroyed() { return this.destroyed; } close() { this.destroyed = true; }
  getURL() { return this.url; } getTitle() { return "title"; } isLoading() { return false; } getOSProcessId() { return 7; }
  loadURL(url) { this.loaded.push(url); this.url = url; return Promise.resolve(); }
  reload() { this.reloads++; } send(...args) { this.sent.push(args); }
  executeJavaScript(code) { this.scripts.push(code); return Promise.resolve(this.answer?.(code)); }
}

function onlineViewHarness({ enabled = true, signedIn = false } = {}) {
  const sent = [], log = [], opened = [], views = [], handles = new Map(), listeners = new Map(), cookieQueries = [];
  const state = { enabled, signedIn, cleared: 0 };
  const cookies = new EventEmitter();
  cookies.get = async query => { cookieQueries.push(query); return state.signedIn ? [{ name: "SAPISID", value: "secret" }] : []; };
  const partitions = new Set();
  const partition = {
    cookies, clearStorageData: async () => { state.cleared++; },
    setPermissionRequestHandler: handler => { partition.onRequest = handler; },
    setPermissionCheckHandler: handler => { partition.onCheck = handler; },
    setDevicePermissionHandler: handler => { partition.onDevice = handler; }
  };
  class WebContentsView {
    constructor(options) { this.options = options; this.webContents = new FakeContents(partition); this.visible = undefined; views.push(this); }
    setBackgroundColor() {} setVisible(visible) { this.visible = visible; } setBounds(bounds) { this.bounds = bounds; }
  }
  const children = new Set();
  const page = { mainFrame: {}, getZoomFactor: () => state.zoom ?? 1, getOSProcessId: () => 1 };
  const window = {
    webContents: page, isDestroyed: () => false, getContentSize: () => [1000, 700],
    contentView: { addChildView: view => children.add(view), removeChildView: view => children.delete(view) }
  };
  const electron = {
    WebContentsView, session: { fromPartition: name => { partitions.add(name); return partition; } },
    shell: { openExternal: url => { opened.push(url); } },
    ipcMain: { handle: (channel, handler) => handles.set(channel, handler), on: (channel, handler) => listeners.set(channel, handler) }
  };
  // One module instance for both, as in the app.
  const view = loadMainModule("onlineView", { electron });
  const deps = {
    getMainWindow: () => window, sendToMainWindow: (...args) => sent.push(args), writeLog: (level, message) => log.push(`${level} ${message}`)
  };
  const online = view.createOnlineView(deps);
  loadMainModule("ipc/onlineViewIpc", { electron, modules: { onlineView: view } })
    .registerOnlineViewIpc({ ...deps, online, youtubeEnabled: () => state.enabled });
  const app = { sender: page, senderFrame: page.mainFrame };
  return {
    online, view, window, page, state, sent, log, opened, views, children, handles, listeners, cookies, cookieQueries, partition, partitions, app,
    /** What the embedded page itself sends, from a frame at `url`. */
    embedded: (url = "https://music.youtube.com/watch?v=x") => ({ sender: views.at(-1)?.webContents, senderFrame: { url } }),
    invoke: (channel, ...args) => handles.get(channel)(app, ...args),
    emit: (channel, ...args) => listeners.get(channel)(app, ...args),
    channels: () => sent.map(([channel]) => channel)
  };
}

const bounds = { x: 10, y: 20, width: 400, height: 300 };
/** Lets promise chains without timers finish. */
const settle = () => new Promise(resolve => setImmediate(resolve));

module.exports = { onlineViewHarness, bounds, settle };
