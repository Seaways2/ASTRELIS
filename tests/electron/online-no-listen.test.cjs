// N09 for every online source: loading a provider's upstream API package must
// not open a port. Some packages start an Express server as a side effect of
// require() (the QQ Music one calls app.listen), which a source scan cannot
// see, so listen() itself is replaced while the modules load. A new provider
// adds its package loader to `loaders` below.
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");

const loaders = {
  netease: () => {
    const api = require("../../dist-electron/neteaseApi");
    const { main } = api.neteaseModules();
    assert.equal(typeof main.cloudsearch, "function", "the package really loaded");
    // The provider wrapper too: creating it must not start anything either.
    require("../../dist-electron/online/providers/netease").createNeteaseProvider();
  }
};

test("loading online-source API packages never calls listen()", async t => {
  const original = net.Server.prototype.listen;
  const calls = [];
  net.Server.prototype.listen = function (...args) {
    calls.push(args.map(String).join(", "));
    throw new Error("an online source tried to open a local port");
  };
  t.after(() => { net.Server.prototype.listen = original; });
  for (const [name, load] of Object.entries(loaders)) {
    load();
    // A server started from a promise or timer would only show up a moment later.
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(calls, [], `${name} opened a port`);
  }
});
