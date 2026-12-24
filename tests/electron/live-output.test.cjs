// Live output LO-1 and LO-2 (docs/notes/LIVE-OUTPUT-PLAN.md): the 127.0.0.1 page server and
// its stream, the checks on what the player sends, the saved switch and the IPC.
// The server runs on a real socket here (port 0: a free one), in plain Node.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const Module = require("node:module");

const root = path.resolve(__dirname, "../..");
const { LiveOutputServer } = require(path.join(root, "dist-electron/liveOutput/LiveOutputServer.js"));
const protocol = require(path.join(root, "dist-electron/liveOutput/liveOutputProtocol.js"));
const { liveAudioData, liveSceneData, LIVE_OUTPUT_DEFAULT_PORT } = protocol;
const { LiveOutputSettingsFile, defaultLiveOutputSettings, normalizeLiveOutputSettings, validateLiveOutputPatch } =
  require(path.join(root, "dist-electron/liveOutput/liveOutputSettings.js"));

function tempDirectory(t, prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return directory;
}

function distFixture(t) {
  const dist = tempDirectory(t, "astrelis-live-dist-");
  fs.mkdirSync(path.join(dist, "assets"));
  fs.writeFileSync(path.join(dist, "live.html"), "<!doctype html><script type=\"module\" src=\"./assets/live-a1.js\"></script>");
  fs.writeFileSync(path.join(dist, "assets", "live-a1.js"), "export {};");
  fs.writeFileSync(path.join(dist, "assets", "cy02-b2.webp"), Buffer.from([82, 73, 70, 70]));
  fs.writeFileSync(path.join(dist, "secret.txt"), "not served");
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html>player");
  return dist;
}

function request(port, pathname, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ host: "127.0.0.1", port, path: pathname, method, headers, agent: false }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

/** An SSE client: parsed events in arrival order. */
function openStream(port, headers = {}, page) {
  return new Promise((resolve, reject) => {
    const outgoing = http.get({ host: "127.0.0.1", port, path: page ? `/live/stream?page=${page}` : "/live/stream", headers, agent: false }, response => {
      const events = [];
      let buffer = "";
      let ended = false;
      response.setEncoding("utf8");
      response.on("data", chunk => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (name && data !== undefined) events.push({ name, data });
        }
      });
      response.on("end", () => { ended = true; });
      response.on("error", () => { ended = true; });
      resolve({
        status: response.statusCode, headers: response.headers, events,
        get ended() { return ended; },
        close() { outgoing.destroy(); }
      });
    });
    outgoing.on("error", reject);
  });
}

async function until(check, what, timeout = 2000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) assert.fail(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

const NO_PAGES = { visualizer: 0, lyrics: 0, nowplaying: 0 };
const meters = { left: .5, right: .4, peak: .6, rms: .3, low: .2, mid: .1, high: .05, sampleRate: 48000 };
const frame = (id = 1) => ({ frequency: new Uint8Array(256).fill(id % 256), frameId: id, meters });

async function started(t, options) {
  const counts = [];
  const server = new LiveOutputServer({ distDir: distFixture(t), onClients: count => counts.push(count), ...options });
  const port = await server.start(0);
  t.after(() => server.stop());
  return { server, port, counts };
}

test("the page server listens on 127.0.0.1 only and serves the page and flat assets with their types", async t => {
  const { server, port } = await started(t);
  assert.equal(server.listening, true);
  const page = await request(port, "/live/visualizer");
  assert.equal(page.status, 200);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(page.headers["cache-control"], "no-store");
  assert.match(page.body.toString(), /\.\/assets\/live-a1\.js/);
  const script = await request(port, "/live/assets/live-a1.js");
  assert.equal(script.status, 200);
  // Module scripts and workers only run with a JavaScript type.
  assert.equal(script.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(script.headers["x-content-type-options"], "nosniff");
  assert.equal((await request(port, "/live/assets/cy02-b2.webp")).headers["content-type"], "image/webp");
  assert.equal((await request(port, "/live/assets/live-a1.js", { method: "HEAD" })).body.length, 0);
  for (const pathname of ["/live/assets/..%2Fsecret.txt", "/live/assets/..%5Clive.html", "/live/assets/.hidden.js", "/live/assets/missing.js",
    "/live/assets/../index.html", "/live/visualizer/", "/index.html", "/secret.txt", "/live/assets/live-a1.exe"])
    assert.equal((await request(port, pathname)).status, 404, pathname);
  assert.equal((await request(port, "/live/visualizer", { method: "POST" })).status, 405);
  // Another name for this machine (DNS rebinding) is refused.
  assert.equal((await request(port, "/live/visualizer", { headers: { host: `evil.example:${port}` } })).status, 403);
  assert.equal((await request(port, "/live/visualizer", { headers: { host: `localhost:${port}` } })).status, 200);
  const address = await new Promise(resolve => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => { resolve(socket.remoteAddress); socket.destroy(); });
  });
  assert.equal(address, "127.0.0.1");
});

test("the stream counts pages, replays the latest scene and frame, and forgets a page that leaves", async t => {
  const { server, port, counts } = await started(t, { heartbeatMs: 25 });
  server.publishScene(liveSceneData(JSON.stringify({ mode: "spectrum", accent: "#39d9e9" })));
  server.publishAudio(liveAudioData(frame(7)));
  const first = await openStream(port);
  assert.equal(first.status, 200);
  assert.equal(first.headers["content-type"], "text/event-stream; charset=utf-8");
  await until(() => first.events.length >= 2, "the replayed scene and frame");
  assert.deepEqual(first.events.slice(0, 2).map(event => event.name), ["scene", "audio"]);
  assert.equal(JSON.parse(first.events[0].data).mode, "spectrum");
  assert.equal(JSON.parse(first.events[1].data).id, 7);
  assert.deepEqual(counts, [1]);
  assert.equal(server.clientCount, 1);
  server.publishAudio(liveAudioData(frame(8)));
  await until(() => first.events.some(event => event.name === "audio" && JSON.parse(event.data).id === 8), "a new frame");
  // The heartbeat is an event, so the page can tell a live stream from a dead one.
  await until(() => first.events.some(event => event.name === "hb"), "a heartbeat");
  // Another site's page may not connect (and would not count).
  const foreign = await openStream(port, { origin: "https://example.com" });
  assert.equal(foreign.status, 403);
  const second = await openStream(port, { origin: `http://127.0.0.1:${port}` });
  assert.equal(second.status, 200);
  await until(() => server.clientCount === 2, "the second page");
  first.close();
  await until(() => server.clientCount === 1, "the first page leaving");
  second.close();
  await until(() => server.clientCount === 0, "the last page leaving");
  assert.deepEqual(counts, [1, 2, 1, 0]);
});

test("each page may stream from its own .localhost name; nothing else is served there", async t => {
  const { port } = await started(t);
  const origin = `http://127.0.0.1:${port}`;
  // More pages than a browser's 6 connections per host name, each on another name.
  const pages = [];
  for (let index = 0; index < 8; index++) pages.push(await openStream(port, { host: `live-p${index}.localhost:${port}`, origin }, "nowplaying"));
  for (const page of pages) {
    assert.equal(page.status, 200);
    // The page itself is on 127.0.0.1: for it the stream is another origin.
    assert.equal(page.headers["access-control-allow-origin"], origin);
    assert.equal(page.headers.vary, "Origin");
    page.close();
  }
  const host = `live-p1.localhost:${port}`;
  for (const pathname of ["/live/lyrics", "/live/visualizer", "/live/assets/live-a1.js", "/live/cover/x"])
    assert.equal((await request(port, pathname, { headers: { host } })).status, 404, pathname);
  for (const bad of [`localhost.evil.example:${port}`, `live-p1.localhost.evil.example:${port}`, `live-p1.localhost:${port + 1}`, `other.localhost:${port}`, `live-.localhost:${port}`, `live-a.live-b.localhost:${port}`])
    assert.equal((await openStream(port, { host: bad, origin })).status, 403, bad);
  // Another site's page may not read it there either.
  assert.equal((await openStream(port, { host, origin: "https://example.com" })).status, 403);
  assert.equal((await openStream(port, { host, origin: `http://${host}` })).status, 403);
});

test("stopping ends every stream and frees the port; a taken port is reported, never moved", async t => {
  const { server, port, counts } = await started(t);
  const page = await openStream(port);
  await until(() => server.clientCount === 1, "the page");
  await server.stop();
  assert.equal(server.listening, false);
  await until(() => page.ended, "the stream to end");
  assert.equal(counts.at(-1), 0);
  await assert.rejects(request(port, "/live/visualizer"), /ECONNREFUSED/);
  const again = new LiveOutputServer({ distDir: distFixture(t) });
  assert.equal(await again.start(port), port);
  const rival = new LiveOutputServer({ distDir: distFixture(t) });
  await assert.rejects(rival.start(port), error => error.code === "EADDRINUSE");
  assert.equal(rival.listening, false);
  await again.stop();
});

test("source build: the page comes from the Vite dev server and only its origin may read the stream", async t => {
  const { port } = await started(t, { devUrl: "http://localhost:41739" });
  const page = await request(port, "/live/visualizer?mode=pulse&stream=http://elsewhere/");
  assert.equal(page.status, 302);
  const target = new URL(page.headers.location);
  assert.equal(target.origin, "http://localhost:41739");
  assert.equal(target.pathname, "/live.html");
  assert.equal(target.searchParams.get("mode"), "pulse");
  assert.equal(target.searchParams.get("stream"), `http://127.0.0.1:${port}/live/stream`);
  const dev = await openStream(port, { origin: "http://localhost:41739" });
  assert.equal(dev.status, 200);
  assert.equal(dev.headers["access-control-allow-origin"], "http://localhost:41739");
  dev.close();
  assert.equal((await openStream(port, { origin: "http://localhost:41740" })).status, 403);
});

test("frames from the player are rebuilt from checked numbers; anything else is dropped", () => {
  const data = JSON.parse(liveAudioData({ ...frame(3), meters: { ...meters, leftRms: .2, stopped: true, extra: "x", tubeBands: { left: [1, 2, 3], right: [4, 5, 6] } } }));
  assert.equal(Buffer.from(data.f, "base64").length, 256);
  assert.equal(Buffer.from(data.f, "base64")[0], 3);
  assert.equal(data.id, 3);
  assert.deepEqual(data.m, { ...meters, leftRms: .2, stopped: true, tubeBands: { left: [1, 2, 3], right: [4, 5, 6] } });
  for (const bad of [null, "frame", { ...frame(), frequency: new Uint8Array(255) }, { ...frame(), frequency: Array(256).fill(0) },
    { ...frame(), frameId: Number.NaN }, { ...frame(), meters: { ...meters, peak: "1" } }, { ...frame(), meters: undefined }])
    assert.equal(liveAudioData(bad), undefined);
  assert.equal(JSON.parse(liveAudioData({ ...frame(), meters: { ...meters, tubeBands: { left: [1, 2], right: [4, 5, 6] } } })).m.tubeBands, undefined);
  // Buffers from IPC are Uint8Arrays over a larger pool: only the 256 bytes go out.
  const pooled = Buffer.alloc(512, 9).subarray(128, 384);
  assert.equal(Buffer.from(JSON.parse(liveAudioData({ ...frame(), frequency: pooled })).f, "base64").length, 256);
});

test("a scene must be one JSON object naming a mode; it goes out on one line", () => {
  assert.equal(liveSceneData('{\n  "mode": "studioVu",\n  "accent": "#fff"\n}'), '{"mode":"studioVu","accent":"#fff"}');
  for (const bad of [undefined, 12, "{", "[]", '{"accent":"#fff"}', '{"mode":"<script>"}', '{"mode":""}', `{"mode":"spectrum","pad":"${"x".repeat(70000)}"}`])
    assert.equal(liveSceneData(bad), undefined);
});

const NO_SPOUT = { visualizer: false, lyrics: false, nowplaying: false };

test("every switch is off by default, saved with the port, and refuses anything else", t => {
  assert.deepEqual(defaultLiveOutputSettings, { enabled: false, port: LIVE_OUTPUT_DEFAULT_PORT, spout: NO_SPOUT });
  assert.equal(LIVE_OUTPUT_DEFAULT_PORT, 41800);
  assert.deepEqual(normalizeLiveOutputSettings({ enabled: "true", port: 80, spout: { visualizer: 1, other: true } }), defaultLiveOutputSettings);
  // A file from before Spout: its switches start off.
  assert.deepEqual(normalizeLiveOutputSettings({ enabled: true, port: 41801 }), { enabled: true, port: 41801, spout: NO_SPOUT });
  const file = path.join(tempDirectory(t, "astrelis-live-settings-"), "live-output.json");
  const settings = new LiveOutputSettingsFile(file);
  assert.deepEqual(settings.get(), defaultLiveOutputSettings);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(settings.update({ enabled: true, port: 41801 }), { enabled: true, port: 41801, spout: NO_SPOUT });
  // One Spout switch at a time: the others and the OBS choice stay.
  settings.update({ spout: { visualizer: true, lyrics: true } });
  const saved = { enabled: true, port: 41801, spout: { visualizer: true, lyrics: false, nowplaying: false } };
  assert.deepEqual(settings.update({ spout: { lyrics: false } }), saved);
  settings.get().spout.nowplaying = true;
  assert.deepEqual(settings.get(), saved);
  const original = fs.readFileSync(file, "utf8");
  for (const patch of [null, [], { enabled: 1 }, { port: 1023 }, { port: 65536 }, { port: 41800.5 }, { other: true }, JSON.parse('{"__proto__":{}}'),
    { spout: true }, { spout: null }, { spout: [] }, { spout: { visualizer: 1 } }, { spout: { other: true } }]) {
    assert.throws(() => validateLiveOutputPatch(patch), /INVALID/);
    assert.throws(() => settings.update(patch), /INVALID/);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  }
  assert.deepEqual(new LiveOutputSettingsFile(file).get(), saved);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  fs.writeFileSync(file, "{broken");
  const broken = new LiveOutputSettingsFile(file);
  assert.ok(broken.readError);
  assert.deepEqual(broken.get(), defaultLiveOutputSettings);
});

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

/** The state with nothing on, and what a test expects instead. */
const stateWith = (parts = {}) => ({
  enabled: false, port: 41800, listening: false, clients: 0, pages: NO_PAGES, spout: NO_SPOUT,
  feed: { on: false, pages: NO_PAGES, visualizerShown: false }, senders: { visualizer: { status: "off" }, lyrics: { status: "off" }, nowplaying: { status: "off" } }, ...parts
});
const noSpout = { load: () => { throw new Error("not built"); }, openPage: () => { throw new Error("no window"); } };

function loadIpc(t, spout = noSpout) {
  const handlers = new Map(), listeners = new Map(), sent = [], logs = [];
  const mainFrame = {};
  const window = { isDestroyed: () => false, webContents: { mainFrame, isDestroyed: () => false, send: (channel, payload) => sent.push([channel, payload]) } };
  const electron = { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on: (channel, listener) => listeners.set(channel, listener) } };
  const file = path.join(root, "dist-electron/liveOutput/liveOutputIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  let handle;
  try {
    handle = require(file).registerLiveOutput({
      getMainWindow: () => window,
      settingsFile: path.join(tempDirectory(t, "astrelis-live-ipc-"), "live-output.json"),
      distDir: distFixture(t),
      spout,
      log: message => logs.push(message)
    });
  } finally { Module._load = originalLoad; }
  t.after(() => handle.dispose());
  const trusted = { sender: window.webContents, senderFrame: mainFrame };
  return { handle, handlers, listeners, sent, logs, trusted, window };
}

test("only the player window's page may switch output and feed it; frames go out only to connected pages", async t => {
  const { handle, handlers, listeners, sent, trusted, window } = loadIpc(t);
  handle.start();
  const foreign = { sender: {}, senderFrame: {} }, childFrame = { sender: window.webContents, senderFrame: {} };
  assert.equal(await handlers.get("live-output:state")(foreign), null);
  assert.equal(await handlers.get("live-output:state")(childFrame), null);
  assert.deepEqual(await handlers.get("live-output:state")(trusted), stateWith());
  assert.equal((await handlers.get("live-output:configure")(foreign, { enabled: true })).ok, false);
  assert.deepEqual((await handlers.get("live-output:configure")(trusted, { enabled: "yes" })).error, "INVALID");

  const port = await freePort();
  const on = await handlers.get("live-output:configure")(trusted, { enabled: true, port });
  assert.equal(on.ok, true);
  assert.deepEqual(on.state, stateWith({ enabled: true, port, listening: true, feed: { on: true, pages: NO_PAGES, visualizerShown: false } }));
  assert.deepEqual(sent.at(-1), ["live-output:state", on.state]);

  listeners.get("live-output:scene")(foreign, JSON.stringify({ mode: "pulse" }));
  listeners.get("live-output:scene")(trusted, JSON.stringify({ mode: "spectrum" }));
  listeners.get("live-output:frame")(trusted, frame(1));
  const page = await openStream(port);
  await until(() => page.events.length >= 1, "the scene");
  await until(() => sent.at(-1)[1].clients === 1, "the window to hear of the page");
  // The scene from the trusted page only; the frame sent before any page connected was not kept.
  assert.deepEqual(page.events.map(event => [event.name, JSON.parse(event.data).mode]), [["scene", "spectrum"]]);
  listeners.get("live-output:frame")(foreign, frame(2));
  listeners.get("live-output:frame")(trusted, { ...frame(3), frequency: new Uint8Array(12) });
  listeners.get("live-output:frame")(trusted, frame(4));
  await until(() => page.events.some(event => event.name === "audio"), "a frame");
  assert.deepEqual(page.events.filter(event => event.name === "audio").map(event => JSON.parse(event.data).id), [4]);

  // Another port: the old server closes, and the new one starts with the player's last scene.
  const moved = await freePort();
  assert.equal((await handlers.get("live-output:configure")(trusted, { port: moved })).state.listening, true);
  await until(() => page.ended, "the page on the old port to be cut off");
  await assert.rejects(request(port, "/live/visualizer"), /ECONNREFUSED/);
  const later = await openStream(moved);
  await until(() => later.events.length >= 1, "the scene on the new port");
  assert.equal(JSON.parse(later.events[0].data).mode, "spectrum");

  const off = await handlers.get("live-output:configure")(trusted, { enabled: false });
  assert.deepEqual(off.state, stateWith({ port: moved }));
  await until(() => later.ended, "the page to be cut off");
  await assert.rejects(request(moved, "/live/visualizer"), /ECONNREFUSED/);
});

test("a taken port is reported to the window and the saved choice stays on for the next start", async t => {
  const { handle, handlers, sent, trusted } = loadIpc(t);
  handle.start();
  const rival = net.createServer();
  await new Promise(resolve => rival.listen(0, "127.0.0.1", resolve));
  t.after(() => rival.close());
  const result = await handlers.get("live-output:configure")(trusted, { enabled: true, port: rival.address().port });
  assert.equal(result.ok, false);
  assert.equal(result.error, "PORT_IN_USE");
  assert.deepEqual(result.state, stateWith({ enabled: true, port: rival.address().port, error: "PORT_IN_USE" }));
  assert.equal(sent.at(-1)[1].error, "PORT_IN_USE");
  const off = await handlers.get("live-output:configure")(trusted, { enabled: false });
  assert.equal(off.ok, true);
  assert.equal(off.state.error, undefined);
});

test("main opens the server with the app and closes it on quit; the module never binds beyond 127.0.0.1", () => {
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  assert.match(main, /liveOutput = registerLiveOutput\(\{[\s\S]*?settingsFile: path\.join\(app\.getPath\("userData"\), "live-output\.json"\),[\s\S]*?distDir: path\.join\(__dirname, "\.\.\/dist"\),[\s\S]*?devUrl: app\.isPackaged \? undefined : process\.env\.VITE_DEV_SERVER_URL,/);
  assert.match(main, /liveOutput\.start\(\);/);
  const quit = main.slice(main.indexOf('app.on("will-quit",'));
  assert.match(quit, /void liveOutput\?\.dispose\(\);/);
  const server = fs.readFileSync(path.join(root, "electron/liveOutput/LiveOutputServer.ts"), "utf8");
  assert.equal((server.match(/\.listen\(/g) || []).length, 1);
  assert.match(server, /server\.listen\(port, "127\.0\.0\.1",/);
  assert.doesNotMatch(server, /from "electron"/);
  assert.match(fs.readFileSync(path.join(root, "electron/tsconfig.json"), "utf8"), /"liveOutput\/\*\*\/\*\.ts"/);
});

// ---- LO-2: lyrics and song card pages ----

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);

test("each page is live.html at its own path, and hears only the events it shows, replayed in order", async t => {
  const { server, port } = await started(t, { heartbeatMs: 1000 });
  for (const pathname of ["/live/visualizer", "/live/lyrics", "/live/nowplaying"]) {
    const page = await request(port, pathname);
    assert.equal(page.status, 200, pathname);
    assert.match(page.body.toString(), /\.\/assets\/live-a1\.js/);
  }
  for (const pathname of ["/live/lyrics/", "/live/other", "/live/cover/", "/live/cover/x"])
    assert.equal((await request(port, pathname)).status, 404, pathname);
  server.publish("clock", protocol.liveClockData({ key: "a", position: 1, at: 1000, playing: true }));
  server.publish("lyrics", protocol.liveLyricsData({ key: "a", lines: [{ time: 1, text: "one" }] }));
  server.publish("track", protocol.liveTrackEvent(protocol.liveTrackInfo({ key: "a", title: "Song" })));
  server.publishScene(liveSceneData(JSON.stringify({ mode: "spectrum" })));
  server.publish("style", protocol.liveStyleData({ accent: "#AABBCC" }));
  server.publishAudio(liveAudioData(frame(5)));
  const lyrics = await openStream(port, {}, "lyrics");
  const card = await openStream(port, {}, "nowplaying");
  const visualizer = await openStream(port, {}, "visualizer");
  const unknown = await openStream(port, {}, "other");
  await until(() => lyrics.events.length >= 4 && card.events.length >= 3 && visualizer.events.length >= 2 && unknown.events.length >= 2, "the replays");
  assert.deepEqual(lyrics.events.map(event => event.name), ["style", "track", "lyrics", "clock"]);
  assert.deepEqual(card.events.map(event => event.name), ["style", "track", "clock"]);
  assert.deepEqual(visualizer.events.map(event => event.name), ["scene", "audio"]);
  // An unknown page is a visualizer page (the LO-1 links have no ?page=).
  assert.deepEqual(unknown.events.map(event => event.name), ["scene", "audio"]);
  assert.equal(JSON.parse(lyrics.events[0].data).accent, "#aabbcc");
  assert.deepEqual(server.pageCounts, { visualizer: 2, lyrics: 1, nowplaying: 1 });
  assert.equal(server.wants("audio"), true);
  assert.equal(server.wants("lyrics"), true);
  // Live events go only where they are shown.
  server.publish("clock", protocol.liveClockData({ key: "a", position: 2, at: 2000, playing: false }));
  server.publishAudio(liveAudioData(frame(6)));
  await until(() => card.events.length >= 4 && visualizer.events.length >= 3, "the live events");
  assert.equal(lyrics.events.at(-1).name, "clock");
  assert.equal(card.events.at(-1).name, "clock");
  assert.equal(visualizer.events.at(-1).name, "audio");
  assert.equal(lyrics.events.some(event => event.name === "audio" || event.name === "scene"), false);
  visualizer.close();
  unknown.close();
  await until(() => server.pageCounts.visualizer === 0, "the visualizer pages leaving");
  assert.equal(server.wants("audio"), false);
  lyrics.close();
  card.close();
});

test("source build: each page's redirect names the page and the stream", async t => {
  const { port } = await started(t, { devUrl: "http://localhost:41739" });
  const page = await request(port, "/live/lyrics?page=visualizer&stream=http://elsewhere/");
  assert.equal(page.status, 302);
  const target = new URL(page.headers.location);
  assert.equal(target.pathname, "/live.html");
  assert.equal(target.searchParams.get("page"), "lyrics");
  assert.equal(target.searchParams.get("stream"), `http://127.0.0.1:${port}/live/stream`);
});

test("a cover is served at a random path until the next one; old paths are gone", async t => {
  const { server, port } = await started(t);
  const first = server.setCover(png(), "image/png");
  assert.match(first, /^\/live\/cover\/[A-Za-z0-9_-]{22}$/);
  const image = await request(port, first);
  assert.equal(image.status, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.equal(image.headers["x-content-type-options"], "nosniff");
  assert.equal(image.headers["cross-origin-resource-policy"], "same-origin");
  assert.deepEqual(image.body, png());
  const second = server.setCover(png(), "image/png");
  assert.notEqual(second, first);
  assert.equal((await request(port, first)).status, 404);
  assert.equal((await request(port, second)).status, 200);
  server.clearCover();
  assert.equal((await request(port, second)).status, 404);
  // The source build's page (another origin) may show it.
  const dev = await started(t, { devUrl: "http://localhost:41739" });
  assert.equal((await request(dev.port, dev.server.setCover(png(), "image/png"))).headers["cross-origin-resource-policy"], "cross-origin");
});

test("song, lyrics, clock and colours from the player are checked; covers only by their bytes and from the music services' hosts", () => {
  assert.equal(protocol.liveStyleData({ accent: "#A1B2C3" }), '{"accent":"#a1b2c3"}');
  for (const bad of [null, {}, { accent: "red" }, { accent: "#abc" }, { accent: "#a1b2c3;x" }]) assert.equal(protocol.liveStyleData(bad), undefined);

  const info = protocol.liveTrackInfo({ key: "k", title: "T".repeat(900), artist: 3, album: "A", coverUrl: "https://p1.music.126.net/x.jpg?param=300y300" });
  assert.equal(info.title.length, 500);
  assert.equal(info.artist, undefined);
  assert.equal(info.coverUrl, "https://p1.music.126.net/x.jpg?param=300y300");
  assert.deepEqual(JSON.parse(protocol.liveTrackEvent(info)), { key: "k", title: info.title, artist: "", album: "A", cover: "https://p1.music.126.net/x.jpg?param=300y300" });
  for (const url of ["http://p1.music.126.net/x.jpg", "https://music.126.net.evil.com/x.jpg", "https://evil.com/x.jpg", "file:///C:/a.jpg",
    "auralis-media://local/C%3A%2Fa.jpg", "blob:http://x/1", "https://user@i.ytimg.com/x.jpg", "https://i.ytimg.com:444/x.jpg"])
    assert.equal(protocol.liveTrackInfo({ key: "k", coverUrl: url }).coverUrl, undefined, url);
  for (const url of ["https://i.ytimg.com/vi/x/hq.jpg", "https://lh3.googleusercontent.com/a=w544-h544", "https://y.gtimg.cn/music/photo_new/T002R300x300M000a.jpg", "https://c1.kgimg.com/stdmusic/480/a.jpg"])
    assert.equal(protocol.liveTrackInfo({ key: "k", coverUrl: url }).coverUrl, url, url);
  assert.equal(protocol.liveTrackInfo({ key: "k", coverPending: true }).coverPending, false, "an image without a name would never come");
  const pending = protocol.liveTrackInfo({ key: "k", coverPending: true, coverId: "pic-1" });
  assert.equal(protocol.liveTrackEvent(pending).includes("pic-1"), false, "the picture's name stays in main");
  assert.equal(JSON.parse(protocol.liveTrackEvent(pending)).pending, true);
  assert.equal(JSON.parse(protocol.liveTrackEvent(pending, "/live/cover/x")).cover, "/live/cover/x");
  assert.equal(JSON.parse(protocol.liveTrackEvent(pending, "/live/cover/x")).pending, undefined);
  assert.equal(protocol.liveTrackInfo({ key: "k", coverUrl: "https://i.ytimg.com/a.jpg", coverPending: true, coverId: "pic-1" }).coverPending, false);
  for (const id of ["", "a b", "x".repeat(65), "C:\\a.jpg", 3]) assert.equal(protocol.liveTrackInfo({ key: "k", coverPending: true, coverId: id }).coverId, undefined);
  for (const bad of [null, [], { title: "x" }, { key: 1 }, { key: "x".repeat(2049) }]) assert.equal(protocol.liveTrackInfo(bad), undefined);

  assert.deepEqual(JSON.parse(protocol.liveLyricsData({ key: "k", lines: [{ time: 1.5, text: "a", translation: "甲" }, { time: 2, text: "" }] })),
    { key: "k", lines: [[1.5, "a", "甲"], [2, ""]] });
  for (const bad of [{ key: "k" }, { key: "k", lines: [{ time: -1, text: "a" }] }, { key: "k", lines: [{ time: Number.NaN, text: "a" }] },
    { key: "k", lines: [{ time: 1 }] }, { key: "k", lines: Array.from({ length: 2001 }, () => ({ time: 1, text: "a" })) }])
    assert.equal(protocol.liveLyricsData(bad), undefined);

  assert.deepEqual(JSON.parse(protocol.liveClockData({ key: "k", position: 3.25, at: 1700000000000, playing: true, extra: 1 })),
    { key: "k", position: 3.25, at: 1700000000000, playing: true });
  assert.equal(JSON.parse(protocol.liveClockData({ key: "k", position: 0, at: 1, playing: false, waiting: true })).waiting, true);
  assert.equal(JSON.parse(protocol.liveClockData({ key: "k", position: 0, at: 1, playing: true, waiting: true })).waiting, undefined);
  for (const bad of [{ key: "k", position: -1, at: 1, playing: true }, { key: "k", position: 1, at: Number.POSITIVE_INFINITY, playing: true }, { key: "k", position: 1, at: 1, playing: 1 }])
    assert.equal(protocol.liveClockData(bad), undefined);

  assert.equal(protocol.liveCoverType(png()), "image/png");
  assert.equal(protocol.liveCoverType(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)])), "image/jpeg");
  assert.equal(protocol.liveCoverType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1")), "image/webp");
  assert.equal(protocol.liveCoverType(Buffer.from("<svg onload=alert(1)>", "latin1")), undefined);
  assert.equal(protocol.liveCoverType(Buffer.from([0x89, 0x50])), undefined);
  const pooled = Buffer.concat([Buffer.alloc(64), png(), Buffer.alloc(64)]).subarray(64, 64 + png().length);
  const cover = protocol.liveCoverOf({ id: "pic-1", bytes: new Uint8Array(pooled.buffer, pooled.byteOffset, pooled.length) });
  assert.equal(cover.type, "image/png");
  assert.equal(cover.body.length, png().length);
  assert.equal(protocol.liveCoverOf({ id: "pic-1", bytes: Buffer.alloc(8 * 1024 * 1024 + 1) }), undefined);
  assert.equal(protocol.liveCoverOf({ id: "pic-1", bytes: [1, 2, 3] }), undefined);
  assert.equal(protocol.liveCoverOf({ bytes: png() }), undefined);
  // The page and main keep the same host list.
  const constants = fs.readFileSync(path.join(root, "src/live/liveConstants.ts"), "utf8");
  const hosts = JSON.parse(`[${/LIVE_COVER_HOSTS: readonly string\[\] = \[([\s\S]*?)\];/.exec(constants)[1]}]`);
  assert.deepEqual(hosts, protocol.LIVE_COVER_HOSTS);
});

test("the player's song, cover, lyrics and clock reach the pages; frames only while a visualizer page is connected", async t => {
  const { handle, handlers, listeners, sent, trusted } = loadIpc(t);
  handle.start();
  const foreign = { sender: {}, senderFrame: {} };
  const port = await freePort();
  await handlers.get("live-output:configure")(trusted, { enabled: true, port });
  listeners.get("live-output:style")(trusted, { accent: "#112233" });
  listeners.get("live-output:track")(trusted, { key: "song-1", title: "One", artist: "A", coverPending: true, coverId: "pic-1" });
  listeners.get("live-output:lyrics")(trusted, { key: "song-1", lines: [{ time: 1, text: "la" }] });
  listeners.get("live-output:clock")(trusted, { key: "song-1", position: 4, at: 1234, playing: true });
  listeners.get("live-output:track")(foreign, { key: "evil", title: "x" });
  const card = await openStream(port, {}, "nowplaying");
  await until(() => card.events.length >= 3, "the card's replay");
  assert.deepEqual(card.events.map(event => event.name), ["style", "track", "clock"]);
  assert.deepEqual(JSON.parse(card.events[1].data), { key: "song-1", title: "One", artist: "A", album: "", cover: null, pending: true });
  await until(() => sent.at(-1)[1].pages.nowplaying === 1, "the window to hear of the card");
  assert.equal(sent.at(-1)[1].pages.visualizer, 0);
  // Only a visualizer page takes frames.
  listeners.get("live-output:frame")(trusted, frame(9));

  // A late cover of another picture, or not an image, is dropped; the right one is served.
  listeners.get("live-output:cover")(trusted, { id: "pic-0", bytes: new Uint8Array(png()) });
  listeners.get("live-output:cover")(trusted, { id: "pic-1", bytes: new Uint8Array(Buffer.from("not an image at all")) });
  listeners.get("live-output:cover")(foreign, { id: "pic-1", bytes: new Uint8Array(png()) });
  listeners.get("live-output:cover")(trusted, { id: "pic-1", bytes: new Uint8Array(png()) });
  await until(() => card.events.filter(event => event.name === "track").length >= 2, "the track with its cover");
  const withCover = JSON.parse(card.events.filter(event => event.name === "track").at(-1).data);
  assert.match(withCover.cover, /^\/live\/cover\//);
  assert.equal(withCover.pending, undefined);
  assert.deepEqual((await request(port, withCover.cover)).body, png());
  assert.equal(card.events.filter(event => event.name === "track").length, 2, "one track event per accepted cover");

  // The album's next song has the same picture: it keeps its path, so the page does not load (and blink) it again.
  listeners.get("live-output:track")(trusted, { key: "song-1b", title: "One, part two", artist: "A", coverPending: true, coverId: "pic-1" });
  listeners.get("live-output:cover")(trusted, { id: "pic-1", bytes: new Uint8Array(png()) });
  await until(() => card.events.filter(event => event.name === "track").length >= 3, "the album's next song");
  const nextOnAlbum = JSON.parse(card.events.filter(event => event.name === "track").at(-1).data);
  assert.deepEqual([nextOnAlbum.key, nextOnAlbum.cover, nextOnAlbum.pending], ["song-1b", withCover.cover, undefined]);
  // Another picture drops it.
  listeners.get("live-output:track")(trusted, { key: "song-2", title: "Two", coverUrl: "https://i.ytimg.com/vi/b/hq.jpg", coverId: "pic-2" });
  await until(() => card.events.filter(event => event.name === "track").length >= 4, "the next song");
  assert.equal(JSON.parse(card.events.filter(event => event.name === "track").at(-1).data).cover, "https://i.ytimg.com/vi/b/hq.jpg");
  assert.equal((await request(port, withCover.cover)).status, 404);
  assert.equal(card.events.some(event => event.name === "audio" || event.name === "lyrics"), false);

  // Another port: the new server replays the song, lyrics and clock too.
  listeners.get("live-output:track")(trusted, { key: "song-3", title: "Three", coverPending: true, coverId: "pic-3" });
  listeners.get("live-output:cover")(trusted, { id: "pic-3", bytes: new Uint8Array(png()) });
  const moved = await freePort();
  await handlers.get("live-output:configure")(trusted, { port: moved });
  await until(() => card.ended, "the old card to be cut off");
  const lyrics = await openStream(moved, {}, "lyrics");
  await until(() => lyrics.events.length >= 4, "the lyrics replay on the new port");
  assert.deepEqual(lyrics.events.map(event => event.name), ["style", "track", "lyrics", "clock"]);
  const replayed = JSON.parse(lyrics.events[1].data);
  assert.equal(replayed.key, "song-3");
  assert.equal((await request(moved, replayed.cover)).status, 200);
  assert.deepEqual(JSON.parse(lyrics.events[2].data).lines, [[1, "la"]]);
  assert.equal(JSON.parse(lyrics.events[3].data).position, 4);
  lyrics.close();
});