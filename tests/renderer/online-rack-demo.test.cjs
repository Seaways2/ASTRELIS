// ONLINE-RACK-DEMO (online music in the rack; see electron/online/rackDemo/README.md).
// Off by default; when on (with native output) an online entry is prepared
// to a local WAV before it plays and is routed like a local file; anything
// else (demo off, native off, HDMI, failure) stays web direct.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { createPlayback, moduleLoader, settle } = require("./helpers/hook-harness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const transpile = (relative, requireModule = require) => {
  const exports = {};
  Function("exports", "require", ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, requireModule);
  return exports;
};
const online = transpile("src/utils/onlineTrack.ts");
const demo = transpile("src/features/onlineRackDemo/onlineRackDemo.ts", name => name === "../../utils/onlineTrack" ? online : require(name));

const WAV = "C:\\data\\decoded-audio\\" + "c".repeat(40) + ".wav";
const settings = (overrides = {}) => ({ onlineRackDemo: true, nativeOutputEnabled: true, hdmiDirectEnabled: false, ...overrides });
const onlineTrack = (overrides = {}) => ({
  id: "netease-186016", name: "Song", artist: "A", album: "B", format: "NETEASE", size: 0,
  url: "auralis-online://netease/186016", onlineSource: { provider: "netease", id: "186016" }, ...overrides
});

test("the switch is off by default and only a stored true turns it on", () => {
  assert.equal(loadPlayerStore().store.getState().uiSettings.onlineRackDemo, false);
  for (const [stored, expected] of [[true, true], ["true", false], [1, false], [undefined, false]]) {
    const { store } = loadPlayerStore({ initialStorage: [["auralis.ui.settings", JSON.stringify({ onlineRackDemo: stored })]] });
    assert.equal(store.getState().uiSettings.onlineRackDemo, expected, String(stored));
  }
  const { store, persisted } = loadPlayerStore();
  store.getState().setUiSetting("onlineRackDemo", true);
  assert.equal(JSON.parse(persisted.get("auralis.ui.settings")).onlineRackDemo, true, "saved like every other UI setting");
});

test("an entry is routed to the rack only while the demo, native output and its WAV all apply", () => {
  const ready = onlineTrack({ nativePath: WAV, onlineRackPath: WAV });
  assert.equal(demo.onlineRackDemoReady(ready, settings()), true);
  assert.equal(demo.onlineRackDemoReady(ready, settings({ onlineRackDemo: false })), false, "demo off: web direct");
  assert.equal(demo.onlineRackDemoReady(ready, settings({ nativeOutputEnabled: false })), false, "native off: web direct");
  assert.equal(demo.onlineRackDemoReady(ready, settings({ hdmiDirectEnabled: true })), false, "HDMI direct plays source files only");
  assert.equal(demo.onlineRackDemoReady(onlineTrack(), settings()), false, "not prepared");
  assert.equal(demo.onlineRackDemoReady({ ...ready, nativePath: "other.wav" }, settings()), false, "the marker must match nativePath");
  assert.equal(demo.onlineRackDemoReady({ format: "NETEASE", nativePath: WAV, onlineRackPath: WAV }, settings()), false, "no provider/id");
  assert.equal(demo.onlineRackDemoWanted(onlineTrack({ onlineSource: { provider: "youtube", id: "x" } }), settings()), false);
  for (const provider of ["netease", "kugou", "qq", "youtube-stream"])
    assert.equal(demo.onlineRackDemoWanted(onlineTrack({ onlineSource: { provider, id: "1" } }), settings()), true, provider);
  assert.equal(demo.onlineRackDemoWanted({ id: "local", format: "FLAC", sourcePath: "a.flac" }, settings()), false, "local files are untouched");
  const stripped = demo.withoutOnlineRackDemo(ready);
  assert.equal(stripped.nativePath, undefined);
  assert.equal(stripped.onlineRackPath, undefined);
  assert.equal(stripped.url, ready.url, "the web-direct address stays");
  const plain = onlineTrack();
  assert.equal(demo.withoutOnlineRackDemo(plain), plain, "nothing to strip: same object");
  // An online entry never has a native path of its own: one without the marker is a stray demo WAV.
  const stray = demo.withoutOnlineRackDemo(onlineTrack({ nativePath: WAV }));
  assert.equal(stray.nativePath, undefined);
  const local = { id: "local", format: "FLAC", sourcePath: "a.flac", nativePath: "a.flac" };
  assert.equal(demo.withoutOnlineRackDemo(local), local, "local entries are never touched");
});

test("App routes a prepared entry like a local file and everything else exactly as before", () => {
  const app = readAppSource();
  const expression = name => app.match(new RegExp("const " + name + " = (.*);"))[1];
  const { vstControlState } = moduleLoader({})("src/utils/vstControl");
  const evaluate = Function("state", "current", "onlinePlaybackSession", "isOnlineStreamTrack", "onlineRackDemoReady", "vstControlState", `
    const videoActive = false, videoRackEnabled = false, videoDirect = false, isVideoTrack = () => false, nativeVstEnabled = true;
    const nativeReadable = ${expression("nativeReadable")};
    const streamOnlineSource = ${expression("streamOnlineSource")};
    const onlineDirectSource = ${expression("onlineDirectSource")};
    const hdmiDirect = ${expression("hdmiDirect")};
    const vst = vstControlState({ state, videoActive, videoRackEnabled, videoDirect, hdmiDirect, onlineDirectSource, lowPerformanceMode: false, nativeVstEnabled, t: key => key });
    return { web: onlineDirectSource, native: ${expression("nativePlayback")}, vst: vst.vstControlActive };`);
  const run = (uiSettings, current, session = false) => evaluate({ uiSettings }, current, session, online.isOnlineStreamTrack, demo.onlineRackDemoReady, vstControlState);
  const ready = onlineTrack({ nativePath: WAV, onlineRackPath: WAV });
  assert.deepEqual(run(settings(), ready), { web: false, native: true, vst: true }, "native, VST lock lifted");
  for (const off of [{ onlineRackDemo: false }, { nativeOutputEnabled: false }])
    assert.deepEqual(run(settings(off), ready), { web: true, native: false, vst: false }, JSON.stringify(off));
  assert.deepEqual(run(settings(), onlineTrack()), { web: true, native: false, vst: false }, "not prepared: web direct");
  assert.deepEqual(run(settings(), ready, true), { web: true, native: false, vst: false }, "the embedded YouTube page keeps the route");
  assert.equal(run(settings({ hdmiDirectEnabled: true }), ready).web, true, "HDMI never takes an online entry");
  assert.deepEqual(run(settings(), { id: "l", format: "FLAC", sourcePath: "a.flac", nativePath: "a.flac" }), { web: false, native: true, vst: true }, "local files as before");
});

function demoStore(reply) {
  const calls = [], cancels = [];
  const loaded = loadPlayerStore({ desktop: { onlineRackDemo: {
    prepare: async (provider, id, request) => { calls.push([provider, id]); return typeof reply === "function" ? reply(provider, id, request) : reply; },
    cancel: async request => { cancels.push(request); return { ok: true }; }
  } } });
  return { ...loaded, calls, cancels };
}
const demoOn = store => store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true } }));

test("playTrack prepares an online entry before it becomes current and keeps it a session-only entry", async () => {
  const { store, calls, flush, persisted } = demoStore({ ok: true, path: WAV, preview: false });
  store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true },
    tracks: [{ id: "local", name: "L", format: "FLAC", size: 1, url: "auralis-media://local/a.flac", sourcePath: "a.flac", nativePath: "a.flac" }, onlineTrack()] }));
  // The local entry's own preparation is not under test here.
  store.getState().playTrack(1);
  const preparing = store.getState().onlineRackDemoPreparing;
  assert.equal(preparing?.trackId, "netease-186016", "a progress toast while it downloads");
  assert.equal(preparing.name, "Song");
  assert.equal(store.getState().libraryError, "", "not shown as an error (no auto-dismiss, no failure title)");
  assert.equal(store.getState().currentIndex, -1, "not current until it is prepared");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(store.getState().onlineRackDemoPreparing, null, "gone once it is ready");
  const entry = store.getState().tracks[1];
  assert.deepEqual(calls, [["netease", "186016"]]);
  assert.equal(entry.nativePath, WAV);
  assert.equal(entry.onlineRackPath, WAV);
  assert.equal(entry.url, "auralis-online://netease/186016", "the web-direct address stays for the fallback");
  assert.equal(store.getState().currentIndex, 1);
  assert.equal(store.getState().playing, true);
  assert.equal(store.getState().libraryError, "");
  flush();
  const saved = JSON.parse(persisted.get("astrelis.queues.v1"));
  assert.deepEqual(saved.tracks.map(track => track.id), ["local"], "online entries (and their WAV) are never saved with the queue");
  // Switched off: the next play drops the WAV and asks nothing.
  store.getState().setUiSetting("onlineRackDemo", false);
  await store.getState().playTrack(1);
  assert.equal(calls.length, 1);
  assert.equal(store.getState().tracks[1].nativePath, undefined);
  assert.equal(store.getState().tracks[1].onlineRackPath, undefined);
});

test("a failed prepare falls back to web direct with one notice; a trial clip is reported", async () => {
  const failing = demoStore({ ok: false, error: "LOGIN_REQUIRED" });
  failing.store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true },
    tracks: [onlineTrack({ nativePath: WAV, onlineRackPath: WAV })] }));
  await failing.store.getState().playTrack(0);
  assert.equal(failing.store.getState().tracks[0].onlineRackPath, undefined, "a stale WAV is dropped");
  assert.equal(failing.store.getState().libraryError, demo.ONLINE_RACK_DEMO_FALLBACK);
  assert.equal(failing.store.getState().playing, true, "it still plays, through web direct");
  failing.store.setState({ libraryError: "" });
  await failing.store.getState().playTrack(0);
  assert.equal(failing.store.getState().libraryError, "", "the notice is shown once per entry");
  const throwing = demoStore(() => { throw new Error("ipc gone"); });
  throwing.store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true }, tracks: [onlineTrack({ id: "qq-1", onlineSource: { provider: "qq", id: "1" } })] }));
  await throwing.store.getState().playTrack(0);
  assert.equal(throwing.store.getState().tracks[0].nativePath, undefined);
  assert.equal(throwing.store.getState().playing, true);
  const preview = demoStore({ ok: true, path: WAV, preview: true });
  preview.store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true }, tracks: [onlineTrack()] }));
  await preview.store.getState().playTrack(0);
  assert.deepEqual(preview.store.getState().tracks[0].onlineSource, { provider: "netease", id: "186016", preview: true });
  assert.equal(preview.store.getState().libraryError, demo.ONLINE_RACK_DEMO_PREVIEW);
  // Native output off: never prepared.
  const off = demoStore({ ok: true, path: WAV, preview: false });
  off.store.setState(state => ({ uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: false }, tracks: [onlineTrack()] }));
  await off.store.getState().playTrack(0);
  assert.deepEqual(off.calls, []);
});

test("adding the playing demo entry again keeps it in the rack; switched off, nothing is left behind", async () => {
  const { store } = demoStore({ ok: true, path: WAV, preview: true });
  demoOn(store);
  store.setState({ tracks: [onlineTrack()] });
  const s = () => store.getState(), current = () => s().tracks[s().currentIndex];
  await s().playTrack(0);
  assert.equal(demo.onlineRackDemoReady(current(), s().uiSettings), true);
  // "Add selected" / the whole playlist: a fresh copy without the demo's fields.
  s().enqueueStreamTracks([onlineTrack({ name: "Song (refreshed)" })]);
  assert.equal(current().name, "Song (refreshed)", "the metadata is refreshed");
  assert.equal(current().nativePath, WAV);
  assert.equal(current().onlineRackPath, WAV, "the marker stays with its nativePath");
  assert.equal(current().onlineSource.preview, true, "the loaded WAV's preview flag stays");
  assert.equal(demo.onlineRackDemoReady(current(), s().uiSettings), true, "still routed to the rack");
  // The "+" button on the playing song.
  await s().enqueueStreamTrack(onlineTrack(), false);
  assert.equal(demo.onlineRackDemoReady(current(), s().uiSettings), true);
  // Switched off: the next play leaves neither the WAV path nor the marker.
  s().setUiSetting("onlineRackDemo", false);
  await s().playTrack(0);
  assert.equal(current().nativePath, undefined);
  assert.equal(current().onlineRackPath, undefined);
});

test("a prepare the renderer gives up is cancelled in main; asking for the same track again is not", async () => {
  const pending = [];
  const { store, exports, calls, cancels } = demoStore((provider, id, request) => new Promise(resolve => pending.push({ id, request, resolve })));
  demoOn(store);
  store.setState({ tracks: [onlineTrack(), onlineTrack({ id: "netease-2", name: "Two", onlineSource: { provider: "netease", id: "2" } })] });
  const s = () => store.getState();
  const first = s().playTrack(0);
  const again = s().playTrack(0);
  assert.equal(pending.length, 2);
  assert.deepEqual(cancels, [], "the same track again joins its job in main");
  const second = s().playTrack(1);
  assert.deepEqual(cancels.sort(), [pending[0].request, pending[1].request].sort(), "another song: the first one's prepares are given up");
  assert.equal(s().onlineRackDemoPreparing.trackId, "netease-2", "the toast shows the song now being prepared");
  // Main answers the given-up waits with CANCELLED: nothing changes, no notice.
  pending[0].resolve({ ok: false, error: "CANCELLED" });
  pending[1].resolve({ ok: false, error: "CANCELLED" });
  await Promise.all([first, again]);
  assert.equal(s().tracks[0].nativePath, undefined);
  assert.equal(s().libraryError, "");
  assert.equal(s().onlineRackDemoPreparing.trackId, "netease-2");
  // Pause while it is prepared: that prepare is given up too, and its toast goes.
  s().setPlaying(false);
  assert.deepEqual(cancels.slice(2), [pending[2].request]);
  pending[2].resolve({ ok: false, error: "CANCELLED" });
  await second;
  assert.equal(s().onlineRackDemoPreparing, null);
  assert.equal(s().currentIndex, -1, "nothing started");
  assert.equal(s().libraryError, "", "giving up is not a failure");
  assert.equal(exports.onlineRackDemo.onlineRackDemoNeedsPrepare(s().tracks[1], s().uiSettings), true, "a cancelled entry is not marked as fallen back");
  assert.equal(calls.length, 3);
});

test("an online entry that became current unprepared is prepared on Play; a failure there plays it web direct without a loop", async () => {
  let answer = { ok: false, error: "LOGIN_REQUIRED" };
  const { store, exports, calls } = demoStore(() => answer);
  const { onlineRackDemoNeedsPrepare } = exports.onlineRackDemo;
  demoOn(store);
  const s = () => store.getState(), current = () => s().tracks[s().currentIndex];
  // Added to an empty queue: current at once, without playTrack.
  s().enqueueStreamTracks([onlineTrack(), onlineTrack({ id: "netease-2", onlineSource: { provider: "netease", id: "2" } })]);
  assert.equal(s().currentIndex, 0);
  assert.equal(onlineRackDemoNeedsPrepare(current(), s().uiSettings), true, "App prepares it on Play instead of starting web direct");
  // What App's Play does then: prepareCurrentEntry → playTrack in place.
  s().setPlaying(true);
  const before = s().localPlayRequest;
  await s().playTrack(0, { navigateToNowPlaying: false, keepPosition: true });
  assert.equal(calls.length, 1);
  assert.equal(s().libraryError, demo.ONLINE_RACK_DEMO_FALLBACK);
  assert.equal(s().playing, true);
  assert.ok(s().localPlayRequest > before, "same url: App is asked to load it again (web direct, same position)");
  assert.equal(onlineRackDemoNeedsPrepare(current(), s().uiSettings), false, "fallen back: Play does not prepare it again and again");
  // Choosing it again retries, and a success puts it in the rack.
  answer = { ok: true, path: WAV, preview: false };
  await s().playTrack(0);
  assert.equal(demo.onlineRackDemoReady(current(), s().uiSettings), true);
  // The native host could not load the WAV: marked, so App does not prepare it again in a loop.
  exports.onlineRackDemo.markOnlineRackDemoFallback(current().id);
  store.setState(state => ({ tracks: state.tracks.map(item => exports.onlineRackDemo.withoutOnlineRackDemo(item)) }));
  assert.equal(onlineRackDemoNeedsPrepare(current(), s().uiSettings), false);
  // Another entry that became current unprepared still is prepared.
  assert.equal(onlineRackDemoNeedsPrepare(s().tracks[1], s().uiSettings), true);
});

// The shell with the demo on, routed as App does: a prepared entry natively, any other online entry web direct.
// Preparing takes longer than loading, as a download does.
async function demoShell({ playing = false, uiSettings = {}, reply }) {
  const prepares = [];
  const player = createPlayback({ tracks: [onlineTrack()], reply,
    desktop: { onlineRackDemo: { prepare: async (provider, id) => { prepares.push(`${provider}:${id}`); for (let i = 0; i < 9; i++) await settle(); return { ok: true, path: WAV, preview: false }; }, cancel: async () => ({ ok: true }) } },
    props: (state, current) => { const ready = player.exports.onlineRackDemo.onlineRackDemoReady(current, state.uiSettings); return { nativePlayback: ready, streamOnlineSource: !ready }; } });
  player.store.setState(state => ({ playing, currentTime: 42, uiSettings: { ...state.uiSettings, onlineRackDemo: true, nativeOutputEnabled: true, ...uiSettings } }));
  player.prepares = prepares;
  const { settle: quiet } = player;
  player.settle = async () => { do await quiet(); while (player.s().hasPendingPlay()); await quiet(); };
  await player.settle();
  return player;
}
const nativeLoads = player => player.of("native").filter(entry => entry[1] === "load").map(entry => entry[2].path);

test("App prepares a demo entry on Play and in the load chain instead of starting web direct; progress is its own toast", async () => {
  const app = readAppSource();
  // Load chain: the web element is not started for an entry the demo still has to prepare.
  const loading = await demoShell({ playing: true });
  assert.deepEqual([loading.prepares, loading.of("load"), nativeLoads(loading)], [["netease:186016"], [], [WAV]]);
  assert.equal(loading.of("native").find(entry => entry[1] === "seek")[2].position, 42, "from where it is");
  // Transport: Play prepares it.
  const paused = await demoShell({});
  assert.deepEqual([paused.prepares, paused.of("load"), paused.of("stop").length], [[], [], 1], "paused: only silence");
  paused.s().setPlaying(true);
  await paused.settle();
  assert.deepEqual([paused.prepares, paused.of("load"), nativeLoads(paused)], [["netease:186016"], [], [WAV]]);
  // A WAV the host cannot load is marked, so the re-run effect plays web direct instead of preparing again.
  const broken = await demoShell({ playing: true, reply: command => command.type === "load" ? { ok: false, error: "missing" } : { ok: true } });
  assert.deepEqual([broken.prepares.length, broken.of("load"), broken.s().playing], [1, [["load", onlineTrack().url]], true]);
  assert.deepEqual([broken.s().tracks[0].nativePath, broken.s().tracks[0].onlineRackPath], [undefined, undefined]);
  assert.equal(broken.s().libraryError, broken.exports.onlineRackDemo.ONLINE_RACK_DEMO_FALLBACK);
  assert.match(app, /<OnlineRackDemoToast \/>/);
  const toast = read("src/features/onlineRackDemo/OnlineRackDemoToast.tsx");
  assert.match(toast, /state => state\.onlineRackDemoPreparing/);
  assert.doesNotMatch(toast, /libraryError|setTimeout|operationFailed/, "no error toast, no auto-dismiss");
  assert.doesNotMatch(read("src/stores/playerStore.ts"), /libraryError: ONLINE_RACK_DEMO_PREPARING/);
});

test("the demo never pushes PCM from the renderer and every touch point carries the marker", () => {
  const demoSources = ["src/features/onlineRackDemo/onlineRackDemo.ts", "src/features/onlineRackDemo/OnlineRackDemoToast.tsx",
    ...fs.readdirSync(path.join(root, "electron/online/rackDemo")).filter(name => name.endsWith(".ts")).map(name => `electron/online/rackDemo/${name}`)];
  for (const file of demoSources) assert.doesNotMatch(read(file), /online-start|stream-start|pcm-start|pushPcm|startNativePcmCapture|captureStream/, file);
  // App's demo lines only change routing; the old PCM commands stay absent.
  assert.doesNotMatch(readAppSource(), /type: "online-start"|type: "stream-start"/);
  const touchPoints = {
    "electron/main.ts": 2, "electron/preload.ts": 1, "electron/audioCacheMaintenance.ts": 1, "src/types/global.d.ts": 1, "src/types/audio.ts": 1,
    "src/stores/playerStore.ts": 10, "src/App.tsx": 7, "src/components/SystemSettings.tsx": 1, "src/i18n/index.ts": 3,
    "tests/renderer/helpers/player-store-harness.cjs": 1, "tests/renderer/audio-baseline.test.cjs": 1, "tests/renderer/online-track.test.cjs": 1
  };
  const readme = read("electron/online/rackDemo/README.md");
  for (const [file, count] of Object.entries(touchPoints)) {
    assert.equal((read(file).match(/ONLINE-RACK-DEMO/g) || []).length, count, file);
    assert.ok(readme.includes(file), `README lists ${file}`);
  }
  // App's playback hooks carry the rest of its touch points (the README lists them under src/App.tsx).
  for (const [file, count] of Object.entries({ "src/hooks/useLocalPlaybackSource.ts": 5, "src/hooks/useLocalTransport.ts": 2 }))
    assert.equal((read(file).match(/ONLINE-RACK-DEMO/g) || []).length, count, file);
  // The settings keys are new; the stable-mode texts are not repeated.
  const dictionary = read("src/i18n/index.ts");
  assert.equal(dictionary.match(/"settings\.onlineRackDemo":/g).length, 3);
  assert.equal(dictionary.match(/"settings\.onlineRackDemoHint":/g).length, 3);
});

test("online music in the rack and the video VST rack are formal features: no experiment labels (2.18.57)", () => {
  const dictionary = read("src/i18n/index.ts");
  const texts = [...dictionary.matchAll(/"(?:settings\.onlineRackDemo\w*|onlineRackDemo\.\w+)":\s*"([^"]*)"/g)].map(match => match[1]);
  assert.equal(texts.length, 3 * 13, "every online-rack text in three languages");
  for (const text of texts) assert.doesNotMatch(text, /实验|実験|[Ee]xperiment|Demo|demo|デモ/, text);
  assert.match(dictionary, /"settings\.onlineRackDemo": "在线音乐进机架"/);
  const video = read("src/i18n/video.ts");
  assert.equal((video.match(/"video\.rack":"(视频|Video|動画) VST (机架|rack|ラック)"/g) || []).length, 3);
  assert.doesNotMatch(readAppSource(), /VST BETA/);
  assert.doesNotMatch(read("electron/online/rackDemo/README.md"), /删除步骤|可以随时整块删掉/);
});

test("the VST notice offers to switch the demo on, retries a fallen-back entry and is silent otherwise", () => {
  const entry = onlineTrack();
  assert.equal(demo.onlineRackDemoOffer(entry, settings({ onlineRackDemo: false })), "enable", "demo off");
  assert.equal(demo.onlineRackDemoOffer(entry, settings({ nativeOutputEnabled: false })), "enable", "native output off");
  assert.equal(demo.onlineRackDemoOffer(entry, settings({ onlineRackDemo: false, nativeOutputEnabled: false })), "enable");
  assert.equal(demo.onlineRackDemoOffer(entry, settings(), entry.id), "preparing");
  assert.equal(demo.onlineRackDemoOffer(entry, settings(), "another"), "retry", "on, not in the rack, not being prepared");
  assert.equal(demo.onlineRackDemoOffer(onlineTrack({ nativePath: WAV, onlineRackPath: WAV }), settings()), null, "already in the rack");
  assert.equal(demo.onlineRackDemoOffer(entry, settings({ onlineRackDemo: false, hdmiDirectEnabled: true })), null, "HDMI direct");
  assert.equal(demo.onlineRackDemoOffer(onlineTrack({ onlineSource: { provider: "youtube", id: "x" } }), settings({ onlineRackDemo: false })), null, "embedded YouTube page");
  assert.equal(demo.onlineRackDemoOffer({ id: "local", format: "FLAC", sourcePath: "a.flac" }, settings({ onlineRackDemo: false })), null, "local file");
  assert.equal(demo.onlineRackDemoOffer(null, settings()), null);
  // A fallen-back entry is not prepared again on Play until the notice's button clears that.
  demo.markOnlineRackDemoFallback(entry.id);
  assert.equal(demo.onlineRackDemoNeedsPrepare(entry, settings()), false);
  demo.retryOnlineRackDemo(entry.id);
  assert.equal(demo.onlineRackDemoNeedsPrepare(entry, settings()), true);
});

test("App shows the offer in the online VST notice and prepares a playing entry when the demo is switched on", async () => {
  const app = readAppSource();
  assert.match(app, /vstNotice === t\("vst\.onlineWebDirect"\) && <OnlineRackDemoOffer onPrepare=\{\(\) => void prepareCurrentEntry\(\)\} onDone=\{setVstNotice\} \/>/);
  // Whichever of the three settings was missing: a playing entry moves into the rack, a paused one waits for Play.
  for (const [setting, off, on] of [["onlineRackDemo", false, true], ["nativeOutputEnabled", false, true], ["hdmiDirectEnabled", true, false]])
    for (const playing of [true, false]) {
      const player = await demoShell({ playing, uiSettings: { [setting]: off } });
      assert.deepEqual([player.prepares, player.of("load").length], [[], 1], `${setting}: web direct`);
      player.store.setState(state => ({ uiSettings: { ...state.uiSettings, [setting]: on } }));
      await player.settle();
      assert.equal(player.prepares.length, playing ? 1 : 0, `${setting}, ${playing ? "playing" : "paused"}`);
    }
  const offer = read("src/features/onlineRackDemo/OnlineRackDemoOffer.tsx");
  // Native output is asked for the way the VST button does (output page + guide), never switched on silently.
  assert.match(offer, /state\.requestNativeOutputForVst\(\)/);
  assert.doesNotMatch(offer, /setUiSetting\("nativeOutputEnabled"/);
  assert.match(offer, /retryOnlineRackDemo\(live\.id\)/);
  assert.match(offer, /if \(state\.playing\) \{ onPrepare\(\); onDone\(""\); \}/);
  const dictionary = read("src/i18n/index.ts");
  for (const key of ["offerText", "enable", "retryText", "retry", "offerPreparing", "offerArmed", "offerNeedsNative"])
    assert.equal(dictionary.match(new RegExp(`"onlineRackDemo\\.${key}":`, "g")).length, 3, key);
  // The button must not take the 30px icon-button size of the notice's close button.
  assert.match(read("src/features/onlineRackDemo/OnlineRackDemoToast.css"), /\.vst-notice-toast \.online-rack-demo-offer-button \{[^}]*width: auto;/);
});