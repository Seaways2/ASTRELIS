// Live output LO-1 (docs/notes/LIVE-OUTPUT-PLAN.md): the OBS visualizer page draws the
// player's visualizer from the streamed scene and frames, and the player stops
// its own visualizer while such a page is connected but keeps analysing.
// The lyrics and song card pages (LO-2) are in live-output-pages.test.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const load = (relative, requireFn = () => ({}), globals = {}) => {
  const exports = {};
  const output = ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", ...Object.keys(globals), output)(exports, requireFn, ...Object.values(globals));
  return exports;
};

const visualizerMode = load("src/utils/visualizerMode.ts");
const { encodeLiveScene, decodeLiveScene } = load("src/live/liveScene.ts", name => ({ "../utils/visualizerMode": visualizerMode })[name]);
const { LiveAudioSource } = load("src/live/liveAudio.ts", () => ({}), { atob: text => Buffer.from(text, "base64").toString("latin1") });

const scene = (overrides = {}) => ({
  mode: "particleBloom", accent: "#8f75ff", sourceKey: "a:false:true:1:0", stopped: false,
  studio: undefined, gpuStars: false, aurora: { preset: "theme", theme: "#8f75ff", liquid: false, bands: 3, reflection: .4, ripple: .2 },
  settings: { smoothing: .7, sensitivity: 1.2, barCount: 96, lowPerformance: false, vuReference: -12 },
  glowStrength: .8, playbackActive: true, playing: true, calm: false,
  budget: { maxBackingRatio: 1.6, maxBackingPixels: Number.POSITIVE_INFINITY, particleScale: 1, glintScale: 1 },
  ...overrides
});

test("a scene survives JSON, including the medium budget's unlimited pixel count", () => {
  const text = encodeLiveScene(scene());
  assert.doesNotMatch(text, /Infinity/);
  assert.equal(JSON.parse(text).budget.maxBackingPixels, null);
  const decoded = decodeLiveScene(text);
  assert.equal(decoded.budget.maxBackingPixels, Number.POSITIVE_INFINITY);
  assert.deepEqual({ ...decoded, budget: undefined }, { ...JSON.parse(JSON.stringify(scene())), budget: undefined });
  assert.equal(decodeLiveScene(encodeLiveScene(scene({ budget: { ...scene().budget, maxBackingPixels: 3_000_000 } }))).budget.maxBackingPixels, 3_000_000);
  assert.equal(decodeLiveScene(encodeLiveScene(scene({ mode: "studioVu" }))).mode, "studioVu");
  for (const bad of ["{", "[]", JSON.stringify({ ...scene(), mode: "overview" }), JSON.stringify({ ...scene(), settings: null }),
    JSON.stringify({ ...scene(), accent: 3 }), JSON.stringify({ ...scene(), budget: undefined })])
    assert.equal(decodeLiveScene(bad), undefined, bad.slice(0, 40));
});

test("the page's audio source holds the player's latest frame with the player's own frame id", () => {
  const source = new LiveAudioSource();
  assert.equal(source.getFrequencyData().length, 256);
  assert.equal(source.meters().stopped, true);
  const bins = Buffer.alloc(256);
  bins[0] = 200; bins[255] = 7;
  const meters = { left: .5, right: .4, peak: .6, rms: .3, low: .2, mid: .1, high: .05, sampleRate: 44100, tubeBands: { left: [1, 2, 3], right: [4, 5, 6] } };
  assert.equal(source.receive(JSON.stringify({ f: bins.toString("base64"), id: 1234.5, m: meters })), true);
  assert.equal(source.frameId(), 1234.5);
  assert.equal(source.getFrequencyData()[0], 200);
  assert.equal(source.getFrequencyData()[255], 7);
  assert.deepEqual(source.meters(), meters);
  // A broken event leaves the last good frame.
  for (const bad of ["{", JSON.stringify({ f: Buffer.alloc(12).toString("base64"), id: 1, m: meters }), JSON.stringify({ f: bins.toString("base64"), id: "1", m: meters }),
    JSON.stringify({ f: "!!", id: 2, m: meters }), JSON.stringify({ f: bins.toString("base64"), id: 2 })])
    assert.equal(source.receive(bad), false);
  assert.equal(source.frameId(), 1234.5);
  source.silence();
  assert.equal(source.getFrequencyData().every(value => value === 0), true);
  assert.equal(source.meters().stopped, true);
  assert.equal(source.meters().sampleRate, 44100);
  assert.notEqual(source.frameId(), 1234.5);
});

test("the page finds its stream next to itself, or (source build) at a 127.0.0.1 address it was given", () => {
  const { liveStreamUrl, livePageOf } = load("src/live/liveStream.ts");
  assert.equal(liveStreamUrl({ href: "http://127.0.0.1:41800/live/visualizer", search: "" }), "http://127.0.0.1:41800/live/stream?page=visualizer");
  assert.equal(liveStreamUrl({ href: "http://127.0.0.1:41800/live/lyrics?mode=pulse", search: "?mode=pulse" }, "lyrics"), "http://127.0.0.1:41800/live/stream?page=lyrics");
  const dev = "?stream=" + encodeURIComponent("http://127.0.0.1:41800/live/stream");
  assert.equal(liveStreamUrl({ href: `http://localhost:41739/live.html${dev}`, search: dev }, "nowplaying"), "http://127.0.0.1:41800/live/stream?page=nowplaying");
  for (const stream of ["https://example.com/live/stream", "http://192.168.1.2:41800/live/stream", "http://127.0.0.1:41800/other", "javascript:alert(1)"]) {
    const search = "?stream=" + encodeURIComponent(stream);
    assert.equal(liveStreamUrl({ href: `http://127.0.0.1:41800/live/visualizer${search}`, search }), "http://127.0.0.1:41800/live/stream?page=visualizer", stream);
  }
  for (const page of ["visualizer", "lyrics", "nowplaying"]) {
    assert.equal(livePageOf({ pathname: `/live/${page}`, search: "" }), page);
    assert.equal(livePageOf({ pathname: "/live.html", search: `?page=${page}&stream=x` }), page);
  }
  assert.equal(livePageOf({ pathname: "/live.html", search: "" }), "visualizer");
  assert.equal(livePageOf({ pathname: "/live.html", search: "?page=other" }), "visualizer");
});

test("the page reconnects after the player goes away and treats a silent stream as lost", () => {
  const timers = new Map();
  let nextTimer = 1;
  const fakeWindow = {
    setTimeout: (callback, delay) => { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout: id => timers.delete(id)
  };
  const sources = [];
  class FakeEventSource {
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 0; this.listeners = new Map(); this.closed = false; sources.push(this); }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    emit(name, data) { this.listeners.get(name)?.({ data }); }
    close() { this.closed = true; this.readyState = 2; }
  }
  const stream = load("src/live/liveStream.ts", () => ({}), { window: fakeWindow, EventSource: FakeEventSource });
  const runTimer = delay => {
    const entry = [...timers.entries()].find(([, timer]) => timer.delay === delay);
    assert.ok(entry, `a ${delay} ms timer`);
    timers.delete(entry[0]);
    entry[1].callback();
  };
  const seen = [];
  const stop = stream.connectLiveStream("http://127.0.0.1:41800/live/stream", {
    events: { scene: data => seen.push(["scene", data]), audio: data => seen.push(["audio", data]) }, connected: open => seen.push(["open", open])
  });
  assert.equal(sources.length, 1);
  sources[0].emit("open");
  sources[0].emit("scene", "s");
  sources[0].emit("audio", "a");
  assert.deepEqual(seen, [["open", true], ["scene", "s"], ["audio", "a"]]);
  // A dropped connection that EventSource retries itself: only reported.
  sources[0].readyState = 0;
  sources[0].emit("error");
  assert.deepEqual(seen.at(-1), ["open", false]);
  assert.equal(sources.length, 1);
  sources[0].emit("open");
  // Refused for good (the port closed): a new connection after the retry delay.
  sources[0].readyState = FakeEventSource.CLOSED;
  sources[0].emit("error");
  runTimer(stream.LIVE_STREAM_RETRY_MS);
  assert.equal(sources.length, 2);
  sources[1].emit("open");
  // No event, not even a heartbeat, for the stall time: lost, and connected again.
  runTimer(stream.LIVE_STREAM_STALL_MS);
  assert.deepEqual(seen.at(-1), ["open", false]);
  assert.equal(sources[1].closed, true);
  runTimer(0);
  assert.equal(sources.length, 3);
  stop();
  assert.equal(sources[2].closed, true);
  assert.equal(timers.size, 0);
});

test("each page streams from a host name of its own, and from the plain one where that never opens", () => {
  const timers = new Map();
  let nextTimer = 1;
  const fakeWindow = {
    setTimeout: (callback, delay) => { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout: id => timers.delete(id)
  };
  const sources = [];
  class FakeEventSource {
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 0; this.listeners = new Map(); sources.push(this); }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    emit(name, data) { this.listeners.get(name)?.({ data }); }
    refuse() { this.readyState = 2; this.emit("error"); }
    close() { this.readyState = 2; }
  }
  const { connectLiveStream, ownStreamUrl, LIVE_STREAM_RETRY_MS } = load("src/live/liveStream.ts", () => ({}), { window: fakeWindow, EventSource: FakeEventSource });
  const runTimer = delay => {
    const [id, timer] = [...timers.entries()].find(([, entry]) => entry.delay === delay);
    timers.delete(id);
    timer.callback();
  };
  const plain = "http://127.0.0.1:41800/live/stream?page=lyrics";
  const own = /^http:\/\/live-[a-z0-9]{1,40}\.localhost:41800\/live\/stream\?page=lyrics$/;
  // A browser opens 6 connections per host name; every page keeps one.
  assert.match(ownStreamUrl(plain), own);
  assert.notEqual(ownStreamUrl(plain), ownStreamUrl(plain));
  const stop = connectLiveStream(plain, { events: {}, connected() {} });
  assert.match(sources[0].url, own);
  sources[0].refuse();
  runTimer(LIVE_STREAM_RETRY_MS);
  assert.equal(sources[1].url, plain);
  sources[1].refuse();
  runTimer(LIVE_STREAM_RETRY_MS);
  assert.equal(sources[2].url, sources[0].url, "neither yet (the player is off): both are tried");
  sources[2].emit("open");
  sources[2].refuse();
  runTimer(LIVE_STREAM_RETRY_MS);
  assert.equal(sources[3].url, sources[0].url, "the one that worked is kept");
  stop();
});

test("the output page renders the player's own VisualizerCanvas with the stream as its source, transparent and without pointer effects", () => {
  const page = read("src/live/LiveVisualizer.tsx");
  assert.match(page, /<VisualizerCanvas/);
  assert.match(page, /audioSource=\{audio\}/);
  assert.match(page, /interactive=\{false\}/);
  // Always the dark version (the light theme's ink would show inverted on stream).
  assert.match(page, /ink=\{false\}/);
  assert.match(page, /key=\{`\$\{scene\.mode\}-/);
  assert.match(page, /playing=\{online && scene\.playing\}/);
  const css = read("src/live/live.css");
  assert.match(css, /html, body, #live \{[^}]*background: transparent;/);
  assert.match(read("live.html"), /<script type="module" src="\/src\/live\/main\.tsx"><\/script>/);
  const vite = read("vite.config.ts");
  assert.match(vite, /live: fileURLToPath\(new URL\("\.\/live\.html", import\.meta\.url\)\)/);
  assert.match(vite, /index: fileURLToPath\(new URL\("\.\/index\.html", import\.meta\.url\)\)/);
  // The page never loads the player's audio engine.
  for (const file of ["src/live/LiveApp.tsx", "src/live/LiveVisualizer.tsx", "src/live/LiveLyrics.tsx", "src/live/LiveNowPlaying.tsx", "src/live/liveInfo.ts", "src/features/lyrics/LyricsLines.tsx", "src/live/liveAudio.ts", "src/live/liveScene.ts", "src/live/liveStream.ts", "src/live/main.tsx", "src/visualizers/VisualizerCanvas.tsx", "src/visualizers/visualizerHost.ts"])
    assert.doesNotMatch(read(file), /from "\.\.\/audio\/AudioEngine"/, file);
});

test("the built OBS page may open its stream on a host name of its own; the player's window may not", () => {
  const source = read("vite.config.ts").replaceAll("import.meta.url", JSON.stringify(require("node:url").pathToFileURL(root + "/").href));
  const exports = {};
  Function("exports", "require", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, id =>
    id === "vite" ? { defineConfig: config => config } : id === "node:url" ? require(id) : { default: () => ({}) });
  const plugin = exports.default.plugins.find(item => item.name === "astrelis-content-security-policy");
  assert.equal(plugin.apply, "build");
  const policy = page => Object.fromEntries(plugin.transformIndexHtml("", { path: page })[0].attrs.content.split("; ").map(line => [line.split(" ")[0], line.split(" ").slice(1)]));
  const live = policy("/live.html"), app = policy("/index.html");
  assert.deepEqual(live["connect-src"], ["'self'", "data:", "blob:", "http://*.localhost:*"]);
  assert.ok(app["connect-src"].includes("auralis-media:"));
  assert.ok(!app["connect-src"].some(item => item.includes("localhost")));
  // Covers of online songs come from the music services.
  assert.ok(live["img-src"].includes("https:"));
  assert.deepEqual(live["script-src"], app["script-src"]);
});

test("with an OBS visualizer page connected the player stops its own visualizer and keeps analysing, also minimized", () => {
  const app = readAppSource();
  assert.match(app, /const liveOutputActive = liveVisualizerShown\(liveOutput\);/);
  assert.match(app, /const analysisNeeded = playbackActive && \(liveVisualizerFed\(liveOutput\) \|\| \(visualsVisible && \(/);
  assert.match(app, /visible=\{visualsVisible && !liveOutputActive\}/);
  assert.match(app, /audioSource=\{audioEngine\}/);
  assert.match(app, /\$\{liveOutputActive \? "visual-live-output" : ""\}/);
  assert.match(app, /liveOutputActive && <div className="visual-live-note" role="status">\{t\("liveOutput\.drawingElsewhere"\)\}<\/div>/);
  assert.match(app, /const liveScene = liveOutput\.feed\.on \? encodeLiveScene\(\{/);
  assert.match(app, /useLiveOutputFeed\(liveOutput, liveScene, displayedVisualizer === "studioVu", playbackActive\);/);
  const css = read("src/styles/appearance/visualizer.css");
  assert.match(css, /\.visual-area\.visual-live-output \.visualizer-canvas \{ opacity: 0;/);
});

test("the feed runs on a timer (not rAF), sends only new frames and nothing while output is off", () => {
  const hook = read("src/app/useLiveOutput.ts");
  assert.match(hook, /export const LIVE_FRAME_MS = 16;/);
  // Lyrics and song card pages leave the player's own visualizer running.
  assert.match(hook, /export const liveVisualizerShown = \(state: LiveOutputState\) => state\.feed\.on && state\.feed\.visualizerShown;/);
  // A Spout page that cannot be sent yet is fed all the same.
  assert.match(hook, /export const liveVisualizerFed = \(state: LiveOutputState\) => state\.feed\.on && state\.feed\.pages\.visualizer > 0;/);
  assert.match(hook, /const sending = liveVisualizerFed\(state\);/);
  assert.match(hook, /window\.setInterval\(/);
  assert.doesNotMatch(hook, /requestAnimationFrame/);
  assert.match(hook, /const frequency = audioEngine\.getFrequencyData\(\);\s*const frameId = audioEngine\.frameId\(\);\s*if \(frameId === lastId\) return;/);
  assert.match(hook, /api\.pushFrame\(\{ frequency: frequency\.slice\(\), frameId, meters: audioEngine\.meters\(tubes\) \}\);/);
  assert.match(hook, /if \(state\.feed\.on && scene\) window\.desktop\?\.liveOutput\?\.pushScene\(scene\);/);
});

test("settings: the live output card sits before the cache card, a column per output with its link and Spout switch", () => {
  const settings = read("src/components/SystemSettings.tsx");
  assert.match(settings, /<LiveOutputSettings \/>\n\s*<CacheSettings \/>\n\s*<DefaultPlayerSettings \/>/);
  const card = read("src/components/LiveOutputSettings.tsx");
  assert.match(card, /configure\(\{ enabled: event\.target\.checked \}\)/);
  assert.match(card, /configure\(\{ spout: \{ \[page\]: on \} \}\)/);
  // It spans the row (the cards below fill theirs), its columns by its own width.
  const css = read("src/styles/settings.css");
  assert.match(css, /\.live-output-settings \{ grid-column: 1 \/ -1; container: live-output \/ inline-size; \}/);
  assert.match(css, /\.live-output-pages \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /@container live-output \(max-width: 860px\) \{\s*\.live-output-pages \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  // StrictMode remounts (source build): the switch must not stay busy after its first use.
  assert.match(card, /useEffect\(\(\) => \{ mounted\.current = true; return \(\) => \{ mounted\.current = false; \}; \}, \[\]\);/);
  assert.match(card, /LIVE_PAGES\.map\(page => <LiveOutputPage key=\{page\} page=\{page\} port=\{state\.port\}/);
  const { LIVE_PAGES, livePageUrl } = load("src/live/liveConstants.ts");
  assert.deepEqual(LIVE_PAGES.map(page => livePageUrl(41800, page)),
    ["http://127.0.0.1:41800/live/visualizer", "http://127.0.0.1:41800/live/lyrics", "http://127.0.0.1:41800/live/nowplaying"]);
  const { liveOutputMessages } = load("src/i18n/liveOutput.ts");
  for (const [language, messages] of Object.entries(liveOutputMessages)) {
    assert.deepEqual(Object.keys(messages), Object.keys(liveOutputMessages["zh-CN"]), language);
    for (const page of LIVE_PAGES) for (const kind of ["link", "linkHint", "spoutHint"]) assert.ok(messages[`liveOutput.${kind}.${page}`], `${language} ${kind} ${page}`);
    for (const code of ["MODULE", "NO_GPU", "LIST", "FAILED"]) assert.ok(messages[`liveOutput.spoutError.${code}`], `${language} ${code}`);
  }
});
