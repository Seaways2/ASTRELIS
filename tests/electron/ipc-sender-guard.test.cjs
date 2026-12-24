const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { guardIpcSenders, EMBEDDED_VIEW_CHANNELS } = require("../../dist-electron/security/ipcSenderGuard");

const root = path.resolve(__dirname, "../..");

function harness() {
  const handlers = new Map(), rejected = [], calls = [];
  const ipc = { handle: (channel, fn) => handlers.set(channel, fn), on: (channel, fn) => handlers.set(channel, fn) };
  const main = { name: "main" }, embedded = { name: "embedded" };
  let window = main;
  guardIpcSenders(ipc, {
    getMainContents: () => window, getEmbeddedContents: () => embedded, onRejected: channel => rejected.push(channel)
  });
  ipc.handle("library:load", (_event, value) => { calls.push(["library:load", value]); return "loaded"; });
  ipc.on("window:close", () => calls.push(["window:close"]));
  ipc.on("online:media-state", () => calls.push(["online:media-state"]));
  return { main, embedded, rejected, calls, closeWindow: () => { window = undefined; },
    send: (channel, event, ...args) => handlers.get(channel)(event, ...args) };
}

test("the app window reaches every channel, with its arguments and the answer intact", () => {
  const h = harness(), event = { sender: h.main, senderFrame: { parent: null } };
  assert.equal(h.send("library:load", event, 7), "loaded");
  h.send("window:close", event);
  assert.deepEqual(h.calls, [["library:load", 7], ["window:close"]]);
  assert.deepEqual(h.rejected, []);
});

test("other pages and frames inside the app window are refused and reported once", () => {
  const h = harness();
  for (const event of [
    { sender: h.embedded, senderFrame: { parent: null } },
    { sender: h.main, senderFrame: { parent: {} } },
    { sender: {}, senderFrame: null }
  ]) {
    assert.deepEqual(h.send("library:load", event), { ok: false, error: "UNTRUSTED_SENDER" });
    h.send("window:close", event);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.rejected, ["library:load", "window:close"]);
});

test("the embedded page may send its own channels only, and nobody else may send them", () => {
  const h = harness();
  h.send("online:media-state", { sender: h.main, senderFrame: { parent: null } });
  assert.deepEqual(h.calls, []);
  h.send("online:media-state", { sender: h.embedded, senderFrame: { parent: null } });
  assert.deepEqual(h.calls, [["online:media-state"]]);
});

test("a message sent while the page unloads still arrives", () => {
  const h = harness();
  h.send("window:close", { sender: h.main, senderFrame: null });
  h.send("window:close", { sender: h.main, get senderFrame() { throw new Error("Render frame was disposed"); } });
  assert.equal(h.calls.length, 2);
});

test("nothing is answered without a window", () => {
  const h = harness();
  h.closeWindow();
  assert.deepEqual(h.send("library:load", { sender: undefined }), { ok: false, error: "UNTRUSTED_SENDER" });
});

test("the guard is in place before main registers its first channel", () => {
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  const guard = main.indexOf("guardIpcSenders(ipcMain");
  assert.ok(guard > 0);
  // main registers through register…Ipc() only, and hands ipcMain to nobody before the guard has it.
  assert.doesNotMatch(main, /ipcMain\.(handle|on)\(/);
  assert.ok(guard < main.search(/^[^/\n]*\bregister\w+Ipc\(/m));
  assert.equal(main.slice(main.indexOf("\nprotocol.registerSchemesAsPrivileged")).search(/\bipcMain\b/) + main.indexOf("\nprotocol.registerSchemesAsPrivileged"), guard + "guardIpcSenders(".length);
  // Nor does any module register one while it is being loaded, before main runs.
  const folder = path.join(root, "electron");
  const files = fs.readdirSync(folder, { recursive: true }).map(String).filter(file => file.endsWith(".ts") && !file.endsWith("preload.ts"));
  assert.ok(files.some(file => file.endsWith("videoIpc.ts")));
  for (const file of files) {
    const source = fs.readFileSync(path.join(folder, file), "utf8");
    assert.doesNotMatch(source, /^ipcMain\b/m, file);
    // What main creates before the guard (tray, online view…) lives elsewhere and must not touch it at all.
    if (!/^(?:ipc[\\/].+|liveOutput[\\/]liveOutputIpc\.ts|main\.ts)$/.test(file)) assert.doesNotMatch(source, /\bipcMain\b/, file);
  }
});

test("the embedded page's preload sends no channel the guard would refuse", () => {
  const preload = fs.readFileSync(path.join(root, "electron/online-preload.ts"), "utf8");
  const sent = [...preload.matchAll(/ipcRenderer\.(?:send|invoke)\("([^"]+)"/g)].map(match => match[1]);
  assert.ok(sent.length);
  for (const channel of sent) assert.ok(EMBEDDED_VIEW_CHANNELS.has(channel), channel);
});
