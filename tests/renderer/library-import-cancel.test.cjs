const test = require("node:test");
const assert = require("node:assert/strict");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

function importing(cancelScan) {
  let progress, finish, meta;
  const cancelled = [];
  const { store } = loadPlayerStore({ desktop: { library: {
    onScanProgress: listener => { progress = listener; return () => { progress = undefined; }; },
    chooseFolder: input => { meta = input; return new Promise(resolve => { finish = resolve; }); },
    cancelScan: async requestId => { cancelled.push(requestId); return cancelScan ? cancelScan() : { ok: true }; }
  } } });
  const done = store.getState().importLibraryFolder();
  return { store, done, cancelled, requestId: () => meta.requestId, finish: value => finish(value),
    scan: () => progress({ phase: "discovering", completed: 0, total: 0, current: "K:\\New" }) };
}
const idle = { libraryScanning: false, libraryScanProgress: null, libraryScanRequestId: "", libraryScanCancelling: false };
const part = state => Object.fromEntries(Object.keys(idle).map(key => [key, state[key]]));

test("adding a folder can be cancelled once its scan runs, and says so", async () => {
  const run = importing();
  assert.equal(run.store.getState().libraryScanRequestId, "", "the folder dialog is still open");
  await run.store.getState().cancelLibraryScan();
  assert.deepEqual(run.cancelled, []);
  run.scan();
  assert.equal(run.store.getState().libraryScanRequestId, run.requestId());
  await run.store.getState().cancelLibraryScan();
  assert.deepEqual(run.cancelled, [run.requestId()]);
  assert.equal(run.store.getState().libraryScanCancelling, true);
  run.finish(null);
  await run.done;
  assert.deepEqual(part(run.store.getState()), idle);
  assert.equal(run.store.getState().libraryError, "media.scanCancelled");
});

test("closing the folder dialog is not reported as a cancelled scan", async () => {
  const run = importing();
  run.finish(null);
  await run.done;
  assert.deepEqual(part(run.store.getState()), idle);
  assert.equal(run.store.getState().libraryError, "");
});

test("a cancel that comes too late leaves the button usable", async () => {
  const run = importing(() => ({ ok: false }));
  run.scan();
  await run.store.getState().cancelLibraryScan();
  assert.equal(run.store.getState().libraryScanCancelling, false);
  run.finish(null);
  await run.done;
  assert.deepEqual(part(run.store.getState()), idle);
});
