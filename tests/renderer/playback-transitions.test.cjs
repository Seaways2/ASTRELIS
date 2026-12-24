// Track changes, completion and failures on the default Web Audio output:
// the shared <audio> element, its events and the queue state they drive.
const { readAppSource } = require("./helpers/appSource.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");
const { createPlayback } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const transpile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function load(relative, globals = {}) {
  const module = { exports: {} };
  const names = Object.keys(globals);
  Function("exports", "module", "require", ...names, transpile(fs.readFileSync(path.join(root, relative), "utf8")))(
    module.exports, module, name => name === "./stereoBands" ? load("src/audio/stereoBands.ts") : name === "../utils/frequencySmoothing" ? load("src/utils/frequencySmoothing.ts") : require(name),
    ...names.map(name => globals[name]));
  return module.exports;
}
const { bindWebPlaybackEvents } = load("src/utils/webPlaybackEvents.ts");
const settle = () => new Promise(resolve => setImmediate(resolve));

// A media element that dispatches its events asynchronously, as Chromium does.
class FakeAudio extends EventTarget {
  constructor() { super(); this.paused = true; this.ended = false; this.src = ""; this.currentTime = 0; this.duration = NaN; this.readyState = 0; this.error = null; this.loads = []; }
  queue(type) { setImmediate(() => this.dispatchEvent(new Event(type))); }
  play() { if (this.paused) { this.paused = false; this.queue("play"); } return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.queue("pause"); } }
  load() { this.loads.push(this.src); this.paused = true; this.ended = false; this.currentTime = 0; this.readyState = 0; this.duration = NaN; }
  // The source's metadata arrives: seeking is possible from here on.
  metadata(duration = 200) { this.readyState = 1; this.duration = duration; this.dispatchEvent(new Event("loadedmetadata")); }
}
const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
const node = extra => ({ connect: target => target, disconnect() {}, ...extra });
class FakeAudioContext {
  constructor() { this.currentTime = 0; this.sampleRate = 48000; this.destination = node(); }
  createMediaElementSource() { return node(); }
  createGain() { return node({ gain: param() }); }
  createAnalyser() { return node({ fftSize: 2048, frequencyBinCount: 1024 }); }
  createChannelSplitter() { return node(); }
  async resume() {}
}
function loadAudioEngine() {
  return load("src/audio/AudioEngine.ts", {
    Audio: FakeAudio, AudioContext: FakeAudioContext, HTMLMediaElement: { HAVE_METADATA: 1 },
    window: { setTimeout, clearTimeout, addEventListener() {} }
  }).audioEngine;
}

const appSource = readAppSource();
const flac = id => ({ id, name: id, format: "FLAC", url: `url:${id}`, sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac` });
const film = id => ({ id, name: id, format: "MKV", mediaKind: "video", url: "", sourcePath: `C:/${id}.mkv` });

test("tracks load with CORS, so Web Audio gets sound instead of silence", () => {
  const engine = loadAudioEngine();
  let atLoad;
  engine.element.load = function () { atLoad = this.crossOrigin; };
  engine.load("auralis-media://local/a.flac");
  assert.equal(atLoad, "anonymous");
  // The schemes the element plays from must allow that request.
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  for (const scheme of ["auralis-media", "auralis-online", "auralis-netease"])
    assert.match(main, new RegExp(`scheme: "${scheme}", privileges: \\{[^}]*corsEnabled: true`));
  for (const file of ["electron/mediaProtocols.ts", "electron/online/streamProtocol.ts"])
    assert.match(fs.readFileSync(path.join(root, file), "utf8"), /"Access-Control-Allow-Origin": "\*"/);
});

test("Next during playback with a fade keeps playing and starts the new track (LA01/LV01)", async () => {
  const engine = loadAudioEngine();
  engine.setFade(30);
  const { store } = loadPlayerStore({ desktop: { library: { prepare: async source => ({ ok: true, url: `prepared:${source}`, path: source }) } } });
  const s = () => store.getState();
  store.setState({ tracks: ["A", "B"].map(makeTrack), currentIndex: 0, playing: true });
  const tokenOf = () => `${s().tracks[s().currentIndex].id}:${s().localPlayRequest}`;
  // App: the element holds the play request it was loaded for; listeners are
  // bound per play request and re-bound when it changes.
  let loadedToken = tokenOf();
  engine.load(s().tracks[0].url);
  await engine.play();
  const bind = () => bindWebPlaybackEvents(engine, tokenOf(), () => loadedToken, {
    sync() {}, ended() {}, failed() {}, observed: playing => s().setPlaybackObserved(playing)
  });
  let unbind = bind();
  await settle();
  await s().playTrack(1, { navigateToNowPlaying: false, skipMissing: 2 });
  unbind(); unbind = bind();
  assert.equal(s().playing, true);
  // Load chain: fade the old source out, a native IPC round trip, then load.
  await engine.pause();
  await settle();
  assert.equal(s().playing, true, "the old source's fade-out pause is not a user pause");
  loadedToken = tokenOf();
  engine.load(s().tracks[1].url);
  if (s().playing) await engine.play();
  await settle();
  assert.equal(engine.element.src, "prepared:B.ape");
  assert.equal(engine.element.paused, false, "the new track starts");
  assert.equal(s().playing, true);
  // A real pause of the loaded source still reaches the store.
  engine.element.pause();
  await settle();
  assert.equal(s().playing, false);
  unbind();
});

test("events of a superseded or not yet loaded source are ignored; failures of the current one are reported", () => {
  const listeners = new Map();
  const source = { element: { ended: false }, on: (event, listener) => { listeners.set(event, listener); return () => listeners.delete(event); } };
  const calls = [];
  let loaded = "A:1";
  const unbind = bindWebPlaybackEvents(source, "B:2", () => loaded, {
    sync: () => calls.push("sync"), ended: () => calls.push("ended"), failed: () => calls.push("failed"), observed: playing => calls.push(playing)
  });
  for (const event of ["timeupdate", "ended", "pause", "error"]) listeners.get(event)();
  assert.deepEqual(calls, [], "the previous track's late events do not touch the new request");
  loaded = "B:2";
  for (const event of ["timeupdate", "play", "pause", "error", "ended"]) listeners.get(event)();
  assert.deepEqual(calls, ["sync", true, false, "failed", "ended"]);
  calls.length = 0;
  source.element.ended = true;
  listeners.get("pause")();
  assert.deepEqual(calls, [], "the pause that precedes 'ended' is part of completion");
  unbind();
  assert.equal(listeners.size, 0);
});

test("AudioEngine forwards the element's error event", () => {
  const engine = loadAudioEngine();
  let failures = 0;
  engine.on("error", () => failures++);
  engine.element.dispatchEvent(new Event("error"));
  assert.equal(failures, 1);
});

test("a seek while a source loads belongs to that source: the next one starts at 0", () => {
  const engine = loadAudioEngine();
  engine.load("A");
  engine.seek(90);
  engine.load("B");
  engine.element.metadata();
  assert.equal(engine.element.src, "B");
  assert.equal(engine.element.currentTime, 0);
});

test("Stop drops a seek that still waits for the metadata", () => {
  const engine = loadAudioEngine();
  engine.load("A");
  engine.seek(90);
  engine.stop();
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 0);
  // The source stays loaded, and a seek after Stop is a new one.
  engine.load("A");
  engine.seek(90);
  engine.stop();
  engine.seek(30);
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 30);
});

test("a seek while the source loads is applied once, before the position is reported", () => {
  const engine = loadAudioEngine();
  const reported = [];
  engine.on("loadedmetadata", () => reported.push(engine.element.currentTime));
  engine.load("A");
  engine.seek(90);
  assert.equal(engine.element.currentTime, 0, "nothing to seek in yet");
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 90);
  assert.deepEqual(reported, [90], "the player never sees the 0 from before the seek");
  // Past the end: the real duration limits it.
  engine.load("B");
  engine.seek(500);
  engine.element.metadata(120);
  assert.equal(engine.element.currentTime, 120);
  // Metadata is there, its event still on the way: the later seek wins.
  engine.load("C");
  engine.seek(90);
  engine.element.readyState = 1;
  engine.seek(20);
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 20);
});

test("a source goes on from its saved position unless the user seeks while it loads", async () => {
  // The load chain asks for the saved position right after load(), so it is
  // the waiting seek: a user seek, Stop or the next source replaces it.
  const resumed = createPlayback({ tracks: [flac("A")], state: { currentTime: 60 } });
  await resumed.settle();
  assert.deepEqual(resumed.log.slice(-2), [["load", "url:A"], ["seek", 60]]);
  assert.equal(resumed.playback.webSeekTarget.current, 60);
  const fresh = createPlayback({ tracks: [flac("A")] });
  await fresh.settle();
  assert.deepEqual([fresh.of("load"), fresh.of("seek")], [[["load", "url:A"]], []]);
  assert.doesNotMatch(appSource, /addEventListener\("loadedmetadata"/);
  const engine = loadAudioEngine();
  engine.load("A");
  engine.seek(60);
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 60);
  engine.load("A");
  engine.seek(60);
  engine.seek(90);
  engine.element.metadata();
  assert.equal(engine.element.currentTime, 90);
});

test("repeat-one replays on the Web output although the element pauses before 'ended' (LA02)", async () => {
  const player = createPlayback({ tracks: [flac("A")],
    state: { localPlayRequest: 4, playing: true, repeat: "one", currentTime: 199.9, duration: 200 } });
  await player.settle();
  const { s, listeners, log } = player;
  log.length = 0;
  player.store.subscribe((next, previous) => { if (next.currentTime !== previous.currentTime) log.push(["time", next.currentTime]); });
  // Chromium at the end of the media: paused=true, 'pause', then 'ended'.
  player.audioEngine.element.ended = true;
  listeners.get("pause")();
  listeners.get("ended")();
  await player.settle();
  assert.deepEqual(log.filter(([kind]) => ["seek", "play"].includes(kind)), [["seek", 0], ["play"]]);
  assert.deepEqual(player.of("clock").filter(entry => entry[1] === "seek"), [["clock", "seek", 0]], "the lyrics start over with the song");
  // The clock first: a report of 0 could otherwise pass for an old position.
  assert.deepEqual(log.filter(([kind, type]) => kind === "time" || type === "seek"), [["clock", "seek", 0], ["time", 0]]);
  assert.equal(s().playing, true);
  assert.equal(s().currentTime, 0);
  assert.deepEqual(player.notices, []);
});

test("a natural video ending never loops back to an unrelated first video (LV08)", async () => {
  for (const [index, expected, playing] of [[0, "E01", true], [2, "E02", false]]) {
    const player = createPlayback({ tracks: ["film", "E01", "E02"].map(film), props: { videoActive: true },
      state: { currentIndex: index, playing: true, repeat: "all" } });
    await player.settle();
    player.playback.handleLocalEnded(player.token());
    await player.settle();
    assert.equal(player.s().tracks[player.s().currentIndex].id, expected);
    assert.equal(player.s().playing, playing);
  }
});

test("Play after the queue ended rewinds a native reader and re-arms completion (P06)", async () => {
  let finishSeek;
  const player = createPlayback({ tracks: [flac("A")], state: { playing: true }, props: { nativePlayback: true },
    reply: command => command.type === "seek" ? new Promise(resolve => { finishSeek = resolve; }) : { ok: true } });
  await player.settle();
  const latch = player.playback.localPlaybackEndLatch.current;
  const stopAt = async currentTime => {
    player.store.setState({ playing: false, currentTime, duration: 200 });
    await player.settle();
    assert.equal(latch.claim(player.token()), true, "this run completed");
    player.log.length = 0;
    player.store.getState().setPlaying(true);
    await player.settle();
  };
  await stopAt(200);
  assert.deepEqual(player.commands(), ["seek"], "the reader is at its end: it goes back first");
  // A status reply requested before the seek still reports the end: the
  // latch is released only once the reader is back at the start.
  assert.equal(latch.claim(player.token()), false);
  finishSeek({ ok: true });
  await player.settle();
  assert.deepEqual(player.commands(), ["seek", "play"]);
  assert.equal(player.of("native")[0][2].position, 0);
  assert.equal(latch.claim(player.token()), true, "the new run can complete once more");
  latch.release(player.token());
  // Anywhere else Play goes on from there; starting playback releases the
  // completion latch of the same request at once.
  await stopAt(90);
  assert.deepEqual(player.commands(), ["play"]);
  assert.equal(latch.claim(player.token()), true);
  latch.release(player.token());
  // Near the end is not the end; the last report can fall just short of it.
  await stopAt(180);
  assert.deepEqual(player.commands(), ["play"]);
  latch.release(player.token());
  await stopAt(199.97);
  finishSeek({ ok: true });
  await player.settle();
  assert.deepEqual(player.commands(), ["seek", "play"]);
  latch.release(player.token());
  // Without a loaded reader there is nothing to rewind.
  player.playback.localNativeReady.current = false;
  await stopAt(200);
  assert.deepEqual(player.commands(), []);
  assert.equal(latch.claim(player.token()), true, "and nothing keeps this run from completing");
});

test("the Web source of a play request is recorded before it loads and only that source is started (LA01)", async () => {
  let finishEnable;
  const player = createPlayback({ tracks: [flac("A")], state: { playing: true },
    reply: command => command.type === "enable" ? new Promise(resolve => { finishEnable = resolve; }) : { ok: true } });
  const named = [], { load } = player.audioEngine;
  player.audioEngine.load = url => { named.push(player.playback.localWebSourceToken.current); load(url); };
  await player.settle();
  // Transport: Play addresses only the source loaded for the current request.
  player.s().setPlaying(false); await player.settle();
  player.s().setPlaying(true); await player.settle();
  assert.deepEqual([player.of("load"), player.of("play")], [[], []], "nothing is started while the source is still on its way");
  // Between the two the element still holds the old source: nothing may run there.
  const source = player.playback.localWebSourceToken;
  let token = source.current, justNamed = false;
  Object.defineProperty(source, "current", { get: () => token, set: value => { token = value; justNamed = true; queueMicrotask(() => { justNamed = false; }); } });
  const { load: loadNamed } = player.audioEngine;
  player.audioEngine.load = url => { assert.equal(justNamed, true, "loaded in the same step"); loadNamed(url); };
  finishEnable({ ok: true });
  await player.settle();
  // Named first, otherwise events of the new source would be dropped as belonging to an old one.
  assert.deepEqual(named, [player.token()]);
  assert.deepEqual(player.log.filter(([kind]) => ["load", "play"].includes(kind)), [["load", "url:A"], ["play"]]);
  player.s().reloadCurrentTrack();
  await player.settle();
  assert.equal(player.playback.localWebSourceToken.current, "", "a new request forgets the loaded source first");
  finishEnable({ ok: true });
  await player.settle();
  assert.equal(player.playback.localWebSourceToken.current, player.token());
  player.store.setState({ tracks: [], currentIndex: -1, playing: false });
  await player.settle();
  assert.equal(player.playback.localWebSourceToken.current, "", "an emptied queue forgets it too");
});

test("Play on a Web source that failed to load stops and reports again instead of silent playing (LA06)", async () => {
  // play() on such an element rejects with NotSupportedError and no new
  // "error" event follows, so the transport effect must not call it.
  const player = createPlayback({ tracks: [flac("A")], state: { playing: true }, element: { error: { code: 4, message: "" } } });
  await player.settle();
  player.listeners.get("error")();
  await player.settle();
  assert.equal(player.s().playing, false);
  assert.deepEqual(player.notices, ["playback.failed:A"]);
  const plays = player.of("play").length;
  player.s().setPlaying(true);
  await player.settle();
  assert.equal(player.of("play").length, plays);
  assert.equal(player.s().playing, false);
  assert.deepEqual(player.notices, ["playback.failed:A", "playback.failed:A"]);
});

test("Play on a failed Web source leaves a choice that is still being prepared alone (LA06)", async () => {
  const waiting = { ...flac("B"), url: "" };
  const player = createPlayback({ tracks: [flac("A"), waiting], state: { playing: true }, element: { error: { code: 4, message: "" } },
    desktop: { library: { prepare: () => new Promise(() => {}) } } });
  await player.settle();
  player.listeners.get("error")();
  await player.settle();
  player.s().setPlaying(false);
  const notices = player.notices.length;
  void player.s().playTrack(1);
  await player.settle();
  assert.deepEqual([player.s().hasPendingPlay(), player.s().currentIndex], [true, 0]);
  player.s().setPlaying(true);
  await player.settle();
  assert.deepEqual([player.s().hasPendingPlay(), player.s().playing, player.notices.length], [true, true, notices]);
});

test("the transport runs again when the online page pauses and when a video is prepared", async () => {
  // Play pressed while the page was still heard: the local song starts once the page is quiet.
  const player = createPlayback({ tracks: [flac("A")], state: { onlineMedia: { playing: true, currentTime: 0, duration: 100 } } });
  await player.settle();
  player.s().setPlaying(true);
  await player.settle();
  player.log.length = 0;
  player.store.setState({ onlineMedia: { playing: false, currentTime: 0, duration: 100 }, playing: true });
  await player.settle();
  assert.equal(player.of("play").length, 1);
  // Pause pressed while a video is being prepared reaches it afterwards.
  const video = createPlayback({ tracks: [film("M")], state: { playing: true }, props: { videoActive: true } });
  await video.settle();
  video.video.state = { playbackToken: video.token(), ready: true, position: 0 };
  video.video.preparing = "video.preparing.align"; video.stale = true;
  await video.settle();
  video.s().setPlaying(false);
  await video.settle();
  video.log.length = 0;
  video.video.preparing = ""; video.stale = true;
  await video.settle();
  assert.deepEqual(video.of("video").map(entry => entry[1]), ["pause"]);
});

test("a video resumes only from the store's bookmark, so choosing it again starts from the top (P04)", async () => {
  assert.doesNotMatch(appSource, /videoBookmarks/);
  const player = createPlayback({ tracks: [film("M")], state: { currentTime: 40 }, props: { videoActive: true } });
  const seeks = () => player.of("video").filter(entry => entry[1] === "seek").map(entry => entry[2]);
  await player.settle();
  assert.deepEqual(seeks(), [40]);
  // Reopened within the same request (direct output switched): from where the player is.
  player.video.state = { playbackToken: player.token(), position: 77, ready: true };
  player.props = { ...player.props, videoDirect: true };
  player.stale = true;
  await player.settle();
  assert.deepEqual(seeks(), [40, 77]);
  // Chosen again: a new request, and the player's old position is not its bookmark.
  await player.s().playTrack(0);
  await player.settle();
  assert.equal(player.of("video").filter(entry => entry[1] === "open").length, 3);
  assert.deepEqual(seeks(), [40, 77]);
});
