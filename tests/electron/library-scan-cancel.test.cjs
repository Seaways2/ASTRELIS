const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const path = require("node:path");

// Outside Electron, its module is only the path of the program.
const handlers = new Map();
let picked = { canceled: false, filePaths: ["K:\\New"] };
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
  ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on: () => {} },
  dialog: { showOpenDialog: async () => picked }, app: { getPath: () => path.resolve("unused") }
} };
const { registerLibraryIpc } = require("../../dist-electron/ipc/libraryIpc");

const scan = { scanId: "s", roots: [], tracks: [], failures: [] };
const scans = [], applied = [];
const snapshot = { tracks: [], folders: ["K:\\Music"], revision: 1 };
registerLibraryIpc({
  getMainWindow: () => ({}), trustedCacheRequest: () => true, writeLog: () => {}, libraryRootsReady: Promise.resolve(),
  libraryService: {
    getSnapshot: async () => ({ status: "ready", snapshot }),
    applyScan: async result => { applied.push(result); return { mutation: { status: "committed" }, reconcile: {} }; }
  },
  // Ends only by its signal, or when told to.
  libraryScanner: { scanRoots: (roots, _progress, signal) => new Promise(resolve => {
    scans.push({ roots, signal, finish: () => resolve(scan) });
    signal.addEventListener("abort", () => resolve(scan));
  }) }
});
const window = id => ({ sender: Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: () => {} }) });
const call = (channel, event, ...input) => handlers.get(channel)(event, ...input);
const started = async count => { while (scans.length < count) await new Promise(resolve => setImmediate(resolve)); return scans.at(-1); };

test("the first scan of an added folder ends by its request id, and nothing is saved", async () => {
  const event = window(1);
  const adding = call("library:choose-folder", event, { requestId: "add-1" });
  const { roots, signal } = await started(1);
  assert.deepEqual(roots, ["K:\\New"]);
  assert.deepEqual(call("library:cancel-scan", event, "other"), { ok: false });
  assert.deepEqual(call("library:cancel-scan", window(2), "add-1"), { ok: false });
  assert.equal(signal.aborted, false);
  await assert.rejects(call("library:rescan", event, { folders: ["K:\\Music"], meta: { requestId: "again" } }), /LIBRARY_SCAN_BUSY/);
  assert.deepEqual(call("library:cancel-scan", event, "add-1"), { ok: true });
  assert.equal(await adding, null);
  assert.equal(applied.length, 0);
  assert.equal(event.sender.listenerCount("destroyed"), 0);
  assert.deepEqual(call("library:cancel-scan", event, "add-1"), { ok: false }, "it is over");
});

test("closing the window ends it too, and a scan that is left alone is saved", async () => {
  const event = window(1);
  const closed = call("library:choose-folder", event, { requestId: "add-2" });
  await started(2);
  event.sender.emit("destroyed");
  assert.equal(await closed, null);
  assert.equal(applied.length, 0);
  const adding = call("library:choose-folder", event, { requestId: "add-3" });
  (await started(3)).finish();
  assert.equal((await adding).mutation.status, "committed");
  assert.equal(applied.length, 1);
});

test("closing the folder dialog starts no scan and leaves none open", async () => {
  picked = { canceled: true, filePaths: [] };
  const event = window(1);
  assert.equal(await call("library:choose-folder", event, { requestId: "add-4" }), null);
  assert.equal(scans.length, 3);
  assert.deepEqual(call("library:cancel-scan", event, "add-4"), { ok: false });
});
