// N09 for every online source: loading a provider's upstream API package must
// not open a port. Some packages start an Express server as a side effect of
// require() (the QQ Music one calls app.listen), which a source scan cannot
// see, so listen() itself is replaced while the modules load. A new provider
// adds its package loader to `loaders` below.
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

const loaders = {
  netease: () => {
    const api = require("../../dist-electron/neteaseApi");
    const { main } = api.neteaseModules();
    assert.equal(typeof main.cloudsearch, "function", "the package really loaded");
    // The provider wrapper too: creating it must not start anything either.
    require("../../dist-electron/online/providers/netease").createNeteaseProvider();
  },
  "youtube-stream": async () => {
    const fail = async () => { throw new Error("not used here"); };
    require("../../dist-electron/online/providers/youtubeStream").createYouTubeStreamProvider({
      loadLibrary: fail, loadBotGuard: fail, apiFetch: fail, streamFetch: fail, accountCookies: fail,
      sandbox: { evaluate: fail, destroy: () => {}, open: false }, hasLoginCookie: async () => false,
      accountUserAgent: () => "", writeLog: () => {}
    });
    // youtubei.js and bgutils-js are ESM, loaded the way main loads them; skipped until they are installed.
    const installed = name => fs.existsSync(path.join(__dirname, "../../node_modules", name, "package.json"));
    const { importEsm } = require("../../dist-electron/online/esmImport");
    if (installed("youtubei.js")) assert.equal(typeof (await importEsm("youtubei.js")).Innertube?.create, "function");
    if (installed("bgutils-js")) assert.equal(typeof (await importEsm("bgutils-js/botguard")).getChallenge, "function");
  },
  qq: () => {
    // Only the serverless entry: the package root would call app.listen() at import.
    const handle = require("../../dist-electron/online/qq/loader").loadQqApi();
    assert.equal(typeof handle, "function", "the package really loaded");
    require("../../dist-electron/online/providers/qq").createQqProvider({
      loadApi: () => handle, session: { load: () => null, save: () => false, clear: () => {} }
    });
  },
  kugou: () => {
    // KuGouMusicApi's library entry requires its server.js (Express) too; startService is never called.
    const api = require("../../dist-electron/online/kugou/loader").loadKugouApi();
    assert.equal(typeof api.search, "function", "the package really loaded");
    assert.equal(typeof api.startService, "function", "the server entry exists and stays unused");
    require("../../dist-electron/online/providers/kugou").createKugouProvider({
      loadApi: () => api, session: { load: () => null, save: () => false, clear: () => {} }
    });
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
    await load();
    // A server started from a promise or timer would only show up a moment later.
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(calls, [], `${name} opened a port`);
  }
});

// This runner is the toolchain's Node, but the app's main process is
// Electron's own, which may be older: a package built for newer Node would pass the
// load above and fail only in the app. So the YouTube packages are imported
// once more inside Electron's own Node (ELECTRON_RUN_AS_NODE: no window, no
// app, no user data), the same way main imports them. It checks that they
// load (syntax, top-level code, exports), not every API they call later.
test("the YouTube stream source's ESM packages load in Electron's own Node", t => {
  const root = path.join(__dirname, "../..");
  const installed = ["youtubei.js", "bgutils-js"].every(name => fs.existsSync(path.join(root, "node_modules", name, "package.json")));
  if (!installed) { t.skip("youtubei.js / bgutils-js are not installed yet"); return; }
  const electron = require("electron");
  if (typeof electron !== "string" || !fs.existsSync(electron)) { t.skip("no Electron binary"); return; }
  const { spawnSync } = require("node:child_process");
  const script = `
    const { importEsm } = require(${JSON.stringify(path.join(root, "dist-electron/online/esmImport.js"))});
    Promise.all([importEsm("youtubei.js"), importEsm("bgutils-js/botguard"), importEsm("bgutils-js/utils")]).then(([yt, botguard, utils]) => {
      const ok = typeof yt.Innertube?.create === "function" && typeof yt.Platform?.shim === "object"
        && typeof botguard.getChallenge === "function" && typeof utils.buildURL === "function" && typeof utils.getHeaders === "function";
      console.log(JSON.stringify({ ok, node: process.versions.node, electron: process.versions.electron }));
    }, error => { console.log(JSON.stringify({ ok: false, error: String(error && error.stack || error) })); });`;
  const result = spawnSync(electron, ["-e", script], {
    cwd: path.parse(root).root, encoding: "utf8", timeout: 60_000, windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
  });
  const line = String(result.stdout || "").trim().split(/\r?\n/).at(-1) || "{}";
  const report = JSON.parse(line);
  assert.equal(report.ok, true, `${line}\n${result.stderr || ""}`);
  assert.ok(report.electron, "ran inside Electron");
});
