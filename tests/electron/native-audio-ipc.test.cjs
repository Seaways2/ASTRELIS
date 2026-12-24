// The player page's commands to the native host (electron/ipc/nativeAudioIpc.ts
// and vstEngineIpc.ts), run against a fake host: who may send them, what the
// plugin and path policies refuse, and that they stay in one ordered lane.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");

const UNTRUSTED = { ok: false, error: "UNTRUSTED_SENDER" };
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness({ rejected, answer = () => ({ ok: true }) } = {}) {
  const handles = new Map(), listeners = new Map(), commands = [], pcm = [], profiles = [], log = [], spawned = [];
  const state = { rejected, video: false, answer, allowed: true, codec: "pcm_s16le" };
  const page = {}, app = { sender: page }, stranger = { sender: {} };
  const window = { webContents: Object.assign(page, { focus() {} }), focus() {} };
  const electron = {
    app: { getPath: () => "C:\\userData" }, dialog: {},
    ipcMain: { handle: (channel, handler) => handles.set(channel, handler), on: (channel, handler) => listeners.set(channel, handler) }
  };
  const modules = {
    nativePlaybackEngine: {
      ensureNativeOutputRestored: async () => {}, pcmTransportStats: () => ({ packets: 0, frames: 0, transportDrops: 0 }), resetPcmTransportStats() {},
      playbackEngineGate: { current: () => ({ killed: false }) }, sendPlaybackPcm: packet => pcm.push(packet),
      sendPlaybackCommand: async command => { commands.push(command); return state.answer(command); }, assertNativeHostCompatibility() {}
    },
    vstProfiles: { switchVstProfile: async profile => { profiles.push(profile); }, vstStateDirectory: () => "C:\\states", vstStateFileForPlugin: () => "C:\\states\\none.vststate" },
    "ipc/pluginWindowAppearanceIpc": { currentPluginWindowAppearance: () => "appearance", pluginWindowEditorArgument: () => "dark" },
    pluginScanService: { nativePluginHostPath: () => process.execPath },
    "node:child_process": { execFile() {}, spawn: (...args) => { spawned.push(args); return { unref() {} }; } }
  };
  const deps = {
    getMainWindow: () => window, mainWindowHandle: () => 42, trustedCacheRequest: event => event.sender === page,
    pluginPolicy: { check: () => state.rejected, checkRack: () => state.rejected }, writeLog: (level, message) => log.push(`${level} ${message}`)
  };
  const native = loadMainModule("ipc/nativeAudioIpc", { electron, modules }).registerNativeAudioIpc({
    ...deps, getLocalMediaAccess: () => ({ isAllowedAsync: async () => state.allowed }), videoOwnsOutput: () => state.video,
    audioCache: { use: task => task(), protect() {} }, decodedAudioCache: { prepare: () => state.decode() }, prepareHdmiSource: async path => ({ path, codec: state.codec })
  });
  loadMainModule("ipc/vstEngineIpc", { electron, modules }).registerVstEngineIpc(deps);
  return {
    native, state, commands, pcm, profiles, log, spawned, handles, listeners, app, stranger,
    command: (value, event = app) => handles.get("native-audio:command")(event, value),
    types: () => commands.map(({ type }) => type)
  };
}

test("commands, captured sound and plugin editors come from the player page only", async () => {
  const h = harness();
  assert.deepEqual(await h.command({ type: "play" }, h.stranger), UNTRUSTED);
  assert.deepEqual(await h.handles.get("vst:open-editor")(h.stranger, "C:\\VST3\\a.vst3", "a"), UNTRUSTED);
  assert.deepEqual([h.commands, h.spawned], [[], []]);
  const packet = {}, send = event => h.listeners.get("native-audio:pcm-data")(event, packet);
  send(h.app);
  assert.equal(h.pcm.length, 0, "nothing is captured yet");
  await h.command({ type: "stream-start" });
  send(h.stranger);
  assert.equal(h.pcm.length, 0);
  send(h.app);
  assert.deepEqual(h.pcm, [packet]);
  h.native.stopRendererCapture();
  send(h.app);
  assert.equal(h.pcm.length, 1, "a video takes the engine over");
});

test("a rack or an editor the plugin policy refuses never reaches the host", async () => {
  const h = harness({ rejected: "PLUGIN_NOT_SCANNED" });
  for (const type of ["rack", "state-remove"])
    assert.deepEqual(await h.command({ type, id: "a", plugins: [{ id: "a", path: "C:\\x.vst3", enabled: true }] }), { ok: false, error: "PLUGIN_NOT_SCANNED" });
  assert.equal((await h.handles.get("vst:open-editor")(h.app, "C:\\VST3\\a.vst3", "a")).ok, false);
  assert.deepEqual([h.commands, h.profiles, h.spawned], [[], [], []]);
  h.state.rejected = undefined;
  assert.equal((await h.command({ type: "rack", plugins: [] })).ok, true);
  assert.deepEqual(h.commands, [{ type: "rack", plugins: [], stateDirectory: "C:\\states" }]);
  assert.deepEqual(h.profiles, ["music"]);
  assert.deepEqual(await h.handles.get("vst:open-editor")(h.app, "C:\\VST3\\a.vst3", "a"), { ok: true });
  assert.deepEqual(h.spawned[0].slice(0, 2), [process.execPath, ["--editor", "C:\\VST3\\a.vst3", "a", "42", "dark"]]);
});

test("the page cannot name the host's internal commands, removed captures or an unauthorised direct source", async () => {
  const h = harness();
  for (const type of ["direct-load", "direct-analysis"])
    assert.deepEqual(await h.command({ type }), { ok: false, error: "DIRECT_LOAD_REQUIRES_AUTHORISED_SOURCE" });
  for (const type of ["online-start", "process-start"]) assert.match((await h.command({ type })).error, /捕获已移除/);
  h.state.allowed = false;
  assert.equal((await h.command({ type: "load", direct: true, sourcePath: "C:\\Music\\a.flac" })).ok, false);
  assert.deepEqual(h.commands, []);
  h.state.allowed = true;
  assert.equal((await h.command({ type: "load", direct: true, sourcePath: "C:\\Music\\a.flac" })).ok, true);
  assert.deepEqual(h.types(), ["direct-probe", "pause", "direct-load"], "the outgoing source stops before the new one is prepared");
});

test("commands run one after another; a video holds the output until it closes", async () => {
  let finish;
  const h = harness({ answer: command => command.type === "play" ? new Promise(resolve => { finish = () => resolve({ ok: true }); }) : { ok: true } });
  const play = h.command({ type: "play" }), stop = h.command({ type: "stop" });
  let idle = false;
  const settled = h.native.idle().then(() => { idle = true; });
  await settle();
  assert.deepEqual([h.types(), idle], [["play"], false]);
  finish();
  await Promise.all([play, stop, settled]);
  assert.deepEqual(h.types(), ["play", "stop"]);
  h.state.video = true;
  assert.deepEqual(await h.command({ type: "stop" }), { ok: false, error: "VIDEO_OWNS_AUDIO_OUTPUT" });
  assert.equal(h.commands.length, 2);
});

test("editor commands carry the owner window and the theme; a stale source's transport is ignored", async () => {
  const h = harness();
  await h.command({ type: "editor", id: "a", owner: 1 });
  assert.deepEqual(h.commands, [{ type: "editor", id: "a", owner: 42, appearance: "appearance" }]);
  await h.handles.get("audio-route:claim")(h.app, "local", "new");
  const stale = await h.command({ type: "pause", routeSource: "local", routeSessionId: "old", routeAction: "transport" });
  assert.equal(stale.ignored, "STALE_ROUTE_TRANSPORT");
  assert.equal(h.commands.length, 1);
});

test("a visualization decode overtaken by a video never reaches the host", async () => {
  for (const overtaken of [false, true]) {
    const h = harness();
    let decoded;
    h.state.codec = "dts";
    h.state.decode = () => new Promise(resolve => { decoded = () => resolve("decoded.wav"); });
    assert.equal((await h.command({ type: "load", direct: true, sourcePath: "C:\\Music\\a.dts" })).ok, true, "the load never waits for it");
    if (overtaken) h.native.dropPendingAnalysis();
    decoded();
    await settle();
    assert.equal(h.types().includes("direct-analysis"), !overtaken);
  }
});
