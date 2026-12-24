// electron/ipc/videoIpc.ts against a fake engine: who may open and control a
// video, what is refused before any engine work, and who holds the output.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");
const real = require("../../dist-electron/videoPlayer.js");

const UNTRUSTED = { ok: false, error: "UNTRUSTED_SENDER" };

function harness() {
  const handles = new Map(), listeners = new Map(), sent = [], log = [], calls = [], surfaces = [];
  const state = { allowed: true, rejected: undefined, dialogs: 0, quitting: false };
  const mainFrame = {}, page = { mainFrame }, app = { sender: page, senderFrame: mainFrame }, stranger = { sender: {}, senderFrame: {} };
  const window = { webContents: page, isDestroyed: () => false, show: () => calls.push("show"), hide: () => calls.push("hide"), focus() {} };
  const players = [];
  class VideoPlayer {
    constructor(executable, logFile, onState) { players.push(this); this.onState = onState; this.state = real.emptyVideoState(); }
    async open(file, direct, parent, playbackToken) {
      calls.push(`open ${file}`);
      if (state.failure) throw new Error(state.failure);
      this.state = { ...this.state, active: true, ready: true, playbackToken };
    }
    async control(action, value) { calls.push(`control ${action} ${value}`); }
    async close() { calls.push("close"); this.state = { ...this.state, active: false, ready: false }; this.onState(this.state); }
    fail(token, error) { calls.push(`fail ${token} ${error}`); }
    async addSubtitle(file) { calls.push(`subtitle ${file}`); }
    dispose() { calls.push("dispose"); }
  }
  class VideoSurface { constructor() { surfaces.push(this); } attach() { return "handle"; } set(bounds) { this.bounds = bounds; } hide() {} }
  const video = loadMainModule("ipc/videoIpc", {
    electron: {
      app: { isPackaged: false, getAppPath: () => "C:\\app", getPath: () => "C:\\userData" },
      dialog: { showOpenDialog: async () => { state.dialogs++; return { canceled: true, filePaths: [] }; } },
      ipcMain: { handle: (channel, handler) => handles.set(channel, handler), on: (channel, handler) => listeners.set(channel, handler) }
    },
    modules: {
      videoPlayer: { ...real, VideoPlayer }, videoSurface: { VideoSurface },
      nativePlaybackEngine: { playbackEngineGate: { current: () => undefined }, sendPlaybackCommand: async command => { calls.push(`host ${command.type}`); return { ok: true }; } },
      vstProfiles: {}, "ipc/pluginWindowAppearanceIpc": {}
    }
  }).registerVideoIpc({
    getMainWindow: () => window, mainWindowHandle: () => 42, getLocalMediaAccess: () => ({ isAllowedAsync: async () => state.allowed, authorizeFile() {} }),
    pluginPolicy: { checkRack: () => state.rejected },
    nativeAudio: { idle: async () => { calls.push("idle"); }, dropPendingAnalysis: () => calls.push("drop analysis"), stopRendererCapture: () => calls.push("stop capture") },
    findFfmpeg: () => "ffmpeg", isQuitting: () => state.quitting,
    trustedCacheRequest: event => event.sender === page && event.senderFrame === mainFrame,
    sendToMainWindow: (...args) => sent.push(args), writeLog: (level, message) => log.push(`${level} ${message}`)
  });
  return {
    video, state, calls, sent, log, surfaces, handles, listeners, app, stranger, player: () => players[0],
    invoke: (channel, ...args) => handles.get(channel)(app, ...args)
  };
}

test("every video channel is refused to anything but the app page", async () => {
  const h = harness();
  assert.deepEqual([...h.handles.keys()].sort(), ["video:choose", "video:control", "video:open", "video:state", "video:subtitle"]);
  for (const event of [h.stranger, { ...h.app, senderFrame: {} }]) {
    for (const channel of ["video:choose", "video:open", "video:control"])
      assert.deepEqual(await h.handles.get(channel)(event, "C:\\a.mkv", false, "t", null), UNTRUSTED, channel);
    assert.equal((await h.handles.get("video:subtitle")(event)).ok, false);
    h.listeners.get("video:bounds")(event, {});
  }
  h.player().state = { ...h.player().state, title: "private.mkv" };
  assert.deepEqual(await h.handles.get("video:state")(h.stranger), real.emptyVideoState());
  assert.equal((await h.invoke("video:state")).title, "private.mkv");
  assert.deepEqual([h.calls, h.surfaces.length, h.state.dialogs, h.video.reserved()], [[], 0, 0, false]);
  h.listeners.get("video:bounds")(h.app, "bounds");
  assert.equal(h.surfaces[0].bounds, "bounds");
});

test("a path or rack that is refused stops before the engine, and says why without blaming the file", async () => {
  const h = harness();
  h.state.allowed = false;
  assert.deepEqual(await h.invoke("video:open", "C:\\a.mkv", false, "t:1", null), { ok: false, error: "VIDEO_FILE_NOT_AUTHORIZED" });
  h.state.allowed = true;
  h.state.rejected = "PLUGIN_NOT_SCANNED";
  assert.deepEqual(await h.invoke("video:open", "C:\\a.mkv", false, "t:2", []), { ok: false, error: "VIDEO_RACK_INVALID" });
  h.state.rejected = undefined;
  assert.deepEqual(await h.invoke("video:open", "C:\\a.mkv", true, "t:3", []), { ok: false, error: "VIDEO_RACK_INVALID" }, "direct output has no rack");
  assert.deepEqual(h.calls, ["fail undefined VIDEO_FILE_NOT_AUTHORIZED", "fail undefined VIDEO_RACK_INVALID", "fail undefined VIDEO_RACK_INVALID"]);
  assert.deepEqual(h.log, ["VST video rack refused: PLUGIN_NOT_SCANNED", "VST video rack refused: DIRECT_OUTPUT_HAS_NO_RACK"]);
  assert.equal(h.video.reserved(), false);
});

test("an open video holds the output, after the music's commands have drained, until it closes", async () => {
  const h = harness();
  const first = h.invoke("video:open", "C:\\a.mkv", false, "t:1", null), second = h.invoke("video:open", "C:\\b.mkv", false, "t:2", null);
  assert.deepEqual(await second, { ok: false, error: "VIDEO_ALREADY_ACTIVE" });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(h.calls, ["drop analysis", "idle", "stop capture", "open C:\\a.mkv"]);
  assert.equal(h.video.reserved(), true);
  assert.deepEqual(await h.invoke("video:control", "close"), { ok: true });
  assert.equal(h.video.reserved(), false);
  h.video.dispose();
  assert.equal(h.calls.at(-1), "dispose");
});

test("a video the engine cannot open gives the output back and is reported with its play request", async () => {
  const h = harness();
  h.state.failure = "VIDEO_ENGINE_MISSING";
  assert.deepEqual(await h.invoke("video:open", "C:\\a.mkv", false, "t:1", null), { ok: false, error: "VIDEO_ENGINE_MISSING" });
  assert.deepEqual(h.calls.slice(-2), ["close", "fail t:1 VIDEO_ENGINE_MISSING"], "the reason outlives the close");
  assert.equal(h.video.reserved(), false);
});

test("states reach the page; a plugin rack is out of reach while none is live", async () => {
  const h = harness();
  h.player().onState({ ...real.emptyVideoState(), active: true });
  h.player().onInput("space");
  assert.deepEqual(h.sent.map(([channel]) => channel), ["video:state", "video:input"]);
  assert.match((await h.invoke("video:control", "rack", "{}")).error, /VIDEO_RACK_UNAVAILABLE/);
  assert.match((await h.invoke("video:control", "editor", "a")).error, /VIDEO_RACK_EDITOR_UNAVAILABLE/);
  assert.match((await h.invoke("video:control", "detach", "xx")).error, /VIDEO_VALUE_INVALID/);
  assert.deepEqual(h.calls, []);
});
