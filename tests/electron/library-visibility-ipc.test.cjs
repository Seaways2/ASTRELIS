// library:visibility (electron/ipc/libraryVisibilityIpc.ts): only the app page
// may ask, only for what the library may read, and requests do not overlap.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadMainModule } = require("../helpers/loadMainModule.cjs");

function harness() {
  const calls = [], page = {}, state = { allowed: true, blocked: false };
  let handler;
  loadMainModule("ipc/libraryVisibilityIpc", { electron: { ipcMain: { handle: (channel, listener) => { assert.equal(channel, "library:visibility"); handler = listener; } } } })
    .registerLibraryVisibilityIpc({
      folderVisibility: {
        status: () => ({ unlocked: false }), blocked: () => state.blocked, lock: () => calls.push("lock"), unhide: folder => calls.push(`unhide ${folder}`),
        hide: async (target, password) => { calls.push(`hide ${target} ${password}`); await state.gate; calls.push("hidden"); },
        unlock: async () => { throw new Error("wrong password"); }
      },
      libraryService: { getSnapshot: async () => ({ snapshot: { tracks: [{ id: "a", sourcePath: "C:\\Music\\a.flac" }] } }) },
      localMediaAccess: { isAllowedAsync: async () => state.allowed }, trustedCacheRequest: event => event.sender === page
    });
  return { calls, state, ask: (request, event = { sender: page }) => handler(event, request) };
}

test("another page cannot hide, show or list anything", async () => {
  const h = harness();
  for (const action of ["status", "hide", "hide-file", "unlock", "lock", "unhide", "change"])
    assert.deepEqual(await h.ask({ action, folder: "C:\\Music", id: "a" }, { sender: {} }), { ok: false, error: "UNTRUSTED_SENDER" }, action);
  assert.deepEqual(h.calls, []);
});

test("only folders and files the library may read are hidden; a failure is an answer, not a throw", async () => {
  const h = harness();
  assert.deepEqual(await h.ask({ action: "hide", folder: "C:\\Music", password: "1234" }), { ok: true, unlocked: false });
  assert.equal((await h.ask({ action: "hide-file", id: "a", password: "1234" })).ok, true);
  assert.deepEqual(h.calls, ["hide C:\\Music 1234", "hidden", "hide C:\\Music\\a.flac 1234", "hidden"]);
  h.state.allowed = false;
  for (const request of [{ action: "hide", folder: "C:\\Other" }, { action: "hide-file", id: "a" }, { action: "hide-file", id: "unknown" }, { action: "format" }])
    assert.equal((await h.ask(request)).ok, false, JSON.stringify(request));
  assert.deepEqual(await h.ask({ action: "unlock", password: "x" }), { ok: false, error: "wrong password" });
  assert.equal(h.calls.length, 4);
  h.state.blocked = true;
  assert.equal((await h.ask({ action: "hide", folder: "C:\\Music", password: "1234" })).ok, true, "one hidden already stays reachable");
});

test("requests run one after another", async () => {
  const h = harness();
  let open;
  h.state.gate = new Promise(resolve => { open = resolve; });
  const hide = h.ask({ action: "hide", folder: "C:\\Music", password: "1234" }), lock = h.ask({ action: "lock" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.calls, ["hide C:\\Music 1234"]);
  open();
  await Promise.all([hide, lock]);
  assert.deepEqual(h.calls, ["hide C:\\Music 1234", "hidden", "lock"]);
});
