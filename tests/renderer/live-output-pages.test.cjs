// Live output LO-2 (docs/notes/LIVE-OUTPUT-PLAN.md): the OBS lyrics and song card pages,
// and the playback clock the player's own lyrics and those pages both follow.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { createPlayback } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const load = (relative, requireFn = () => ({}), globals = {}) => {
  const exports = {};
  const output = ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", ...Object.keys(globals), output)(exports, requireFn, ...Object.values(globals));
  return exports;
};
const near = (actual, expected, what = "time") => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} is not ${expected}`);

const { PlaybackClock, bindClockToSound, CLOCK_SETTLE_MS } = load("src/app/playbackClock.ts");
const { StreamClock, decodeLiveClock, decodeLiveLyrics, decodeLiveStyle, decodeLiveTrack } = load("src/live/liveInfo.ts");

/** The player's clock with a hand-moved time; its wall clock is another origin. */
const WALL = 5_000_000;
function playerClock() {
  const time = { now: 1000 };
  const clock = new PlaybackClock(() => time.now, () => time.now + WALL);
  /** Starts (or resumes) a song whose sound is there at once. */
  const start = (...report) => { clock.report(...report); clock.release(); };
  return { time, clock, start };
}

test("the playback clock runs between reports, and jitter does not turn a line back", () => {
  const { clock, time, start } = playerClock();
  start("a", 10, true);
  time.now += 250;
  near(clock.position(), 10.25);
  let heard = 0;
  const stop = clock.subscribe(() => { heard++; });
  clock.report("a", 10.23, true);
  assert.equal(heard, 0, "20 ms behind is jitter");
  near(clock.position(), 10.25);
  clock.report("a", 10.3, true);
  near(clock.position(), 10.3);
  clock.report("a", 10.1, true);
  near(clock.position(), 10.1, "a real step back (buffering)");
  assert.equal(heard, 2);
  assert.equal(clock.anchor().wall, time.now + WALL);
  stop();
  clock.report("a", 20, true);
  assert.equal(heard, 2);
});

test("a seek moves the clock at once; late reports, a pause or a resume with the old position do not undo it", () => {
  const { clock, time, start } = playerClock();
  start("a", 10, true);
  clock.seek(60);
  near(clock.position(), 60);
  time.now += 100;
  clock.report("a", 10.1, true);
  near(clock.position(), 60.1);
  clock.report("a", 10.1, false);
  assert.equal(clock.anchor().playing, false);
  near(clock.position(), 60.1);
  start("a", 10.1, true);
  assert.equal(clock.anchor().playing, true);
  near(clock.position(), 60.1);
  // The backend's own new position is taken.
  time.now += 200;
  clock.report("a", 60.2, true);
  near(clock.position(), 60.2);
  // A seek that never happened: the reports win once the settle time is over.
  clock.seek(200);
  time.now += CLOCK_SETTLE_MS;
  clock.report("a", 61.2, true);
  near(clock.position(), 61.2);
  // Seeking while paused.
  clock.report("a", 61.2, false);
  clock.seek(5);
  clock.report("a", 61.3, false);
  near(clock.position(), 5);
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) clock.seek(bad);
  near(clock.position(), 5);
});

test("a pause freezes the clock where it was, not at the last report", () => {
  const { clock, time, start } = playerClock();
  start("a", 10, true);
  time.now += 400;
  // setPlaying(false): the store still has the position reported 400 ms ago.
  clock.report("a", 10, false);
  near(clock.position(), 10.4);
  // The fade-out plays on a little: no line change right after the pause.
  time.now += 350;
  clock.report("a", 10.75, false);
  near(clock.position(), 10.4);
  // Resumed: from the backend's position, never back before the pause.
  start("a", 10.75, true);
  near(clock.position(), 10.75);
  time.now += 100;
  clock.report("a", 10.75, false);
  near(clock.position(), 10.85);
  clock.report("a", 10.75, true);
  near(clock.position(), 10.85);
});

test("a stop goes to 0 even right after the start; another song, or the same one again, starts afresh", () => {
  const { clock, time } = playerClock();
  clock.report("a", 0, true, 1);
  time.now += 500;
  clock.report("a", .25, false, 1);
  clock.report("a", 0, false, 1);
  near(clock.position(), 0);
  clock.report("a", 100, true, 1);
  clock.seek(150);
  // The next song right after a seek: its 0 is not "the old position".
  clock.report("b", 0, true, 2);
  assert.equal(clock.anchor().key, "b");
  near(clock.position(), 0);
  time.now += 90_000;
  clock.seek(100);
  clock.report("b", 0, true, 3);
  near(clock.position(), 0, "the same entry started again");
  // A clock that ran on while the song was loading steps back when paused.
  time.now += 3000;
  clock.report("b", 0, false, 3);
  near(clock.position(), 0);
});

test("a stop right after a seek is not taken for a late report", () => {
  const { clock, time, start } = playerClock();
  start("a", 30, true);
  clock.seek(150);
  time.now += 200;
  // App stopPlayback: the pause, the clock's own 0, the store's 0.
  clock.report("a", 150.2, false);
  clock.seek(0);
  clock.report("a", 0, false);
  near(clock.position(), 0);
  assert.equal(clock.anchor().playing, false);
  time.now += 60;
  clock.report("a", 150.25, false);
  near(clock.position(), 0, "the fade-out's last report");
});

test("the clock waits for the sound at every start and while a seek loads, instead of running ahead", () => {
  const { clock, time } = playerClock();
  const state = () => { const { playing, waiting } = clock.anchor(); return playing ? "playing" : waiting ? "waiting" : "paused"; };
  clock.report("a", 0, true, 1);
  assert.equal(state(), "waiting");
  time.now += 4000;
  clock.report("a", 0, true, 1);
  near(clock.position(), 0, "still loading");
  clock.release(.01);
  assert.equal(state(), "playing");
  time.now += 1000;
  near(clock.position(), 1.01);
  // A seek into a part not buffered yet.
  clock.seek(120);
  clock.hold();
  time.now += 3000;
  clock.report("a", 120, true, 1);
  near(clock.position(), 120);
  assert.equal(state(), "waiting");
  clock.release(120);
  time.now += 500;
  near(clock.position(), 120.5);
  // Native output has no such events: a report that moves on is the sound.
  clock.report("b", 0, true, 2);
  time.now += 300;
  clock.report("b", .25, true, 2);
  assert.equal(state(), "playing");
  near(clock.position(), .25);
  // Paused while waiting: paused, and the late release changes nothing.
  clock.hold();
  clock.report("b", .25, false, 2);
  assert.equal(state(), "paused");
  clock.release(9);
  near(clock.position(), .25);
  // Paused, nothing waits.
  clock.hold();
  assert.equal(state(), "paused");
  // Going on from a saved position waits too: the source or the plug-in rack may still load.
  clock.report("c", 42, false, 3);
  clock.report("c", 42, true, 3);
  assert.equal(state(), "waiting");
  time.now += 4000;
  near(clock.position(), 42);
  clock.release();
  time.now += 250;
  near(clock.position(), 42.25);
  // Seeking while waiting moves the time, and still waits.
  clock.hold();
  clock.seek(80);
  assert.equal(state(), "waiting");
  near(clock.position(), 80);
});

test("a lost output device stops the clock where the sound stopped; a jump elsewhere while waiting is followed once it moves", () => {
  const { clock, time, start } = playerClock();
  start("a", 50, true);
  time.now += 500;
  // App's native status poll: playing, but the position is the same as last time.
  clock.hold(50);
  time.now += 60_000;
  near(clock.position(), 50);
  clock.report("a", 50.25, true);
  assert.equal(clock.anchor().playing, true);
  near(clock.position(), 50.25);
  // The YouTube page: Play at 100, then its own seek bar back to 10 before the first report.
  clock.report("yt", 100, true, 2);
  clock.report("yt", 10, true, 2);
  near(clock.position(), 100, "one report may be only a place on the way");
  clock.report("yt", 10.25, true, 2);
  near(clock.position(), 10.25);
  assert.equal(clock.anchor().playing, true);
});

test("the audio element's own events hold and release the clock, only for the song it holds", () => {
  const calls = [];
  const clock = { hold: () => calls.push("hold"), release: position => calls.push(position) };
  const element = Object.assign(new EventTarget(), { seeking: false, readyState: 4, paused: false, currentTime: 0 });
  const fire = (name, state) => { Object.assign(element, state); element.dispatchEvent(new Event(name)); return calls.splice(0); };
  let current = true;
  const unbind = bindClockToSound(element, () => current, clock);
  assert.deepEqual(fire("seeking", { seeking: true, readyState: 1, currentTime: 90 }), ["hold"]);
  assert.deepEqual(fire("seeked", { seeking: false, readyState: 2 }), ["hold"], "at the place, without the data to play on");
  assert.deepEqual(fire("canplay", { readyState: 3 }), [90]);
  assert.deepEqual(fire("waiting", { readyState: 2, currentTime: 95 }), ["hold"]);
  assert.deepEqual(fire("canplay", { readyState: 4, paused: true }), [], "loaded, not started");
  assert.deepEqual(fire("playing", { paused: false }), [95]);
  current = false;
  assert.deepEqual(fire("waiting", { readyState: 2 }), [], "the source before this song");
  current = true;
  unbind();
  assert.deepEqual(fire("waiting", {}), []);
});

test("the store feeds song, position and play state as one step, or the YouTube web player's while it is the session", () => {
  const reports = [];
  let effect, listener;
  const base = { tracks: [{ id: "a" }, { id: "b" }], currentIndex: 0, localPlayRequest: 1, currentTime: 5, playing: true, onlineMedia: undefined };
  const { playingKeyOf, usePlaybackClockFeed } = load("src/app/usePlaybackClockFeed.ts", name => ({
    react: { useEffect: run => { effect = run; } },
    "../stores/playerStore": { usePlayerStore: { getState: () => base, subscribe: next => { listener = next; return () => { listener = undefined; }; } } },
    "./playbackClock": { playbackClock: { report: (...args) => reports.push(args) } }
  })[name]);
  usePlaybackClockFeed(false);
  const stop = effect();
  assert.deepEqual(reports, [["a", 5, true, 1]]);
  listener({ ...base, volume: 3 }, base);
  assert.equal(reports.length, 1, "nothing about playback changed");
  listener({ ...base, currentIndex: 1, localPlayRequest: 2, currentTime: 0 }, base);
  assert.deepEqual(reports.at(-1), ["b", 0, true, 2], "never the old song at 0");
  // The same song restarted at the same position still counts.
  listener({ ...base, localPlayRequest: 2 }, base);
  assert.deepEqual(reports.at(-1), ["a", 5, true, 2]);
  stop();
  assert.equal(listener, undefined);
  usePlaybackClockFeed(true);
  effect();
  assert.deepEqual(reports.at(-1), ["yt:", 0, false, 0]);
  const online = { ...base, onlineMedia: { trackId: "v1", title: "T", currentTime: 7, playing: true } };
  listener(online, base);
  assert.deepEqual(reports.at(-1), ["yt:v1", 7, true, 0]);
  assert.equal(playingKeyOf(online, true), "yt:v1");
  assert.equal(playingKeyOf(online, false), "a");
  assert.equal(playingKeyOf({ tracks: [], currentIndex: -1 }, false), "");
});

test("the OBS page's clock gives the player's position whatever its own performance.now() origin", () => {
  const { clock: player, time, start } = playerClock();
  const pageNow = () => time.now - 700;
  const page = new StreamClock(pageNow, () => time.now + WALL);
  const song = page.song("a");
  const pagePosition = () => { const { position, at, playing } = song.anchor(); return playing ? position + (pageNow() - at) / 1000 : position; };
  const send = () => { const { key, position, wall, playing } = player.anchor(); page.set(decodeLiveClock(JSON.stringify({ key, position, at: wall, playing }))); };
  let updates = 0;
  const stop = song.subscribe(() => { updates++; });
  start("a", 30, true);
  time.now += 40; // on its way, or replayed to a page that connects later
  send();
  near(pagePosition(), player.position());
  time.now += 12_345;
  near(pagePosition(), player.position());
  player.seek(100); send();
  near(pagePosition(), 100);
  time.now += 90;
  player.report("a", 100, false); send();
  near(pagePosition(), player.position());
  time.now += 5000;
  near(pagePosition(), player.position());
  assert.equal(updates, 3);
  // The player's wall clock never runs ahead; if it did, the time does not go backwards.
  page.set({ key: "a", position: 8, at: time.now + WALL + 999, playing: true });
  near(pagePosition(), 8);
  stop();
});

test("lyrics fading out stay on their own song's clock when the next song starts or the player goes away", () => {
  const time = { now: 1000 };
  const page = new StreamClock(() => time.now, () => time.now);
  const at = song => { const { position, at: since, playing } = song.anchor(); return playing ? position + (time.now - since) / 1000 : position; };
  const first = page.song("a"), second = page.song("b");
  page.set({ key: "a", position: 200, at: 1000, playing: true });
  near(at(first), 200);
  near(at(second), 0, "not started");
  time.now += 500;
  page.set({ key: "b", position: 0, at: 1500, playing: true });
  near(at(first), 200.5, "stopped where it was");
  time.now += 2000;
  near(at(first), 200.5);
  near(at(second), 2);
  page.freeze();
  time.now += 2000;
  near(at(second), 2);
});

test("the pages read only well-formed events", () => {
  assert.equal(decodeLiveStyle('{"accent":"#a1b2c3"}'), "#a1b2c3");
  for (const bad of ["{", "null", "[]", '{"accent":"red"}', '{"accent":"#a1b2c3;}"}']) assert.equal(decodeLiveStyle(bad), undefined, bad);
  assert.deepEqual(decodeLiveTrack('{"key":"k","title":"T","artist":3,"cover":"","pending":true}'), { key: "k", title: "T", artist: "", album: "", cover: null, pending: true });
  assert.equal(decodeLiveTrack('{"title":"T"}'), undefined);
  assert.deepEqual(decodeLiveLyrics('{"key":"k","lines":[[1.5,"a","甲"],[2,""]]}'), { key: "k", lines: [{ time: 1.5, text: "a", translation: "甲" }, { time: 2, text: "" }] });
  for (const bad of ['{"key":"k"}', '{"key":"k","lines":[["1","a"]]}', '{"key":"k","lines":[[1]]}']) assert.equal(decodeLiveLyrics(bad), undefined, bad);
  assert.deepEqual(decodeLiveClock('{"key":"k","position":-1,"at":5,"playing":false}'), { key: "k", position: 0, at: 5, playing: false, waiting: false });
  assert.equal(decodeLiveClock('{"key":"k","position":0,"at":5,"playing":false,"waiting":true}').waiting, true);
  for (const bad of ['{"key":"k","position":1,"playing":true}', '{"key":"k","position":1,"at":1,"playing":1}']) assert.equal(decodeLiveClock(bad), undefined, bad);
});

test("covers: only the music services' https images are loaded by the page itself", () => {
  const { isLiveCoverUrl } = load("src/live/liveConstants.ts");
  for (const url of ["https://p2.music.126.net/a.jpg", "https://i.ytimg.com/vi/x/hq.jpg", "https://y.gtimg.cn/a.jpg", "https://c1.kgimg.com/a.jpg"])
    assert.equal(isLiveCoverUrl(url), true, url);
  for (const url of [undefined, "", "blob:http://localhost/1", "auralis-media://local/C%3A%2Fa.jpg", "http://i.ytimg.com/a.jpg", "https://ytimg.com.evil.com/a.jpg", "https://a@i.ytimg.com/a.jpg", "https://i.ytimg.com:8443/a.jpg"])
    assert.equal(isLiveCoverUrl(url), false, String(url));
});

test("the player and the lyrics page draw the same lines component; each output page loads only its own code", () => {
  assert.match(read("src/components/NowPlayingLyrics.tsx"), /<LyricsLines lines=\{lines\} clock=\{playbackClock\} \/>/);
  const lyrics = read("src/live/LiveLyrics.tsx");
  assert.match(lyrics, /<LyricsLines lines=\{lyrics\.lines\} clock=\{songClock\} \/>/);
  assert.match(lyrics, /const shown = online && hasLines && lyrics\?\.key === track\?\.key;/);
  const app = read("src/live/LiveApp.tsx");
  for (const page of ["LiveVisualizer", "LiveLyrics", "LiveNowPlaying"]) assert.match(app, new RegExp(`lazy\\(\\(\\) => import\\("\\./${page}"\\)\\)`));
  assert.doesNotMatch(app, /VisualizerCanvas/);
  // Neither page has the player's stores or languages.
  for (const file of ["src/live/LiveLyrics.tsx", "src/live/LiveNowPlaying.tsx", "src/live/liveInfo.ts", "src/features/lyrics/LyricsLines.tsx"])
    assert.doesNotMatch(read(file), /from "[^"]*(?:stores\/|i18n)|window\.desktop/, file);
  const card = read("src/live/LiveNowPlaying.tsx");
  assert.match(card, /referrerPolicy="no-referrer"/);
  // A song still loading is playing, not paused; an empty queue keeps the last label for the fade-out.
  assert.match(card, /if \(next\?\.key\) setPlaying\(next\.playing \|\| next\.waiting\);/);
  assert.match(card, /if \(song\) setTrack\(next\);\n\s*setPresent\(song\);/);
  // Both show from the first song of a connection: a restarted player has none yet.
  for (const page of [lyrics, card]) {
    assert.match(page, /track: data => \{[\s\S]*?setOnline\(true\);/);
    assert.equal(page.match(/setOnline\(/g).length, 2);
    assert.doesNotMatch(page, /setOnline\(open\)/);
  }
  // Transparent pages: the card has a panel, the lyrics none.
  const css = read("src/live/live-info.css");
  assert.doesNotMatch(css.match(/\.live-lyrics \{[^}]*\}/)[0], /background/);
  assert.doesNotMatch(css, /backdrop-filter|filter: blur/);
  // OBS 30 and older (Chromium 103) have the mask only with its prefix, and no color-mix() at all.
  assert.match(css, /-webkit-mask-image: (linear-gradient\([^;]+\));[^\n]*\n\s*mask-image: \1;/);
  assert.match(css.match(/\.live-card-art \{[^}]*\}/)[0], /background: #142227;/);
  assert.doesNotMatch(css.replace(/@supports[^{]*\{\s*[^{]*\{[^}]*\}\s*\}/g, "").replace(/\/\*[\s\S]*?\*\//g, ""), /color-mix/);
});

const song = id => ({ id, name: id, format: "FLAC", url: `url:${id}`, sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac` });
const withControls = async options => {
  const player = createPlayback({ tracks: [song("A")], ...options });
  player.withControls = true;
  await player.settle();
  return player;
};
const clockCalls = player => player.of("clock").map(([, ...call]) => call);

test("a seek moves the clock only when something loaded really seeks, and it is what is heard", async () => {
  for (const nativePlayback of [false, true]) {
    let enable;
    const player = await withControls({ props: { nativePlayback }, reply: command => command.type === "enable" ? new Promise(resolve => { enable = resolve; }) : { ok: true } });
    player.log.length = 0;
    player.controls.seek(30);
    assert.deepEqual([clockCalls(player), player.s().currentTime], [[], 0], "nothing is loaded yet");
    enable({ ok: true });
    await player.settle();
    player.log.length = 0;
    player.controls.seek(30);
    assert.deepEqual(clockCalls(player), [["seek", 30]]);
    // Play right after a seek whose data is not there yet starts from the new place.
    assert.equal(player.s().currentTime, nativePlayback ? 0 : 30);
    assert.equal(player.playback.webSeekTarget.current, nativePlayback ? 0 : 30);
    // Previous past the first seconds starts the song over.
    player.store.setState({ currentTime: 20 });
    await player.settle();
    player.log.length = 0;
    player.controls.previous();
    assert.deepEqual(clockCalls(player), [["seek", 0]]);
    // The bar controls the paused online page while the local song plays on.
    await player.update({ onlineSession: true });
    player.log.length = 0;
    player.controls.seek(50);
    assert.deepEqual([clockCalls(player), player.of("browser")], [[], [["browser", "seek"]]]);
    // The page itself is what is heard.
    await player.update({ onlinePlaybackSession: true, nativePlayback: false });
    const place = () => [player.s().currentTime, player.playback.webSeekTarget.current], before = place();
    player.log.length = 0;
    player.controls.seek(50);
    assert.deepEqual(clockCalls(player), [["seek", 50]]);
    assert.deepEqual(place(), before, "the local song keeps its own place");
    assert.notEqual(before[0], 50);
  }
});

test("Previous starts the song over after its first 3 seconds, before that it goes back one", async () => {
  for (const [currentTime, index] of [[2.9, 0], [3.1, 1]]) {
    const player = await withControls({ tracks: [song("A"), song("B")], state: { currentIndex: 1 },
      desktop: { library: { prepare: async source => ({ ok: true, url: `prepared:${source}`, path: source }) } } });
    player.store.setState({ currentTime });
    await player.settle();
    player.controls.previous();
    await player.settle();
    assert.equal(player.s().currentIndex, index, `${currentTime} s`);
  }
});

test("a source going on from a saved position is loaded at 0 first: that is no position to report", async () => {
  const player = await withControls({ state: { currentTime: 60 } });
  assert.deepEqual(player.of("load"), [["load", "url:A"]]);
  player.listeners.get("timeupdate")();
  assert.equal(player.s().currentTime, 60);
  player.audioEngine.element.currentTime = 61;
  player.listeners.get("timeupdate")();
  assert.equal(player.s().currentTime, 61);
  assert.equal(player.playback.webSeekTarget.current, 0, "there: from now on 0 means 0");
});

test("every start waits for its sound, and another source under the same song waits again", async () => {
  for (const nativePlayback of [false, true]) {
    const player = await withControls({ props: { nativePlayback }, state: { playing: true } });
    const start = nativePlayback ? ["native", "play"] : ["play"], sound = ["clock", nativePlayback ? "release" : "sync"];
    const order = () => player.log.map(entry => entry.slice(0, 2)).filter(([kind, type]) => kind === "clock" || kind === "play" || type === "play" || type === "load" || kind === "load");
    assert.deepEqual(order(), [["clock", "hold"], nativePlayback ? ["native", "load"] : ["load", "url:A"], start, sound]);
    player.log.length = 0;
    player.s().reloadCurrentTrack();
    await player.settle();
    assert.deepEqual(order(), [["clock", "hold"], nativePlayback ? ["native", "load"] : ["load", "url:A"], start, sound]);
  }
  // A start that was paused before its sound came does not run the clock.
  let started;
  const player = await withControls({ props: { nativePlayback: true }, reply: command => command.type === "play" ? new Promise(resolve => { started = resolve; }) : { ok: true }, state: { playing: true } });
  player.s().setPlaying(false);
  started({ ok: true });
  await player.settle();
  assert.deepEqual(clockCalls(player).filter(([call]) => call === "release"), []);
  const web = await withControls({});
  web.audioEngine.onPlay = () => new Promise(resolve => { started = resolve; });
  web.s().setPlaying(true); await web.settle();
  web.s().setPlaying(false); await web.settle();
  started();
  await web.settle();
  assert.equal(web.of("play").length, 1);
  assert.deepEqual(clockCalls(web).filter(([call]) => call === "sync"), []);
});

test("a native position that stands still while playing holds the clock there", async () => {
  let position = 10;
  const player = await withControls({ props: { nativePlayback: true }, state: { playing: true }, reply: () => ({ ok: true, position, duration: 200 }) });
  player.log.length = 0;
  await player.window.run("interval");
  assert.deepEqual(clockCalls(player), []);
  await player.window.run("interval");
  assert.deepEqual(clockCalls(player), [["hold", 10]]);
  position = 11;
  await player.window.run("interval");
  assert.equal(clockCalls(player).length, 1);
  // Paused it stands still by right, also for the first report after Play.
  player.s().setPlaying(false); await player.settle();
  await player.window.run("interval");
  player.s().setPlaying(true); await player.settle();
  player.log.length = 0;
  await player.window.run("interval");
  assert.deepEqual(clockCalls(player), []);
});

test("Stop puts the clock at 0 before the store says so, and the clock follows only its own source", async () => {
  const player = await withControls({ state: { playing: true, currentTime: 40 } });
  assert.equal(player.clockIsCurrent(), true);
  player.log.length = 0;
  player.store.subscribe((next, previous) => { if (next.currentTime !== previous.currentTime) player.log.push(["time", next.currentTime]); });
  player.controls.stopPlayback();
  assert.deepEqual(player.log.filter(([kind]) => ["clock", "time"].includes(kind)), [["clock", "seek", 0], ["time", 0]]);
  // (Repeat-one starting over: playback-transitions.test, LA02.)
  const isCurrent = player.clockIsCurrent;
  player.s().reloadCurrentTrack();
  await player.settle();
  assert.equal(isCurrent(), false, "the clock of the earlier request");
  assert.equal(player.clockIsCurrent(), true);
});

test("the player sends lyrics and cover images only to pages that show them, and its clock's wall time", () => {
  const app = readAppSource();
  // The clock's effect comes first: the feed then sends the new song's time.
  assert.match(app, /usePlaybackClockFeed\(onlinePlaybackSession\);[\s\S]*?useLiveOutputInfo\(liveOutput, \{\n\s*key: playingKeyOf\(state, onlinePlaybackSession\)/);
  // What is heard, also while the player bar controls the paused YouTube page.
  assert.match(app, /const liveMedia = onlinePlaybackSession \? state\.onlineMedia : undefined;/);
  assert.match(app, /lyricsKey: liveMedia \? "" : lyricsKeyOf\(current\)/);
  const hook = read("src/app/useLiveOutput.ts");
  assert.match(hook, /const lyricsShown = on && pages\.lyrics > 0;/);
  assert.match(hook, /const cardShown = on && pages\.nowplaying > 0;/);
  assert.match(hook, /useTrackLyrics\(lyricsShown \? lyricsKey : ""\)/);
  assert.match(hook, /if \(!cardShown \|\| !coverPending \|\| !cover \|\| !coverId\) return;/);
  // A picture has a random name, the same for each song that shows it; its URL stays here.
  assert.match(hook, /const coverId = useMemo\(\(\) => cover \? crypto\.randomUUID\(\) : undefined, \[cover\]\);/);
  assert.match(hook, /pushCover\(\{ id: coverId, bytes \}\)/);
  assert.match(hook, /pushClock\(\{ key: anchor\.key, position: anchor\.position, at: anchor\.wall, playing: anchor\.playing, waiting: anchor\.waiting \}\)/);
  // An unreadable cover is given up, so the card shows its placeholder.
  assert.match(hook, /\.catch\(\(\) => \{ if \(!cancelled\) setFailedCover\(cover\); \}\)/);
});

test("the pages' accent reads on dark, as #rrggbb", () => {
  const color = load("src/utils/color.ts");
  const { liveAccentOf } = load("src/app/useLiveOutput.ts", name => name === "../utils/color" ? color : {});
  for (const accent of ["#8f75ff", "#a5501b", "#123", "rgb(20 30 40)", "nonsense"]) {
    const result = liveAccentOf(accent);
    assert.match(result, /^#[0-9a-f]{6}$/, accent);
    assert.ok(color.contrastRatio(color.parseColor(result), color.parseColor(color.DARK_THEME_SURFACE)) >= 4.4, `${accent} -> ${result}`);
  }
});
