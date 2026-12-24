// Settings -> General -> Check for updates: electron/updateCheck.ts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { UpdateCheck, isNewer, parseVersion } = require("../../dist-electron/updateCheck.js");

const answer = (body, ok = true, status = 200) => async () => ({ ok, status, json: async () => body });
function checker(fetch, options = {}) {
  const states = [], logs = [];
  const updates = new UpdateCheck({
    currentVersion: "2.20.50", enabled: () => true, fetch,
    onChange: state => states.push(state), log: message => logs.push(message), ...options
  });
  return { updates, states, logs };
}

test("versions compare by number, and only plain release versions count", () => {
  assert.deepEqual(parseVersion("v2.20.50"), [2, 20, 50]);
  for (const value of ["2.21", "v2.21.0-beta.1", "latest", "", null, 2]) assert.equal(parseVersion(value), null);
  assert.equal(isNewer([2, 20, 100], [2, 20, 50]), true);
  assert.equal(isNewer([2, 9, 0], [2, 20, 50]), false);
  assert.equal(isNewer([3, 0, 0], [2, 20, 50]), true);
  assert.equal(isNewer([2, 20, 50], [2, 20, 50]), false);
});

test("a newer release is reported, the same or an older one is not", async () => {
  const newer = checker(answer({ tag_name: "v2.21.0" }));
  assert.deepEqual(await newer.updates.check(), { status: "available", current: "2.20.50", version: "2.21.0" });
  assert.deepEqual(newer.states.map(state => state.status), ["checking", "available"]);
  for (const tag_name of ["v2.20.50", "v2.19.9"]) {
    assert.deepEqual(await checker(answer({ tag_name })).updates.check(), { status: "current", current: "2.20.50" });
  }
});

test("the request asks GitHub alone, without cookies and with a time limit", async () => {
  const calls = [];
  await checker(async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ tag_name: "v2.20.50" }) }; }).updates.check();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/Seaways2/ASTRELIS/releases/latest");
  assert.equal(calls[0].init.credentials, "omit");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("no network, an error answer and an unexpected answer end as failed and can be retried", async () => {
  for (const fetch of [async () => { throw new Error("offline"); }, answer({}, false, 403), answer(null), answer({ tag_name: "nightly" })]) {
    const { updates, logs } = checker(fetch);
    assert.equal((await updates.check()).status, "failed");
    assert.equal(logs.length, 1);
  }
  let online = false;
  const { updates } = checker(async () => { if (!online) throw new Error("offline"); return { ok: true, status: 200, json: async () => ({ tag_name: "v3.0.0" }) }; });
  assert.equal((await updates.check()).status, "failed");
  online = true;
  assert.equal((await updates.check()).version, "3.0.0");
});

test("asking twice at once sends one request", async () => {
  let calls = 0, finish;
  const { updates } = checker(() => { calls += 1; return new Promise(resolve => { finish = resolve; }); });
  const both = Promise.all([updates.check(), updates.check()]);
  finish({ ok: true, status: 200, json: async () => ({ tag_name: "v2.20.50" }) });
  assert.deepEqual((await both).map(state => state.status), ["current", "current"]);
  assert.equal(calls, 1);
});

test("the check after startup obeys the switch at that moment", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let enabled = false, calls = 0;
  const fetch = async () => { calls += 1; return { ok: true, status: 200, json: async () => ({ tag_name: "v2.20.50" }) }; };
  checker(fetch, { enabled: () => enabled }).updates.start();
  t.mock.timers.tick(10_000);
  assert.equal(calls, 0);
  enabled = true;
  checker(fetch, { enabled: () => enabled }).updates.start();
  t.mock.timers.tick(9_999);
  assert.equal(calls, 0);
  t.mock.timers.tick(1);
  assert.equal(calls, 1);
  const closed = checker(fetch).updates;
  closed.start();
  closed.dispose();
  t.mock.timers.tick(10_000);
  assert.equal(calls, 1);
});
