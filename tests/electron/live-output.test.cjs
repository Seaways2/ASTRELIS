// Live output LO-1 (LIVE-OUTPUT-PLAN.md): the 127.0.0.1 page server and its
// stream, the checks on what the player sends, the saved switch and the IPC.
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
const { liveAudioData, liveSceneData, LIVE_OUTPUT_DEFAULT_PORT } = require(path.join(root, "dist-electron/liveOutput/liveOutputProtocol.js"));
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
function openStream(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.get({ host: "127.0.0.1", port, path: "/live/stream", headers, agent: false }, response => {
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

test("the switch is off by default, saved with its port, and refuses anything else", t => {
  assert.deepEqual(defaultLiveOutputSettings, { enabled: false, port: LIVE_OUTPUT_DEFAULT_PORT });
  assert.equal(LIVE_OUTPUT_DEFAULT_PORT, 41800);
  assert.deepEqual(normalizeLiveOutputSettings({ enabled: "true", port: 80 }), defaultLiveOutputSettings);
  const file = path.join(tempDirectory(t, "astrelis-live-settings-"), "live-output.json");
  const settings = new LiveOutputSettingsFile(file);
  assert.deepEqual(settings.get(), defaultLiveOutputSettings);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(settings.update({ enabled: true, port: 41801 }), { enabled: true, port: 41801 });
  const original = fs.readFileSync(file, "utf8");
  for (const patch of [null, [], { enabled: 1 }, { port: 1023 }, { port: 65536 }, { port: 41800.5 }, { other: true }, JSON.parse('{"__proto__":{}}')]) {
    assert.throws(() => validateLiveOutputPatch(patch), /INVALID/);
    assert.throws(() => settings.update(patch), /INVALID/);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  }
  assert.deepEqual(new LiveOutputSettingsFile(file).get(), { enabled: true, port: 41801 });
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

function loadIpc(t) {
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
  assert.deepEqual(await handlers.get("live-output:state")(trusted), { enabled: false, port: 41800, listening: false, clients: 0 });
  assert.equal((await handlers.get("live-output:configure")(foreign, { enabled: true })).ok, false);
  assert.deepEqual((await handlers.get("live-output:configure")(trusted, { enabled: "yes" })).error, "INVALID");

  const port = await freePort();
  const on = await handlers.get("live-output:configure")(trusted, { enabled: true, port });
  assert.equal(on.ok, true);
  assert.deepEqual(on.state, { enabled: true, port, listening: true, clients: 0 });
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
  assert.deepEqual(off.state, { enabled: false, port: moved, listening: false, clients: 0 });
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
  assert.deepEqual(result.state, { enabled: true, port: rival.address().port, listening: false, clients: 0, error: "PORT_IN_USE" });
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
