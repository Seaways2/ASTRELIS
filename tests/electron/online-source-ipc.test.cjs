// Every source:* channel answers only the main window's top frame, validates
// its input before a provider sees it, and replies with error codes, never
// upstream text or URLs. The old netease:* channels are gone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { mainProcessModules } = require("../helpers/mainProcessSource.cjs");

const root = path.resolve(__dirname, "../..");

/** Loads onlineSourceIpc with a stand-in for Electron's ipcMain. */
function loadIpc() {
  const handlers = new Map();
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return { ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) } };
    return originalLoad.call(this, request, ...rest);
  };
  try {
    const id = require.resolve("../../dist-electron/ipc/onlineSourceIpc");
    delete require.cache[id];
    return { ...require(id), handlers };
  } finally { Module._load = originalLoad; }
}

function setup(t, providerOverrides = {}) {
  const { OnlineRegistry } = require("../../dist-electron/online/registry");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-online-ipc-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const calls = [];
  const record = name => async (...args) => { calls.push([name, ...args]); return undefined; };
  const provider = {
    id: "netease",
    capabilities: { playback: "stream", login: ["qr"], search: true, searchPaging: true, searchRequiresLogin: false, library: true, playlistTracks: true, lyrics: true },
    isValidMediaId: id => /^[1-9]\d{0,17}$/.test(id),
    account: async () => { calls.push(["account"]); return { loggedIn: true, userId: "1", nickname: "n", avatarUrl: "" }; },
    startQrLogin: async method => { calls.push(["start", method]); return { key: "platform-key", method, qrImage: "data:image/png;base64,AA" }; },
    pollQrLogin: async () => { calls.push(["poll"]); return { state: "confirmed", account: { loggedIn: true, userId: "1", nickname: "n", avatarUrl: "" } }; },
    logout: record("logout"),
    search: async (query, page) => { calls.push(["search", query, page]); return { items: [], offset: page.offset, hasMore: false }; },
    playlists: async () => { calls.push(["playlists"]); return []; },
    playlistTracks: async (id, page) => { calls.push(["playlistTracks", id, page]); return { items: [], offset: page.offset, hasMore: false }; },
    resolveStream: async id => { calls.push(["resolve", id]); return { url: `https://m701.music.126.net/${id}.mp3?vuutv=signed`, preview: false }; },
    lyrics: async id => { calls.push(["lyrics", id]); return { lrc: "", translated: "" }; },
    ...providerOverrides
  };
  const registry = new OnlineRegistry({
    settingsFile: path.join(folder, "online-sources.json"),
    descriptors: [{ id: "netease", capabilities: provider.capabilities, enabledByDefault: true, create: () => provider }]
  });
  const cleared = [], logs = [];
  const { StreamUrlCache } = require("../../dist-electron/online/streamUrlCache");
  const cache = new StreamUrlCache((name, id) => registry.resolveStream(name, id));
  const streamCache = { get: (name, id) => cache.get(name, id), clear: name => { cleared.push(name); cache.clear(name); } };
  const ipc = loadIpc();
  ipc.registerOnlineSourceIpc({ registry, streamCache, trustedCacheRequest: event => event.trusted === true, writeLog: (level, message) => logs.push(`${level} ${message}`) });
  const invoke = (channel, ...args) => ipc.handlers.get(channel)({ trusted: true }, ...args);
  return { ipc, invoke, calls, cleared, logs, registry };
}

test("every source:* channel refuses a sender that is not the main window's top frame", async t => {
  const { ipc, calls } = setup(t);
  assert.deepEqual([...ipc.handlers.keys()].sort(), [...ipc.ONLINE_SOURCE_CHANNELS].sort());
  assert.equal(ipc.ONLINE_SOURCE_CHANNELS.length, 12);
  const args = {
    "source:set-enabled": ["netease", false], "source:account": ["netease"], "source:login-start": ["netease", "qr"],
    "source:login-poll": ["0".repeat(32)], "source:login-cancel": ["0".repeat(32)], "source:logout": ["netease"],
    "source:search": ["netease", "x", {}], "source:playlists": ["netease"], "source:playlist-tracks": ["netease", "1", {}],
    "source:prepare": ["netease", "1"], "source:lyrics": ["netease", "1"]
  };
  for (const channel of ipc.ONLINE_SOURCE_CHANNELS) {
    const reply = await ipc.handlers.get(channel)({ trusted: false }, ...(args[channel] ?? []));
    assert.deepEqual(reply, { ok: false, error: "UNTRUSTED_SENDER" }, channel);
  }
  assert.deepEqual(calls, [], "nothing reached the provider");
  // One registration path, and it checks the sender before anything else.
  const source = fs.readFileSync(path.join(root, "electron/ipc/onlineSourceIpc.ts"), "utf8");
  assert.equal(source.match(/ipcMain\.handle\(/g).length, 1);
  assert.match(source, /ipcMain\.handle\(channel, async \(event, \.\.\.args: unknown\[\]\) => \{\s*if \(!trustedCacheRequest\(event\)\) return \{ ok: false, error: "UNTRUSTED_SENDER" \};/);
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  assert.match(main, /registerOnlineSourceIpc\(\{\s*registry: onlineRegistry, streamCache: onlineStreamCache, trustedCacheRequest, writeLog,/);
});

test("input is validated before a provider sees it", async t => {
  const { invoke, calls } = setup(t);
  for (const provider of ["qq", "kugou", "youtube", "evil", 1, null, undefined])
    assert.deepEqual(await invoke("source:account", provider), { ok: false, error: "INVALID_INPUT" }, String(provider));
  for (const query of ["", "   ", "x".repeat(201), 42, null, "a\u0000b"])
    assert.deepEqual(await invoke("source:search", "netease", query, {}), { ok: false, error: "INVALID_INPUT" }, JSON.stringify(query));
  assert.equal((await invoke("source:search", "netease", `  ${"x".repeat(200)}  `, {})).ok, true, "trimmed to 200");
  await invoke("source:search", "netease", " jay ", { limit: 999, offset: -5 });
  assert.deepEqual(calls.at(-1), ["search", "jay", { limit: 50, offset: 0 }]);
  await invoke("source:search", "netease", "jay", { limit: 0, offset: 99999 });
  assert.deepEqual(calls.at(-1), ["search", "jay", { limit: 1, offset: 5000 }]);
  await invoke("source:search", "netease", "jay", "not a page");
  assert.deepEqual(calls.at(-1), ["search", "jay", { limit: 30, offset: 0 }]);
  for (const id of ["abc", "0", "../1", 5, "1".repeat(300)]) {
    assert.deepEqual(await invoke("source:prepare", "netease", id), { ok: false, error: "INVALID_INPUT" }, String(id));
    assert.deepEqual(await invoke("source:playlist-tracks", "netease", id, {}), { ok: false, error: "INVALID_INPUT" }, String(id));
  }
  for (const ticket of ["short", "G".repeat(32), 7]) assert.deepEqual(await invoke("source:login-poll", ticket), { ok: false, error: "INVALID_INPUT" });
  assert.deepEqual(await invoke("source:login-start", "netease", "password"), { ok: false, error: "INVALID_INPUT" });
  assert.deepEqual(await invoke("source:set-enabled", "netease", "yes"), { ok: false, error: "INVALID_INPUT" });
  assert.equal(calls.some(call => call[0] === "resolve"), false);
});

test("prepare returns the auralis-online address, never the signed CDN URL", async t => {
  const { invoke, calls, logs } = setup(t);
  const reply = await invoke("source:prepare", "netease", "186016");
  assert.deepEqual(reply, { ok: true, url: "auralis-online://netease/186016", preview: false });
  assert.doesNotMatch(JSON.stringify(reply), /126\.net|vuutv/);
  assert.ok(logs.includes("INFO Online prepare netease/186016: ready"));
  await invoke("source:prepare", "netease", "186016");
  assert.equal(calls.filter(call => call[0] === "resolve").length, 1, "the media element's first request reuses this resolve");
});

test("login replies carry a ticket and the account, not the platform key; logout clears cached streams", async t => {
  const { invoke, cleared } = setup(t);
  const started = await invoke("source:login-start", "netease", "qr");
  assert.equal(started.ok, true);
  assert.match(started.ticket, /^[a-f0-9]{32}$/);
  assert.doesNotMatch(JSON.stringify(started), /platform-key/);
  const poll = await invoke("source:login-poll", started.ticket);
  assert.deepEqual(poll, { ok: true, state: "confirmed", message: undefined, account: { loggedIn: true, userId: "1", nickname: "n", avatarUrl: "" } });
  assert.deepEqual(cleared, ["netease"], "URLs resolved before the login are dropped");
  assert.deepEqual(await invoke("source:logout", "netease"), { ok: true });
  assert.deepEqual(cleared, ["netease", "netease"]);
  assert.deepEqual(await invoke("source:set-enabled", "netease", false), { ok: true });
  assert.deepEqual(await invoke("source:search", "netease", "x", {}), { ok: false, error: "DISABLED" });
  const listed = await invoke("source:list");
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.providers.map(item => [item.id, item.enabled]), [["netease", false]]);
});

test("upstream failures reply with a code and log redacted detail", async t => {
  const { invoke, logs } = setup(t, {
    search: async () => { throw new Error("GET https://music.163.com/api/search?s=x failed, cookie: MUSIC_U=secret-value"); },
    playlists: async () => { const error = new Error("rate"); error.code = "RATE_LIMITED"; throw error; }
  });
  assert.deepEqual(await invoke("source:search", "netease", "x", {}), { ok: false, error: "UPSTREAM" });
  assert.deepEqual(await invoke("source:playlists", "netease"), { ok: false, error: "RATE_LIMITED" });
  const line = logs.find(entry => entry.includes("source:search"));
  assert.ok(line);
  assert.doesNotMatch(line, /secret-value|s=x/);
});

test("the NetEase-only channels and preload API are gone", () => {
  const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
  assert.equal(fs.existsSync(path.join(root, "electron/ipc/neteaseIpc.ts")), false);
  for (const file of [...mainProcessModules, "electron/preload.ts", "src/types/global.d.ts"]) {
    assert.doesNotMatch(read(file), /"netease:|desktop\.netease|registerNeteaseIpc/, file);
  }
  const preload = read("electron/preload.ts");
  const block = preload.slice(preload.indexOf("onlineSources: {"), preload.indexOf("vst: {"));
  for (const method of ["list", "setEnabled", "account", "startLogin", "pollLogin", "cancelLogin", "logout", "search", "playlists", "playlistTracks", "prepare", "lyrics"])
    assert.match(block, new RegExp(`\\b${method}: \\(`), method);
  assert.doesNotMatch(block, /"online:/, "online:* belongs to the embedded YouTube page");
  assert.doesNotMatch(read("src/components/OnlineBrowser.tsx") + read("src/components/StreamSourceSurface.tsx"), /desktop\?*\.netease|LOCAL API PORT|网易云端口已就绪/);
});
