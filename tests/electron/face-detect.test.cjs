const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Outside Electron, its module is only the path of the program.
const handlers = new Map();
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
  app: { isPackaged: false }, ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }
} };
const { registerFaceDetectIpc } = require("../../dist-electron/ipc/faceDetectIpc");

const mainFrame = {}, webContents = { mainFrame };
const event = { sender: webContents, senderFrame: mainFrame };
function setup(detect, load = () => ({ detect })) {
  const logged = [];
  let loads = 0;
  registerFaceDetectIpc({ getMainWindow: () => ({ webContents }), log: message => logged.push(message), load: () => { loads++; return load(); } });
  return { ask: (...args) => handlers.get("faces:detect")(...args), logged, loads: () => loads };
}

test("the main window's own page gets the faces Windows finds", async () => {
  const calls = [];
  const { ask, loads } = setup(async (gray, width, height) => { calls.push([Buffer.isBuffer(gray), gray.length, width, height]); return [{ x: 1, y: 2, width: 3, height: 4 }]; });
  assert.deepEqual(await ask(event, new Uint8Array(12), 4, 3), [{ x: 1, y: 2, width: 3, height: 4 }]);
  assert.deepEqual(await ask(event, new Uint8Array(12), 3, 4), [{ x: 1, y: 2, width: 3, height: 4 }]);
  assert.deepEqual(calls, [[true, 12, 4, 3], [true, 12, 3, 4]]);
  assert.equal(loads(), 1);
});

test("other pages, frames and pictures that do not add up never reach the module", async () => {
  const { ask, loads } = setup(async () => assert.fail("asked"));
  assert.equal(await ask({ sender: {}, senderFrame: mainFrame }, new Uint8Array(1), 1, 1), null);
  assert.equal(await ask({ sender: webContents, senderFrame: {} }, new Uint8Array(1), 1, 1), null);
  for (const args of [[new Uint8Array(11), 4, 3], ["x", 1, 1], [new Uint8Array(0), 0, 0], [new Uint8Array(2), 1.5, 1], [new Uint8Array(2000), 2000, 1]])
    assert.deepEqual(await ask(event, ...args), []);
  assert.equal(loads(), 0);
});

test("a picture that fails has no faces; a system without face analysis is asked once", async () => {
  let message = "FAILED 5", asked = 0;
  const { ask, logged } = setup(async () => { asked++; throw new Error(message); });
  assert.deepEqual(await ask(event, new Uint8Array(1), 1, 1), []);
  message = "UNSUPPORTED";
  assert.equal(await ask(event, new Uint8Array(1), 1, 1), null);
  assert.equal(await ask(event, new Uint8Array(1), 1, 1), null);
  assert.equal(asked, 2);
  assert.equal(logged.length, 1);
  const missing = setup(null, () => { throw new Error("not built"); });
  assert.equal(await missing.ask(event, new Uint8Array(1), 1, 1), null);
  assert.equal(await missing.ask(event, new Uint8Array(1), 1, 1), null);
  assert.equal(missing.loads(), 1);
});

// CI builds the module first; a checkout without it still tests the rest.
const built = path.resolve(__dirname, "../../native-window/build/Release/face_detect.node");
test("the native module: an empty picture has no faces, a wrong size is refused", { skip: !fs.existsSync(built) && "native module not built" }, async t => {
  const { detect } = require(built);
  assert.throws(() => detect(Buffer.alloc(5), 2, 2), TypeError);
  assert.throws(() => detect(Buffer.alloc(0), 0, 0), TypeError);
  try { assert.deepEqual(await detect(Buffer.alloc(320 * 240, 128), 320, 240), []); }
  catch (error) {
    if (error.message !== "UNSUPPORTED") throw error;
    t.diagnostic("no face analysis on this system");
  }
});
