// Live output LO-5 (docs/notes/LIVE-OUTPUT-PLAN.md, section 6): the Spout2 senders. Fake
// windows and a fake native module here; the real ones need a graphics card.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const Module = require("node:module");

const root = path.resolve(__dirname, "../..");
const { SpoutOutputs, SPOUT_SIZES, SPOUT_NAMES } = require(path.join(root, "dist-electron/liveOutput/SpoutOutputs.js"));

const settle = () => new Promise(resolve => setImmediate(resolve));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await wait(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Windows and a module that record; sends settle by hand when `held` is on. */
function fakes(overrides = {}) {
  const pages = [], sends = [], repeats = [], closed = [], logs = [], released = [];
  let reports = 0;
  const box = { held: false, fail: undefined };
  const module = {
    send(name, handle, width, height) {
      const entry = { name, frame: handle.toString(), width, height };
      sends.push(entry);
      if (box.fail) return Promise.reject(new Error(box.fail));
      const answer = { name, ...(sends.length === 1 ? { adapter: "Test GPU" } : {}) };
      if (!box.held) return Promise.resolve(answer);
      return new Promise((resolve, reject) => Object.assign(entry, { done: () => resolve(answer), failed: () => reject(new Error("held")) }));
    },
    repeat(name) { repeats.push(name); return Promise.resolve(); },
    close(name) { closed.push(name); }
  };
  const outputs = new SpoutOutputs({
    load: () => module,
    openPage(options) {
      const page = { ...options, repaints: 0, open: true };
      pages.push(page);
      return { repaint: () => { page.repaints++; }, close: () => { page.open = false; } };
    },
    onState: () => { reports++; },
    log: message => logs.push(message),
    reopenMs: 20, retryMs: 10, repeatMs: 20,
    ...overrides
  });
  const frame = name => ({ handle: Buffer.from(name), release: () => released.push(name) });
  return { outputs, module, pages, sends, repeats, closed, logs, released, box, frame, get reports() { return reports; } };
}

const BASE = "http://127.0.0.1:5000";

test("one window per wanted output, at its page and size; the rest stay off", async t => {
  const f = fakes();
  t.after(() => f.outputs.show([], undefined));
  assert.deepEqual(f.outputs.states, { visualizer: { status: "off" }, lyrics: { status: "off" }, nowplaying: { status: "off" } });
  await f.outputs.show(["lyrics", "visualizer"], BASE);
  assert.deepEqual(f.pages.map(page => [page.url, page.width, page.height]),
    [[`${BASE}/live/visualizer`, 1920, 1080], [`${BASE}/live/lyrics`, 1280, 360]]);
  assert.equal(f.outputs.states.lyrics.status, "starting");
  f.pages[1].onFrame(f.frame("a"));
  await settle();
  assert.deepEqual(f.sends, [{ name: "ASTRELIS - Lyrics", frame: "a", width: 1280, height: 360 }]);
  assert.deepEqual(f.outputs.states.lyrics, { status: "sending", name: "ASTRELIS - Lyrics" });
  assert.equal(f.outputs.states.nowplaying.status, "off");
  // Switching one off closes only that one.
  await f.outputs.show(["visualizer"], BASE);
  assert.deepEqual(f.pages.map(page => page.open), [true, false]);
  assert.deepEqual(f.closed, ["ASTRELIS - Lyrics"]);
  assert.equal(f.pages.length, 2);
});

test("while a frame is on its way only the newest waits, and every frame is given back", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  f.box.held = true;
  await f.outputs.show(["visualizer"], BASE);
  const page = f.pages[0];
  page.onFrame(f.frame("1"));
  page.onFrame(f.frame("2"));
  page.onFrame(f.frame("3"));
  await settle();
  assert.deepEqual(f.sends.map(entry => entry.frame), ["1"]);
  assert.deepEqual(f.released, ["2"]);
  f.sends[0].done();
  await settle();
  assert.deepEqual(f.sends.map(entry => entry.frame), ["1", "3"]);
  assert.deepEqual(f.released, ["2", "1"]);
  f.sends[1].done();
  await settle();
  assert.deepEqual(f.released, ["2", "1", "3"]);
});

test("a still page has its last frame announced again, so a receiver opened later gets it", async t => {
  const f = fakes();
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["nowplaying"], BASE);
  f.pages[0].onFrame(f.frame("card"));
  await until(() => f.repeats.length >= 3, "three announcements");
  assert.equal(f.sends.length, 1);
  assert.ok(f.repeats.every(name => name === "ASTRELIS - Now Playing"));
  await f.outputs.show([], undefined);
  const count = f.repeats.length;
  await wait(60);
  assert.equal(f.repeats.length, count);
});

test("a graphics card opened anew redraws the other outputs, whose pictures are gone", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["visualizer", "lyrics"], BASE);
  f.pages[0].onFrame(f.frame("a"));
  await settle();
  assert.deepEqual(f.pages.map(page => page.repaints), [0, 1]);
  f.pages[0].onFrame(f.frame("b"));
  await settle();
  assert.deepEqual(f.pages.map(page => page.repaints), [0, 1]);
});

test("a failed frame is drawn again; only a run of failures shows, and one good frame ends it", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["visualizer"], BASE);
  const page = f.pages[0];
  f.box.fail = "device removed";
  page.onFrame(f.frame("0"));
  await until(() => page.repaints === 1, "the page to be drawn again");
  assert.equal(f.outputs.states.visualizer.status, "starting");
  for (let i = 1; i < 8; i++) { page.onFrame(f.frame(String(i))); await settle(); }
  assert.deepEqual(f.outputs.states.visualizer, { status: "failed", error: "FAILED" });
  assert.equal(f.logs.filter(line => /device removed/.test(line)).length, 1);
  assert.equal(f.released.length, 8);
  f.box.fail = undefined;
  page.onFrame(f.frame("good"));
  await settle();
  assert.equal(f.outputs.states.visualizer.status, "sending");
});

test("a sender kept out of Spout's list says so, and goes on once it gets in", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["visualizer"], BASE);
  const page = f.pages[0];
  const fail = async times => { for (let i = 0; i < times; i++) { page.onFrame(f.frame("x")); await settle(); } };
  f.box.fail = "open frame 0x80070057";
  await fail(8);
  assert.equal(f.outputs.states.visualizer.error, "FAILED");
  // The reason shown is the one of the last frame.
  f.box.fail = "sender list 0x80070005";
  await fail(1);
  assert.deepEqual(f.outputs.states.visualizer, { status: "failed", error: "LIST" });
  await until(() => page.repaints >= 1, "the page to be drawn again");
  f.box.fail = undefined;
  await fail(1);
  assert.equal(f.outputs.states.visualizer.status, "sending");
});

test("frames without a texture mean no graphics card: the page stops drawing for nobody and is tried again later", async t => {
  const f = fakes({ repeatMs: 10_000, noGpuMs: 30 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["visualizer"], BASE);
  f.pages[0].onFrame(undefined);
  assert.deepEqual(f.outputs.states.visualizer, { status: "failed", error: "NO_GPU" });
  assert.equal(f.pages[0].open, false);
  assert.equal(f.pages.length, 1);
  await until(() => f.pages.length === 2, "the page to open again");
  // Still failed until a frame is really sent.
  assert.deepEqual(f.outputs.states.visualizer, { status: "failed", error: "NO_GPU" });
  f.pages[1].onFrame(f.frame("a"));
  await settle();
  assert.equal(f.outputs.states.visualizer.status, "sending");
  // The last frame of a page that is gone does not count as sending.
  f.box.held = true;
  f.pages[1].onFrame(f.frame("b"));
  f.pages[1].onFrame(f.frame("c"));
  await settle();
  f.pages[1].onFrame(undefined);
  f.sends.at(-1).done();
  await settle();
  assert.deepEqual(f.outputs.states.visualizer, { status: "failed", error: "NO_GPU" });
  assert.deepEqual(f.released.toSorted(), ["a", "b", "c"]);
  assert.equal(f.sends.at(-1).frame, "b");
});

test("a lost page opens again; a sender switched off meanwhile does not", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["lyrics"], BASE);
  f.pages[0].onLost("page ended: crashed");
  assert.deepEqual(f.outputs.states.lyrics, { status: "failed", error: "FAILED" });
  await until(() => f.pages.length === 2, "the page to open again");
  f.pages[1].onFrame(f.frame("a"));
  await settle();
  assert.equal(f.outputs.states.lyrics.status, "sending");
  f.pages[1].onLost("page ended: oom");
  await f.outputs.show([], undefined);
  await wait(50);
  assert.equal(f.pages.length, 2);
});

test("switching off waits for the frame on its way before the sender closes", async () => {
  const f = fakes();
  f.box.held = true;
  await f.outputs.show(["visualizer"], BASE);
  f.pages[0].onFrame(f.frame("1"));
  f.pages[0].onFrame(f.frame("2"));
  await settle();
  const closing = f.outputs.show([], undefined);
  await settle();
  assert.equal(f.pages[0].open, false);
  assert.deepEqual(f.released, ["2"]);
  assert.deepEqual(f.closed, []);
  // A frame that still arrives is given back unsent.
  f.pages[0].onFrame(f.frame("late"));
  assert.deepEqual(f.released, ["2", "late"]);
  f.sends[0].done();
  await closing;
  assert.deepEqual(f.closed, ["ASTRELIS - Visualizer"]);
  assert.equal(f.sends.length, 1);
  assert.equal(f.outputs.states.visualizer.status, "off");
});

test("another page address reopens the windows; no address or no module fails without one", async t => {
  const f = fakes({ repeatMs: 10_000 });
  t.after(() => f.outputs.show([], undefined));
  await f.outputs.show(["lyrics"], BASE);
  await f.outputs.show(["lyrics"], "http://127.0.0.1:5001");
  assert.deepEqual(f.pages.map(page => [page.url, page.open]), [[`${BASE}/live/lyrics`, false], ["http://127.0.0.1:5001/live/lyrics", true]]);
  await f.outputs.show(["lyrics"], undefined);
  assert.deepEqual(f.outputs.states.lyrics, { status: "failed", error: "FAILED" });

  let present = false;
  const late = fakes();
  const missing = new SpoutOutputs({
    load: () => { if (!present) throw new Error("not found"); return late.module; },
    openPage: () => ({ repaint() {}, close() {} }), onState() {}, log() {}
  });
  await missing.show(["visualizer"], BASE);
  assert.deepEqual(missing.states.visualizer, { status: "failed", error: "MODULE" });
  // Tried again with the next switch, not remembered as broken.
  present = true;
  await missing.show(["visualizer"], BASE);
  assert.equal(missing.states.visualizer.status, "starting");
  await missing.show([], undefined);
});

test("the native module never calls a sender listed that is not", () => {
  const source = fs.readFileSync(path.join(root, "native-window/spout_output.cpp"), "utf8").replace(/\r\n/g, "\n");
  // Before the texture is made: refused while an administrator's program holds the list.
  assert.match(source, /if \(found == senders_\.end\(\) && \(!names_\.GetSenderNames\(&listed\) \|\| !free\(name\)\)\) throw Failure\{"sender list", E_ACCESSDENIED\};\n    D3D11_TEXTURE2D_DESC desc\{\};/);
  assert.match(source, /if \(!names_\.FindSenderName\(sender->name\)\) \{\n        names_\.ReleaseSenderName\(sender->name\);\n        throw Failure\{"sender list", E_FAIL\};/);
});

// ---- spoutPage.ts: the window's size for the display scale ----

function loadSpoutPage() {
  const file = path.join(root, "dist-electron/liveOutput/spoutPage.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? {} : originalLoad.call(this, request, ...rest); };
  try { return require(file); } finally { Module._load = originalLoad; }
}

test("at any display scale the page is laid out at the output's own size, never short of it", () => {
  const { spoutLayout, spoutFrameFits } = loadSpoutPage();
  for (const { width, height } of Object.values(SPOUT_SIZES)) {
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3]) {
      const layout = spoutLayout(width, height, scale);
      const frame = { width: Math.round(layout.width * scale), height: Math.round(layout.height * scale) };
      assert.ok(frame.width >= width && frame.height >= height, `${width}x${height} at ${scale}`);
      assert.ok(spoutFrameFits(frame, width, height, scale), `${width}x${height} at ${scale}`);
      assert.ok(Math.abs(layout.zoom * scale - 1) < 1e-9);
    }
  }
  // Seen at 225 %: Windows made the window a little larger.
  assert.ok(spoutFrameFits({ width: 1926, height: 1082 }, 1920, 1080, 2.25));
  // Laid out for another scale, or not laid out yet.
  assert.ok(!spoutFrameFits({ width: 1920, height: 1080 }, 1280, 360, 1));
  assert.ok(!spoutFrameFits({ width: 1280, height: 720 }, 1920, 1080, 1.5));
  assert.ok(!spoutFrameFits({ width: 2880, height: 1620 }, 1920, 1080, 1.5));
});

test("the hidden windows are locked down: sandbox, no preload, no permissions, no other pages", () => {
  const source = fs.readFileSync(path.join(root, "electron/liveOutput/spoutPage.ts"), "utf8");
  for (const line of ["show: false", "focusable: false", "offscreen: { useSharedTexture: true, deviceScaleFactor: 1 }", "sandbox: true", "contextIsolation: true", "nodeIntegration: false", "webviewTag: false"])
    assert.ok(source.includes(line), line);
  assert.doesNotMatch(source, /^\s*preload:/m);
  assert.match(source, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/);
  assert.match(source, /setPermissionRequestHandler\(\(_contents, _permission, answer\) => answer\(false\)\)/);
  // In this mode invalidate() reports a bitmap without a texture.
  assert.doesNotMatch(source, /contents\.invalidate\(/);
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  assert.match(main, /spout: \{ load: loadSpoutModule, openPage: openSpoutPage \}/);
});

// ---- the switches (liveOutputIpc.ts) ----

function loadIpc(t, spout) {
  const handlers = new Map(), listeners = new Map(), sent = [];
  const mainFrame = {};
  const window = { isDestroyed: () => false, webContents: { mainFrame, isDestroyed: () => false, send: (channel, payload) => sent.push(payload) } };
  const electron = { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on: (channel, listener) => listeners.set(channel, listener) } };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-spout-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(directory, "live.html"), "<!doctype html>");
  const file = path.join(root, "dist-electron/liveOutput/liveOutputIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  let handle;
  try {
    handle = require(file).registerLiveOutput({
      getMainWindow: () => window, settingsFile: path.join(directory, "live-output.json"), distDir: directory, spout, log() {}
    });
  } finally { Module._load = originalLoad; }
  t.after(() => handle.dispose());
  const event = { sender: window.webContents, senderFrame: mainFrame };
  return {
    handle, sent,
    configure: patch => handlers.get("live-output:configure")(event, patch),
    state: () => handlers.get("live-output:state")(event),
    push: (name, value) => listeners.get(`live-output:${name}`)(event, value)
  };
}

function openStream(url, page) {
  return new Promise((resolve, reject) => {
    const outgoing = http.get(`${url}/live/stream?page=${page}`, { agent: false }, response => {
      const stream = { text: "", ended: false, close: () => outgoing.destroy() };
      response.setEncoding("utf8");
      response.on("data", chunk => { stream.text += chunk; });
      response.on("close", () => { stream.ended = true; });
      resolve(stream);
    });
    outgoing.on("error", error => error.code === "ECONNRESET" ? undefined : reject(error));
  });
}

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test("Spout runs without the OBS pages, on a port of its own, and neither switch cuts off the other", async t => {
  const f = fakes({ repeatMs: 10_000 });
  const opened = [];
  const ipc = loadIpc(t, { load: () => f.module, openPage: options => { opened.push(options); return { repaint() {}, close() {} }; } });
  ipc.push("scene", JSON.stringify({ mode: "spectrum" }));
  const on = await ipc.configure({ spout: { visualizer: true } });
  assert.equal(on.ok, true);
  assert.equal(on.state.enabled, false);
  assert.equal(on.state.listening, false);
  assert.equal(on.state.feed.on, true);
  assert.deepEqual(on.state.senders, { visualizer: { status: "starting" }, lyrics: { status: "off" }, nowplaying: { status: "off" } });
  const own = new URL(opened[0].url);
  assert.equal(own.hostname, "127.0.0.1");
  assert.equal(own.pathname, "/live/visualizer");

  // The hidden page counts for the player's feed, not as an OBS page.
  const hidden = await openStream(own.origin, "visualizer");
  await until(() => hidden.text.includes('"mode":"spectrum"'), "the scene sent before");
  await until(() => ipc.sent.at(-1)?.feed.pages.visualizer === 1, "the page to count");
  const state = await ipc.state();
  assert.equal(state.clients, 0);
  assert.deepEqual(state.pages, { visualizer: 0, lyrics: 0, nowplaying: 0 });

  // OBS on beside it: a page there hears the same, and Spout off leaves it alone.
  const port = await freePort();
  assert.equal((await ipc.configure({ enabled: true, port })).state.listening, true);
  assert.equal(opened.length, 1);
  assert.equal(hidden.ended, false);
  const obs = await openStream(`http://127.0.0.1:${port}`, "visualizer");
  t.after(() => obs.close());
  await until(() => ipc.sent.at(-1)?.feed.pages.visualizer === 2, "both pages to count");
  assert.equal(ipc.sent.at(-1).pages.visualizer, 1);
  ipc.push("scene", JSON.stringify({ mode: "pulse" }));
  await until(() => obs.text.includes('"mode":"pulse"') && hidden.text.includes('"mode":"pulse"'), "the scene on both");
  const off = await ipc.configure({ spout: { visualizer: false } });
  assert.equal(off.state.senders.visualizer.status, "off");
  assert.deepEqual(f.closed, ["ASTRELIS - Visualizer"]);
  await until(() => hidden.ended, "the hidden page's server to close");
  assert.equal(obs.ended, false);
  assert.equal(off.state.listening, true);
});

test("the player stops its own visualizer only for one that is really shown", async t => {
  const f = fakes({ repeatMs: 10_000 });
  let view;
  const ipc = loadIpc(t, { load: () => f.module, openPage: options => { view = options; return { repaint() {}, close() {} }; } });
  await ipc.configure({ spout: { visualizer: true } });
  const hidden = await openStream(new URL(view.url).origin, "visualizer");
  t.after(() => hidden.close());
  await until(() => ipc.sent.at(-1)?.feed.pages.visualizer === 1, "the page to count");
  // Connected, nothing sent yet.
  assert.equal(ipc.sent.at(-1).feed.visualizerShown, false);
  view.onFrame(f.frame("a"));
  await until(() => ipc.sent.at(-1).feed.visualizerShown, "the sender to show it");
  f.box.fail = "device removed";
  for (let i = 0; i < 8; i++) { view.onFrame(f.frame("x")); await settle(); }
  // Fed all the while, so it can recover.
  assert.deepEqual(ipc.sent.at(-1).senders.visualizer, { status: "failed", error: "FAILED" });
  assert.deepEqual(ipc.sent.at(-1).feed, { on: true, pages: { visualizer: 1, lyrics: 0, nowplaying: 0 }, visualizerShown: false });
  // A connected OBS page shows it whatever Spout does.
  const port = await freePort();
  await ipc.configure({ enabled: true, port });
  const obs = await openStream(`http://127.0.0.1:${port}`, "visualizer");
  t.after(() => obs.close());
  await until(() => ipc.sent.at(-1).feed.visualizerShown, "the OBS page to count");
  assert.equal(ipc.sent.at(-1).senders.visualizer.status, "failed");
});

test("a taken OBS port does not stop Spout, and a missing module does not stop OBS", async t => {
  const f = fakes({ repeatMs: 10_000 });
  const opened = [];
  const ipc = loadIpc(t, { load: () => f.module, openPage: options => { opened.push(options); return { repaint() {}, close() {} }; } });
  const rival = net.createServer();
  await new Promise(resolve => rival.listen(0, "127.0.0.1", resolve));
  t.after(() => rival.close());
  assert.equal((await ipc.configure({ enabled: true, port: rival.address().port })).error, "PORT_IN_USE");
  const both = await ipc.configure({ spout: { lyrics: true } });
  assert.equal(both.state.senders.lyrics.status, "starting");
  assert.equal(opened.length, 1);
  assert.equal(both.state.error, "PORT_IN_USE");

  const bare = loadIpc(t, { load: () => { throw new Error("not built"); }, openPage: () => assert.fail("no window without the module") });
  const result = await bare.configure({ enabled: true, port: await freePort(), spout: { visualizer: true } });
  assert.equal(result.ok, true);
  assert.equal(result.state.listening, true);
  assert.deepEqual(result.state.senders.visualizer, { status: "failed", error: "MODULE" });
});

test("the names are fixed: receivers remember them", () => {
  assert.deepEqual(SPOUT_NAMES, { visualizer: "ASTRELIS - Visualizer", lyrics: "ASTRELIS - Lyrics", nowplaying: "ASTRELIS - Now Playing" });
});
