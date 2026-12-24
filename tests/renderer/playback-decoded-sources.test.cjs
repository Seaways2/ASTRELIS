// Web Audio failures and entries whose source is still an original file only
// the decoded cache plays (APE/DSF/WMA/WV/TTA/AIFF): a failure never cancels a
// track the user is choosing, never starts a paused queue, and an entry that
// became current without being prepared is prepared on Play instead of being
// loaded and reported as a broken file.
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { createPlayback, mountHook, settle } = require("./helpers/hook-harness.cjs");

// The real useLocalPlayback on a given store.
const localPlayback = ({ store, exports }, { audioEngine = {}, reports = [] } = {}) => mountHook({ file: "src/hooks/useLocalPlayback", stubs: {
  "src/stores/playerStore": { usePlayerStore: store, awaitsDecodedSource: exports.awaitsDecodedSource }, "src/stores/vstRackStore": {},
  "src/audio/AudioEngine": { audioEngine }, "src/app/playbackClock": {}
} }, { videoActive: false, playing: false, setDeviceError: message => reports.push(message), t: (key, values) => `${key}:${values.name}` }).result;
const raw = (id, extension = "ape") => ({ id, name: id, artist: "Artist", album: "Album", format: extension.toUpperCase(), size: 100,
  sourcePath: `C:/${id}.${extension}`, nativePath: undefined, url: `auralis-media://local/C:/${id}.${extension}` });
const flac = id => ({ ...raw(id, "flac"), nativePath: `C:/${id}.flac` });
const decoded = source => ({ ok: true, url: `auralis-media://local/cache/${source}.wav`, path: `cache/${source}.wav` });

function errorHandler(loaded, code) {
  const reports = [];
  const { handleLocalPlaybackError: handle } = localPlayback(loaded, { reports, audioEngine: { element: { error: { code, message: "" } } } });
  return { reports, handle };
}
const quietly = fn => {
  const original = console.error;
  console.error = () => {};
  try { return fn(); } finally { console.error = original; }
};
const tokenOf = store => `${store.getState().tracks[store.getState().currentIndex].id}:${store.getState().localPlayRequest}`;

test("an entry still on its original file is told apart from a prepared one", () => {
  const { exports } = loadPlayerStore();
  const awaits = exports.awaitsDecodedSource;
  assert.equal(awaits(raw("A")), true, "restored or scanned APE: no native path");
  assert.equal(awaits({ ...raw("A", "aiff"), nativePath: "C:/A.aiff" }), true, "AIFF: the native path is the original file");
  assert.equal(awaits({ ...raw("A", "wma"), nativePath: "C:/A.wma", url: "blob:x" }), true, "added while HDMI direct was on");
  assert.equal(awaits({ ...raw("A"), ...{ url: decoded("A").url, nativePath: decoded("A").path } }), false, "prepared");
  assert.equal(awaits(flac("B")), false);
  assert.equal(awaits(undefined), false);
});

test("a Web source failing while a chosen track is prepared does not cancel that choice", async () => {
  const pending = new Map();
  const { store, exports } = loadPlayerStore({ desktop: { library: { prepare: source => new Promise(resolve => pending.set(source, resolve)) } } });
  const s = () => store.getState();
  store.setState({ libraryTracks: [raw("X")] });
  // Double-click an APE with the queue empty: it is current at once, and its
  // original file may reach the element before prepare (ffmpeg) returns.
  const playing = s().enqueueLibraryTrack("X", true);
  assert.equal(s().tracks[s().currentIndex].id, "X");
  assert.equal(s().hasPendingPlay(), true);
  assert.equal(exports.awaitsDecodedSource(s().tracks[s().currentIndex]), true, "App does not load this url at all");
  const { reports, handle } = errorHandler({ store, exports }, 4);
  quietly(() => handle(tokenOf(store)));
  assert.deepEqual(reports, [], "the choice reports for itself");
  assert.equal(s().hasPendingPlay(), true, "still being prepared");
  pending.get("C:/X.ape")(decoded("X"));
  await playing;
  assert.equal(s().playing, true, "the chosen track plays");
  assert.equal(s().tracks[s().currentIndex].url, decoded("X").url);
});

test("a paused entry that fails reports only; a playing one moves on within its budget", async () => {
  const { store, exports } = loadPlayerStore({ desktop: { library: { prepare: async source => ({ ok: true, url: `prepared:${source}`, path: source }) } } });
  const s = () => store.getState();
  s().addQueueTracks(["A", "B", "C"].map(flac));
  // An automatic advance (it carries a skip budget) that the user paused.
  await s().playTrack(0, { navigateToNowPlaying: false, skipMissing: 3 });
  s().setPlaying(false);
  const paused = errorHandler({ store, exports }, 2);
  quietly(() => paused.handle(tokenOf(store)));
  await settle();
  assert.equal(s().tracks[s().currentIndex].id, "A", "the pause is kept");
  assert.equal(s().playing, false);
  assert.deepEqual(paused.reports, ["playback.failed:A"]);
  // The budget is kept for when it plays again.
  s().setPlaying(true);
  const playing = errorHandler({ store, exports }, 3);
  quietly(() => playing.handle(tokenOf(store)));
  assert.deepEqual(playing.reports, ["playback.failedSkipped:A"]);
  await settle();
  assert.equal(s().tracks[s().currentIndex].id, "B");
  assert.equal(s().playing, true);
});

test("Play prepares an entry that became current unprepared, keeping its request and position", async () => {
  let answer = decoded;
  const calls = [];
  const { store, exports } = loadPlayerStore({ desktop: { library: { prepare: async source => { calls.push(source); return answer(source); } } } });
  const s = () => store.getState();
  const { prepareCurrentEntry } = localPlayback({ store, exports });
  // A restored queue: the APE is current with its bookmark, never prepared.
  store.setState({ tracks: [raw("X"), flac("B")], currentIndex: 0, currentTime: 42, duration: 0, localPlayRequest: 5 });
  s().setPlaying(true);
  const first = prepareCurrentEntry();
  await prepareCurrentEntry();
  await first;
  assert.deepEqual(calls, ["C:/X.ape"], "prepared once");
  assert.equal(s().localPlayRequest, 5, "the same request: its new url reloads it");
  assert.equal(s().currentTime, 42, "from the restored position");
  assert.equal(s().playing, true);
  assert.equal(exports.awaitsDecodedSource(s().tracks[0]), false);

  // Removing the playing entry moves an unprepared one into place.
  store.setState({ tracks: [flac("A"), raw("Y", "dsf")], currentIndex: 0, playing: true });
  s().removeTrack("A");
  assert.equal(s().tracks[s().currentIndex].id, "Y");
  await prepareCurrentEntry();
  assert.equal(s().tracks[s().currentIndex].url, decoded("C:/Y.dsf").url);
  assert.equal(s().playing, true);

  // An entry that cannot be prepared stops (with playTrack's message) instead of silent "playing".
  answer = () => ({ ok: false, error: "HiFi 音源解码失败: bad header" });
  store.setState({ tracks: [raw("Z", "wv")], currentIndex: 0, libraryError: "" });
  s().setPlaying(true);
  await prepareCurrentEntry();
  assert.equal(s().playing, false);
  assert.equal(s().libraryError, "HiFi 音源解码失败: bad header");
  assert.equal(s().tracks[s().currentIndex].id, "Z");
});

test("App never loads an unprepared original file and prepares it on Play", async () => {
  const prepared = [];
  const player = createPlayback({ tracks: [raw("X")], state: { currentTime: 42 },
    desktop: { library: { prepare: async source => { prepared.push(source); return decoded(source); } } } });
  await player.settle();
  // Load chain: such an entry is not handed to the element, whose "error"
  // would report a good file as broken.
  assert.deepEqual([player.of("load"), player.of("stop").length, prepared], [[], 1, []], "paused: only silence");
  assert.equal(player.playback.localWebSourceToken.current, "");
  // Its prepared url is a new source of the same request, not a failed one.
  player.playback.failedLocalPlaybackToken.current = player.token();
  const token = player.token();
  // Transport: Play on it prepares instead of waiting for a source that never loads.
  player.s().setPlaying(true);
  await player.settle();
  assert.deepEqual(prepared, ["C:/X.ape"]);
  assert.equal(player.token(), token, "the same request");
  assert.deepEqual(player.of("load"), [["load", decoded("C:/X.ape").url]]);
  assert.equal(player.playback.failedLocalPlaybackToken.current, "");
  assert.equal(player.playback.localWebSourceToken.current, token);
  assert.deepEqual(player.of("play"), [["play"]]);
  assert.deepEqual(player.notices, []);
  // One that becomes current while playing (a removal moved it into place) is prepared by the load chain.
  player.store.setState({ tracks: [raw("Y", "dsf")], currentIndex: 0, currentTime: 0 });
  await player.settle();
  assert.deepEqual(prepared, ["C:/X.ape", "C:/Y.dsf"]);
  assert.deepEqual(player.of("load").at(-1), ["load", decoded("C:/Y.dsf").url]);
});
