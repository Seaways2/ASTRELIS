// Online sources: the registry offers only registered providers, creates
// them on first use, keeps the on/off switches (no secrets) in a file, and
// owns QR login tickets (opaque, five minutes, one per provider).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const temporaryFolder = t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-online-registry-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test("requiring the registry and listing sources loads no upstream API package", t => {
  const { createDefaultOnlineRegistry } = require("../../dist-electron/online/registry");
  const registry = createDefaultOnlineRegistry({
    settingsFile: path.join(temporaryFolder(t), "online-sources.json"),
    youtube: { hasLoginCookie: async () => false, openSearch: () => false }
  });
  const list = registry.list();
  assert.deepEqual(list.map(item => item.id), ["netease", "youtube", "youtube-stream", "qq", "kugou"], "NetEase, YouTube Music, its stream source, QQ Music, then Kugou");
  assert.equal(list.find(item => item.id === "netease").capabilities.playback, "stream");
  assert.equal(list.find(item => item.id === "youtube").capabilities.playback, "embedded");
  assert.equal(list.find(item => item.id === "youtube-stream").capabilities.playback, "stream");
  assert.equal(list.find(item => item.id === "kugou").capabilities.searchRequiresLogin, true);
  assert.equal(list.find(item => item.id === "qq").capabilities.searchRequiresLogin, false, "QQ searches anonymously");
  assert.deepEqual(list.find(item => item.id === "qq").capabilities.login, ["qr-wechat", "qr-qq"]);
  assert.deepEqual(list.filter(item => item.enabled).map(item => item.id), ["netease", "youtube"], "the unofficial sources start switched off");
  assert.throws(() => registry.provider("kugou"), error => error.code === "DISABLED");
  assert.throws(() => registry.provider("qq"), error => error.code === "DISABLED");
  registry.provider("netease");
  registry.provider("youtube");
  const loaded = Object.keys(require.cache).filter(file => /@neteasecloudmusicapienhanced|qq-music-api|[\\/](youtubei\.js|bgutils-js|googlevideo|kugoumusicapi)[\\/]/.test(file));
  assert.deepEqual(loaded, [], "the NetEase, YouTube, QQ Music and Kugou packages load only when a request needs them");
});

const capabilities = (overrides = {}) => ({
  playback: "stream", login: ["qr"], search: true, searchPaging: false, searchRequiresLogin: false,
  library: false, playlistTracks: false, lyrics: false, ...overrides
});

function fakeRegistry(t, options = {}) {
  const { OnlineRegistry } = require("../../dist-electron/online/registry");
  const settingsFile = options.settingsFile ?? path.join(temporaryFolder(t), "online-sources.json");
  let created = 0, now = 1_000_000, tickets = 0;
  const calls = [];
  const provider = {
    id: "netease",
    capabilities: capabilities(),
    isValidMediaId: id => /^\d+$/.test(id),
    account: async () => ({ loggedIn: false, userId: "", nickname: "", avatarUrl: "" }),
    startQrLogin: async method => {
      calls.push(["start", method]);
      const key = `platform-key-${calls.length}`;
      const delay = options.startDelays?.shift();
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return { key, method, qrImage: "data:image/png;base64,AA" };
    },
    pollQrLogin: async key => { calls.push(["poll", key]); return options.poll ? options.poll(key) : { state: "waiting" }; },
    search: options.search ?? (async (query, page) => { calls.push(["search", query, page]); return { items: [], offset: page.offset, hasMore: false }; }),
    resolveStream: async id => ({ url: `https://cdn.example/${id}?sig=secret`, preview: false })
  };
  const registry = new OnlineRegistry({
    settingsFile,
    descriptors: [
      { id: "netease", capabilities: provider.capabilities, enabledByDefault: true, create: () => { created++; return provider; } },
      { id: "youtube", capabilities: capabilities({ playback: "embedded", login: ["embedded-web"] }), enabledByDefault: false,
        create: () => ({ id: "youtube", capabilities: capabilities({ playback: "embedded" }), isValidMediaId: () => true, account: async () => ({ loggedIn: false }) }) }
    ],
    now: () => now,
    // Deterministic, but shaped like the real 32-hex tickets.
    createTicket: () => (++tickets).toString(16).padStart(32, "0"),
    requestTimeoutMs: options.requestTimeoutMs ?? 200,
    loginTimeoutMs: 200
  });
  return { registry, calls, settingsFile, created: () => created, advance: ms => { now += ms; } };
}

test("only registered ids pass; a switched-off source answers DISABLED and the switch is saved without secrets", async t => {
  const { registry, settingsFile, created } = fakeRegistry(t);
  for (const id of ["netease", "youtube"]) assert.equal(registry.has(id), true, id);
  for (const id of ["qq", "kugou", "evil", "", null, 7, "__proto__"]) assert.equal(registry.has(id), false, String(id));
  assert.equal(registry.isEnabled("youtube"), false, "enabledByDefault: false");
  assert.equal(created(), 0, "nothing is created to answer the list");
  assert.throws(() => registry.provider("youtube"), error => error.code === "DISABLED");
  assert.equal(registry.streamProvider("youtube"), undefined);
  assert.equal(registry.streamProvider("qq"), undefined);
  await registry.search("netease", "x", { limit: 5, offset: 0 });
  assert.equal(created(), 1, "created on first use");
  await registry.search("netease", "y", { limit: 5, offset: 0 });
  assert.equal(created(), 1, "and then reused");

  assert.equal(registry.setEnabled("netease", false), true);
  await assert.rejects(registry.search("netease", "x", { limit: 5, offset: 0 }), error => error.code === "DISABLED");
  assert.equal(registry.streamProvider("netease"), undefined, "the stream protocol refuses a switched-off source");
  const saved = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.deepEqual(saved, { v: 1, enabled: { netease: false } });
  assert.equal(fs.existsSync(`${settingsFile}.tmp`), false);

  // A new registry (next launch) reads the switch back; unknown ids in the file are ignored.
  fs.writeFileSync(settingsFile, JSON.stringify({ v: 1, enabled: { netease: false, youtube: true, qq: true, evil: true } }));
  const next = fakeRegistry(t, { settingsFile }).registry;
  assert.equal(next.isEnabled("netease"), false);
  assert.equal(next.isEnabled("youtube"), true);
  assert.deepEqual(next.list().map(item => item.id), ["netease", "youtube"]);
});

test("QR tickets are opaque, expire after five minutes and only one login runs per provider", async t => {
  const { registry, calls, advance } = fakeRegistry(t);
  const first = await registry.startLogin("netease", "qr");
  assert.match(first.ticket, /^[a-f0-9]{32}$/);
  assert.doesNotMatch(JSON.stringify(first), /platform-key/, "the platform's QR key stays in main");
  assert.equal(first.expiresAt, 1_000_000 + 5 * 60_000);
  assert.deepEqual(await registry.pollLogin(first.ticket), { state: "waiting", provider: "netease" });
  assert.deepEqual(calls.at(-1), ["poll", "platform-key-1"]);

  const second = await registry.startLogin("netease", "qr");
  assert.notEqual(second.ticket, first.ticket);
  assert.equal((await registry.pollLogin(first.ticket)).state, "expired", "a new code replaces the one on screen");
  assert.equal((await registry.pollLogin(second.ticket)).state, "waiting");

  advance(5 * 60_000);
  const pollsBefore = calls.length;
  assert.equal((await registry.pollLogin(second.ticket)).state, "expired");
  assert.equal(calls.length, pollsBefore, "an expired ticket never reaches the provider");

  const third = await registry.startLogin("netease", "qr");
  registry.cancelLogin(third.ticket);
  assert.equal((await registry.pollLogin(third.ticket)).state, "expired");
  assert.equal((await registry.pollLogin("f".repeat(32))).state, "expired", "an unknown ticket");

  await assert.rejects(registry.startLogin("netease", "qr-wechat"), error => error.code === "UNSUPPORTED");
  await assert.rejects(registry.startLogin("netease", "embedded-web"), error => error.code === "UNSUPPORTED");
});

test("a confirmed login ends its ticket; switching a source off ends its login", async t => {
  let state = "scanned";
  const { registry } = fakeRegistry(t, { poll: () => ({ state, account: { loggedIn: true, userId: "1", nickname: "n", avatarUrl: "" } }) });
  const login = await registry.startLogin("netease", "qr");
  assert.equal((await registry.pollLogin(login.ticket)).state, "scanned");
  state = "confirmed";
  const confirmed = await registry.pollLogin(login.ticket);
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.account.nickname, "n");
  assert.equal((await registry.pollLogin(login.ticket)).state, "expired");

  state = "waiting";
  const next = await registry.startLogin("netease", "qr");
  registry.setEnabled("netease", false);
  assert.equal((await registry.pollLogin(next.ticket)).state, "expired");
});

test("overlapping QR starts: only the newest is kept, even when an older one finishes last", async t => {
  // StrictMode mounts the dialog twice; the first start may come back after the second.
  const { registry, calls } = fakeRegistry(t, { startDelays: [60, 10] });
  const [older, newer] = await Promise.all([registry.startLogin("netease", "qr"), registry.startLogin("netease", "qr")]);
  assert.notEqual(older.ticket, newer.ticket);
  assert.equal(older.qrImage, undefined, "a superseded start returns no code to show");
  registry.cancelLogin(older.ticket);
  assert.deepEqual(await registry.pollLogin(newer.ticket), { state: "waiting", provider: "netease" });
  assert.deepEqual(calls.at(-1), ["poll", "platform-key-2"], "the newer start's own platform key");
  assert.equal((await registry.pollLogin(older.ticket)).state, "expired");

  // Switching the source off while a start is still waiting upstream: nothing is stored.
  const slow = fakeRegistry(t, { startDelays: [40] });
  const pending = slow.registry.startLogin("netease", "qr");
  slow.registry.setEnabled("netease", false);
  slow.registry.setEnabled("netease", true);
  const late = await pending;
  assert.equal((await slow.registry.pollLogin(late.ticket)).state, "expired");
});

test("slow upstream calls time out as NETWORK", async t => {
  const { registry } = fakeRegistry(t, { requestTimeoutMs: 30, search: () => new Promise(() => {}) });
  await assert.rejects(registry.search("netease", "x", { limit: 5, offset: 0 }), error => error.code === "NETWORK");
});

test("YouTube Music: login state is a boolean from the view's cookie jar; search opens in the embedded page", async () => {
  const { createYouTubeProvider, isYouTubeVideoId } = require("../../dist-electron/online/providers/youtube");
  const searches = [];
  let open = true;
  const provider = createYouTubeProvider({ hasLoginCookie: async () => true, openSearch: query => { searches.push(query); return open; } });
  assert.deepEqual(await provider.account(), { loggedIn: true, userId: "", nickname: "", avatarUrl: "" });
  assert.deepEqual(await provider.search("lofi", { limit: 30, offset: 0 }), { items: [], offset: 0, hasMore: false, embedded: true });
  assert.deepEqual(searches, ["lofi"]);
  open = false;
  await assert.rejects(provider.search("lofi", { limit: 30, offset: 0 }), error => error.code === "UNSUPPORTED");
  const failing = createYouTubeProvider({ hasLoginCookie: async () => { throw new Error("session"); }, openSearch: () => false });
  assert.equal((await failing.account()).loggedIn, false);
  assert.equal(provider.capabilities.playback, "embedded");
  assert.equal(provider.resolveStream, undefined, "YouTube audio is never extracted");
  for (const id of ["dQw4w9WgXcQ", "a-b_c-d_e-f"]) assert.equal(isYouTubeVideoId(id), true, id);
  for (const id of ["short", "dQw4w9WgXcQx", "dQw4w9WgX/Q", ""]) assert.equal(isYouTubeVideoId(id), false, id);
  // onlineView.ts asks the session for SAPISID and answers only whether it exists.
  const main = fs.readFileSync(path.join(__dirname, "../../electron/onlineSources.ts"), "utf8");
  const view = fs.readFileSync(path.join(__dirname, "../../electron/onlineView.ts"), "utf8");
  assert.match(view, /const youtubeSignedIn = async \(\) => \(await session\.fromPartition\(ONLINE_PARTITION\)\.cookies\.get\(\{ domain: "youtube\.com", name: "SAPISID" \}\)\)\.length > 0;/);
  assert.match(view, /const ONLINE_PARTITION = "persist:auralis-online";/);
  assert.equal(main.match(/hasLoginCookie: youtubeSignedIn,/g)?.length, 2, "both YouTube sources ask the same question");
  assert.match(main, /openSearch: online\.openSearch/);
  assert.match(view, /if \(!onlineView \|\| onlineView\.webContents\.isDestroyed\(\) \|\| !onlineNavigationAllowed\(target\)\) return false;/);
});
