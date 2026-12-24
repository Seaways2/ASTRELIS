// Kugou through KuGouMusicApi: the provider is driven with a fake package
// (answers shaped like the real ones seen on 2026-12-03), so these tests
// catch our own mapping and session mistakes, not upstream changes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "../..");
const { createKugouProvider, createKugouDevice, validateKugouSession, kugouFailure } = require("../../dist-electron/online/providers/kugou");
const normalize = require("../../dist-electron/online/kugou/normalize");

const HASH = "B3A52A7A958BF0AED0EBFBA2E9A818B7";
const ok = body => ({ status: 200, body, cookie: [] });
const refused = (error_code, extra = {}) => ({ status: 502, body: { status: 0, error_code, ...extra }, cookie: ["token=leaked-in-cookie"] });

function setup(handlers = {}, options = {}) {
  const calls = [];
  let stored = options.stored ?? null;
  const saves = [];
  let now = 1_000_000;
  const logs = [];
  const api = {};
  const defaults = {
    register_dev: async () => ok({ status: 1, error_code: 0, data: { dfid: "DFID1234" } }),
    login_qr_key: async () => ok({ status: 1, data: { qrcode: "a1b2c3d4-qr-key" } }),
    login_qr_create: async ({ key }) => ({ code: 200, status: 200, body: { code: 200, data: { url: `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${key}`, base64: "data:image/png;base64,AAAA" } } }),
    login_qr_check: async () => ok({ status: 1, data: { status: 1 } }),
    user_detail: async () => ok({ status: 1, data: { nickname: "Tester", pic: "http://imge.kugou.com/avatar.jpg", vip_type: 0 } }),
    login_token: async () => ok({ status: 1, data: {} })
  };
  for (const [name, handler] of Object.entries({ ...defaults, ...handlers })) {
    api[name] = async params => {
      calls.push([name, params]);
      const answer = await handler(params, calls);
      if (answer && answer.status === 502) throw answer;
      return answer;
    };
  }
  const provider = createKugouProvider({
    loadApi: () => api,
    session: {
      load: () => stored && { ...stored },
      save: value => { stored = { ...value }; saves.push({ ...value }); return true; },
      clear: () => { stored = null; }
    },
    fetchJson: options.fetchJson ?? (async () => { throw new Error("offline"); }),
    writeLog: (level, message) => logs.push(`${level} ${message}`),
    now: () => now
  });
  return { provider, calls, logs, saves, stored: () => stored, advance: ms => { now += ms; } };
}

const signedInSession = (extra = {}) => ({ ...createKugouDevice(), dfid: "DFID1234", token: "tok-1", userid: "12345", ...extra });

test("loading the real package reads no .env, opens no port and sets the concept client", t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-kugou-env-"));
  // A media file's folder is the working directory when ASTRELIS is opened from Explorer.
  fs.writeFileSync(path.join(folder, ".env"), "KUGOU_API_PROXY=http://127.0.0.1:9\nPORT=4321\nplatform=standard\n");
  const cwd = process.cwd();
  process.chdir(folder);
  // Windows cannot remove the working directory: leave it first.
  t.after(() => { process.chdir(cwd); fs.rmSync(folder, { recursive: true, force: true }); });
  delete process.env.KUGOU_API_PROXY;
  const net = require("node:net");
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = () => { throw new Error("KuGouMusicApi tried to open a port"); };
  t.after(() => { net.Server.prototype.listen = listen; });
  const { loadKugouApi } = require("../../dist-electron/online/kugou/loader");
  const api = loadKugouApi();
  assert.equal(process.env.KUGOU_API_PROXY, undefined, "the .env file in the working directory was not read");
  assert.notEqual(process.env.PORT, "4321");
  assert.equal(process.env.platform, "lite");
  for (const name of ["register_dev", "login_qr_key", "login_qr_create", "login_qr_check", "login_token", "user_detail",
    "user_playlist", "playlist_track_all", "search", "song_url", "song_url_new", "search_lyric", "lyric"])
    assert.equal(typeof api[name], "function", name);
  assert.equal(loadKugouApi(), api, "loaded once");
});

test("a new device has the form KuGouMusicApi's server gives one, and only known keys are kept", () => {
  const device = createKugouDevice();
  assert.match(device.KUGOU_API_GUID, /^[0-9a-f]{32}$/, "md5 of a random GUID, lower case");
  assert.equal(device.KUGOU_API_MID, BigInt(`0x${require("node:crypto").createHash("md5").update(device.KUGOU_API_GUID).digest("hex")}`).toString(10));
  assert.match(device.KUGOU_API_DEV, /^[0-9A-Z]{10}$/);
  assert.equal(device.KUGOU_API_MAC, "02:00:00:00:00:00");
  assert.match(device.KUGOU_API_WEBGL, /^\d+$/);
  assert.equal(device.KUGOU_API_PLATFORM, "lite");
  assert.notEqual(createKugouDevice().KUGOU_API_GUID, device.KUGOU_API_GUID);
  assert.deepEqual(validateKugouSession({ ...device, token: "t", evil: "x", userid: 5 }), { ...device, token: "t" }, "unknown keys and non-strings dropped");
  assert.equal(validateKugouSession({ token: "t" }), null, "no device, no session");
  assert.equal(validateKugouSession([device]), null);
});

test("the first request creates and saves a device, registers it once, and passes the session as a copy", async () => {
  const seen = [];
  const { provider, calls, stored } = setup({
    search: async params => { seen.push(params.cookie.token); params.cookie.token = "rewritten by the package"; return ok({ status: 1, data: { lists: [], total: 0 } }); }
  }, { stored: { ...createKugouDevice(), token: "tok-1", userid: "12345" } });
  await provider.search("x", { limit: 30, offset: 0 });
  await provider.search("y", { limit: 30, offset: 0 });
  assert.equal(calls.filter(([name]) => name === "register_dev").length, 1);
  assert.equal(stored().dfid, "DFID1234", "the dfid is kept");
  assert.deepEqual(seen, ["tok-1", "tok-1"], "a module rewriting its cookie object does not touch the session");
  assert.equal(stored().token, "tok-1");
});

test("register_dev without a dfid (as KuGou answered a device registered twice) is not fatal and is retried later", async () => {
  let registrations = 0;
  const { provider, calls, logs, advance } = setup({
    register_dev: async () => { registrations++; return ok({ status: 1, error_code: 0, data: [] }); },
    search: async () => ok({ status: 1, data: { lists: [], total: 0 } })
  }, { stored: { ...createKugouDevice(), token: "tok-1", userid: "12345" } });
  await provider.search("x", { limit: 30, offset: 0 });
  await provider.search("y", { limit: 30, offset: 0 });
  assert.equal(registrations, 1, "not asked again at once");
  assert.ok(logs.some(line => line.includes("no dfid")));
  advance(10 * 60_000);
  await provider.search("z", { limit: 30, offset: 0 });
  assert.equal(registrations, 2, "asked again after ten minutes");
  assert.equal(calls.filter(([name]) => name === "search").length, 3);
});

test("risk control (20028) gets one fresh registration and one retry; KuGou's error codes become stable codes", async () => {
  let searches = 0;
  const { provider, calls } = setup({
    search: async () => (++searches === 1 ? refused(20028) : ok({ status: 1, data: { lists: [], total: 0 } }))
  }, { stored: signedInSession() });
  await provider.search("x", { limit: 30, offset: 0 });
  assert.deepEqual(calls.map(([name]) => name), ["search", "register_dev", "search"]);

  const always = setup({ search: async () => refused(20028) }, { stored: signedInSession() });
  await assert.rejects(always.provider.search("x", { limit: 30, offset: 0 }), error => error.code === "DEVICE_VERIFY");
  assert.equal(always.calls.filter(([name]) => name === "search").length, 2, "one retry only");

  for (const [code, expected] of [[20014, "RATE_LIMITED"], [30706, "RATE_LIMITED"], [152, "LOGIN_REQUIRED"], [34139, "DEVICE_VERIFY"], [99999, "UPSTREAM"]])
    assert.equal(kugouFailure("search", refused(code)).error.code, expected, String(code));
  const network = kugouFailure("search", { status: 502, body: { status: 0, msg: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) } });
  assert.equal(network.error.code, "NETWORK");
  const detail = kugouFailure("search", refused(20018)).error.message;
  assert.doesNotMatch(detail, /leaked-in-cookie/, "the answer's cookies never reach a message");
});

test("KuGou ending the sign-in (20018) signs out here too; other failures keep it", async () => {
  const { provider, stored } = setup({ user_detail: async () => refused(20018) }, { stored: signedInSession({ vip_token: "vip-1" }) });
  assert.deepEqual(await provider.account(), { loggedIn: false, userId: "", nickname: "", avatarUrl: "" });
  assert.equal(stored().token, undefined);
  assert.equal(stored().vip_token, undefined);
  assert.equal(stored().dfid, "DFID1234", "the device stays");

  const offline = setup({ user_detail: async () => ({ status: 502, body: { status: 0, msg: new Error("timeout") } }) }, { stored: signedInSession() });
  assert.deepEqual(await offline.provider.account(), { loggedIn: true, userId: "12345", nickname: "", avatarUrl: "" });
  assert.equal(offline.stored().token, "tok-1");

  const fine = setup({}, { stored: signedInSession() });
  assert.deepEqual(await fine.provider.account(), { loggedIn: true, userId: "12345", nickname: "Tester", avatarUrl: "https://imge.kugou.com/avatar.jpg", vip: false });
});

test("QR login: the states map, and only a confirmed answer with both token and user id signs in", async () => {
  const states = [0, 1, 2, 3, 7];
  const { provider } = setup({ login_qr_check: async () => ok({ status: 1, data: { status: states.shift() } }) });
  const started = await provider.startQrLogin("qr");
  assert.deepEqual(started, { key: "a1b2c3d4-qr-key", method: "qr", qrImage: "data:image/png;base64,AAAA", qrUrl: "https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=a1b2c3d4-qr-key" });
  assert.deepEqual(await provider.pollQrLogin(started.key), { state: "expired" });
  assert.deepEqual(await provider.pollQrLogin(started.key), { state: "waiting" });
  assert.deepEqual(await provider.pollQrLogin(started.key), { state: "scanned" });
  assert.deepEqual(await provider.pollQrLogin(started.key), { state: "scanned" });
  assert.deepEqual(await provider.pollQrLogin(started.key), { state: "failed", message: "UPSTREAM" });
  await assert.rejects(provider.startQrLogin("qr-wechat"), error => error.code === "UNSUPPORTED");

  const half = setup({ login_qr_check: async () => ok({ status: 1, data: { status: 4, token: "new-token" } }) }, { stored: signedInSession() });
  assert.deepEqual(await half.provider.pollQrLogin("key-123456"), { state: "failed", message: "UPSTREAM" });
  assert.equal(half.stored().token, "tok-1", "half of a pair is not taken");

  const whole = setup({ login_qr_check: async () => ok({ status: 1, data: { status: 4, token: "new-token", userid: 777 } }) },
    { stored: signedInSession({ vip_token: "old-vip", vip_type: "1", t1: "old-t1" }) });
  const confirmed = await whole.provider.pollQrLogin("key-123456");
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.account.loggedIn, true);
  assert.equal(whole.stored().token, "new-token");
  assert.equal(whole.stored().userid, "777");
  for (const key of ["vip_token", "vip_type", "t1"]) assert.equal(whole.stored()[key], undefined, `${key} of the previous account goes`);
  assert.doesNotMatch(JSON.stringify(confirmed), /new-token/, "the token never reaches the renderer");

  await whole.provider.logout();
  assert.equal(whole.stored().token, undefined);
  assert.equal(whole.stored().KUGOU_API_GUID !== undefined, true, "the device stays after a sign-out");
});

test("search needs a sign-in, maps rows, and pages by KuGou's page numbers even when rows are dropped", async () => {
  const rows = page => Array.from({ length: 3 }, (_, index) => ({
    FileHash: index === 1 && page === 1 ? "" : `${String(page)}${String(index)}`.padEnd(32, "A"),
    SongName: `Song ${page}-${index}`, SingerName: "Singer、Guest", AlbumName: "Album", Duration: 269,
    Image: "http://imge.kugou.com/stdmusic/{size}/20200101/cover.jpg", AlbumID: "966846", MixSongID: "32100650", token: "never-shown"
  }));
  const pages = [];
  const { provider } = setup({ search: async params => { pages.push(params.page); return ok({ status: 1, data: { lists: rows(params.page), total: 9 } }); } });
  await assert.rejects(provider.search("jay", { limit: 3, offset: 0 }), error => error.code === "LOGIN_REQUIRED");

  const signed = setup({ search: async params => { pages.push(params.page); return ok({ status: 1, data: { lists: rows(params.page), total: 9 } }); } }, { stored: signedInSession() });
  const first = await signed.provider.search("jay", { limit: 3, offset: 0 });
  assert.equal(first.items.length, 2, "the row without a hash is left out");
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.items[0], {
    provider: "kugou", id: `${"10".padEnd(32, "A")}_966846_32100650`, name: "Song 1-0", artist: "Singer / Guest", album: "Album",
    coverUrl: "https://imge.kugou.com/stdmusic/480/20200101/cover.jpg", duration: 269
  });
  assert.doesNotMatch(JSON.stringify(first), /never-shown/);
  pages.length = 0;
  const second = await signed.provider.search("jay", { limit: 3, offset: 2 });
  assert.deepEqual(pages, [2], "offset 2 (two rows shown) is page 2, not page 1 again");
  const third = await signed.provider.search("jay", { limit: 3, offset: 5 });
  assert.equal(third.hasMore, false, "page 3 of 9 rows is the last");
  assert.equal(second.items.length, 3);
});

test("the signed-in user's playlists: saved albums are left out, the liked list is marked", async () => {
  const { provider } = setup({
    user_playlist: async () => ok({ status: 1, data: { info: [
      { listid: 2, name: "我喜欢", global_collection_id: "collection_3_12345_2_0", count: 88, pic: "http://imge.kugou.com/soft/collection/{size}/a.jpg" },
      { listid: 9, name: "Mine", global_collection_id: "collection_3_12345_9_0", count: 3 },
      { source: 2, name: "Saved album", musiclib_id: 1, global_collection_id: "collection_9_1_0_0" },
      { name: "Bad id", global_collection_id: "../etc" }
    ], total: 4 } })
  }, { stored: signedInSession() });
  assert.deepEqual(await provider.playlists(), [
    { provider: "kugou", id: "collection_3_12345_2_0", name: "我喜欢", coverUrl: "https://imge.kugou.com/soft/collection/480/a.jpg", trackCount: 88, liked: true },
    { provider: "kugou", id: "collection_3_12345_9_0", name: "Mine", coverUrl: "", trackCount: 3, liked: false }
  ]);
  assert.equal(provider.isValidPlaylistId("collection_3_12345_9_0"), true);
  for (const id of ["../etc", "a b", "", "x".repeat(101)]) assert.equal(provider.isValidPlaylistId(id), false, id);
});

test("playlist rows (\"Artist - Title\", milliseconds) map to songs", async () => {
  const { provider } = setup({
    playlist_track_all: async params => ok({ status: 1, data: { count: 2, songs: [
      { hash: HASH.toLowerCase(), name: "周杰伦 - 晴天", timelen: 269000, album_info: { album_name: "叶惠美", sizable_cover: "http://imge.kugou.com/stdmusic/{size}/x.jpg" }, album_id: 966846, add_mixsongid: 32100650 },
      { hash: "", name: "broken" }
    ] } })
  });
  const page = await provider.playlistTracks("collection_3_12345_9_0", { limit: 50, offset: 0 });
  assert.deepEqual(page.items, [{ provider: "kugou", id: `${HASH}_966846_32100650`, name: "晴天", artist: "周杰伦", album: "叶惠美", coverUrl: "https://imge.kugou.com/stdmusic/480/x.jpg", duration: 269 }]);
  assert.equal(page.hasMore, false);
  await assert.rejects(provider.playlistTracks("../x", { limit: 50, offset: 0 }), error => error.code === "INVALID_INPUT");
});

test("song ids carry the hash and album ids, and nothing else", () => {
  assert.deepEqual(normalize.parseKugouSongId(`${HASH}_966846_32100650`), { hash: HASH, albumId: "966846", albumAudioId: "32100650" });
  assert.deepEqual(normalize.parseKugouSongId(HASH.toLowerCase()), { hash: HASH, albumId: "", albumAudioId: "" });
  assert.equal(normalize.kugouSongId(HASH, undefined, 0), HASH);
  assert.equal(normalize.kugouSongId(HASH, "12", "abc"), `${HASH}_12_0`);
  for (const id of ["", "short", `${HASH}_1`, `${HASH}/../x`, `${HASH}?a=1`, `${HASH}_1_2_3`, "Z".repeat(65)]) assert.equal(normalize.isKugouSongId(id), false, id);
});

test("audio: a VIP account's privileged full track first", async () => {
  const { provider, calls } = setup({
    login_token: async () => ok({ status: 1, data: { userid: "12345", token: "tok-2", t1: "t1-new", vip_token: "vip-1", vip_type: 1 } }),
    song_url_new: async () => ok({ status: 1, data: [{ priv_status: 1, url: ["http://fs.kugou.com/128.mp3", "http://fs.kugou.com/320.mp3", "http://fs.kugou.com/a.flac", "http://fs.kugou.com/b.kgm"], fileSize: 30_000_000 }] })
  }, { stored: signedInSession() });
  const stream = await provider.resolveStream(`${HASH}_966846_32100650`);
  assert.deepEqual(stream, { url: "http://fs.kugou.com/a.flac", preview: false, quality: "flac" });
  const vipCall = calls.find(([name]) => name === "song_url_new")[1];
  assert.equal(vipCall.hash, HASH.toLowerCase());
  assert.equal(vipCall.cookie.vip_token, "vip-1", "the renewed VIP credential is used");
  assert.equal(vipCall.cookie.token, "tok-2");
  await provider.resolveStream(HASH);
  assert.equal(calls.filter(([name]) => name === "login_token").length, 1, "renewed once, not before every song");
});

test("audio: a renewal for another account, or one that gives no VIP credential, is not taken", async () => {
  const other = setup({ login_token: async () => ok({ status: 1, data: { userid: "999", token: "stolen", vip_token: "vip-x" } }),
    song_url: async () => ok({ status: 1, url: ["http://fs.kugou.com/x.mp3"], fileSize: 4_000_000, extName: "mp3", bitRate: 128 }) }, { stored: signedInSession() });
  const stream = await other.provider.resolveStream(HASH);
  assert.equal(other.stored().token, "tok-1");
  assert.equal(other.stored().vip_token, undefined);
  assert.equal(other.calls.some(([name]) => name === "song_url_new"), false, "without a VIP credential KuGou is not asked for the privileged address");
  assert.deepEqual(stream, { url: "http://fs.kugou.com/x.mp3", preview: false, quality: "128" });
});

test("audio: qualities step down past purchase previews and encrypted files, then the legacy endpoint, then a preview", async () => {
  const asked = [];
  const { provider } = setup({
    song_url: async params => {
      asked.push(`${params.quality}:${params.album_id || "-"}`);
      if (params.quality === "flac") return ok({ status: 1, url: ["http://fs.kugou.com/a.mflac"], extName: "mflac" });
      if (params.quality === "320") return ok({ status: 1, url: ["http://fs.kugou.com/b.mp3"], fail_process: ["buy"], fileSize: 900_000 });
      return ok({ status: 1, url: ["http://fs.kugou.com/c.mp3"], fileSize: 150_000 });
    }
  }, { fetchJson: async url => { asked.push(new URL(url).host); return { status: 0 }; } });
  const stream = await provider.resolveStream(`${HASH}_966846_32100650`);
  assert.deepEqual(asked, ["flac:966846", "flac:-", "320:966846", "128:966846", "m.kugou.com"], "encrypted: next variant; a preview: next quality; then the legacy endpoint");
  assert.deepEqual(stream, { url: "http://fs.kugou.com/c.mp3", preview: true, quality: "128" });

  const legacy = setup({ song_url: async () => ok({ status: 2, url: [] }) }, { fetchJson: async () => ({ url: "http://fs.kugou.com/legacy.mp3", fileSize: 4_000_000 }) });
  assert.deepEqual(await legacy.provider.resolveStream(HASH), { url: "http://fs.kugou.com/legacy.mp3", preview: false, quality: "128" });

  const nothing = setup({ song_url: async () => ok({ status: 2, url: [] }) });
  await assert.rejects(nothing.provider.resolveStream(HASH), error => error.code === "UPSTREAM");
  const verify = setup({ song_url: async () => refused(20028) });
  await assert.rejects(verify.provider.resolveStream(HASH), error => error.code === "DEVICE_VERIFY");
  await assert.rejects(verify.provider.resolveStream("../x"), error => error.code === "INVALID_INPUT");
  // The legacy endpoint needs neither the device nor the session: still asked after such a refusal.
  const verifiedLegacy = setup({ song_url: async () => refused(20028) }, { fetchJson: async () => ({ url: "http://fs.kugou.com/legacy.mp3", fileSize: 4_000_000 }) });
  assert.deepEqual(await verifiedLegacy.provider.resolveStream(HASH), { url: "http://fs.kugou.com/legacy.mp3", preview: false, quality: "128" });
  assert.equal(verifiedLegacy.calls.filter(([name]) => name === "song_url").length, 2, "one retry after a new registration, then no other quality");
});

test("previews: a 30-60 s clip is not taken for the song, by size or by bytes per second of the stated length", () => {
  assert.equal(normalize.isPurchasePreview({ fileSize: 960_000 }), true, "60 s at 128 kbps");
  assert.equal(normalize.isPurchasePreview({ fileSize: 4_000_000 }), false);
  assert.equal(normalize.isPurchasePreview({ fileSize: 1_200_000, timeLength: 240 }), true, "1.2 MB cannot be a 4-minute song");
  assert.equal(normalize.isPurchasePreview({ fileSize: 1_200_000, timeLength: 240_000 }), true, "milliseconds too");
  assert.equal(normalize.isPurchasePreview({ fileSize: 3_900_000, timeLength: 240 }), false, "128 kbps for 4 minutes");
  assert.equal(normalize.isPurchasePreview({}), false, "no size: not judged by size");
  assert.equal(normalize.isPrivilegedFullTrack({ priv_status: 1, fileSize: 700_000 }), false);
});

test("switching the source off stops the instance: no late writes, no new calls", async () => {
  let answer;
  const { provider, stored, saves } = setup({
    login_qr_check: () => new Promise(resolve => { answer = resolve; })
  }, { stored: signedInSession() });
  const poll = provider.pollQrLogin("a1b2c3d4-qr-key");
  await new Promise(resolve => setImmediate(resolve));
  const writes = saves.length;
  await provider.dispose();
  answer(ok({ status: 1, data: { status: 4, token: "tok-new", userid: "777" } }));
  assert.deepEqual(await poll, { state: "expired" });
  assert.equal(stored().token, "tok-1", "the old instance does not sign in over the new one's file");
  assert.equal(saves.length, writes);
  await assert.rejects(provider.search("x", { limit: 30, offset: 0 }), error => error.code === "DISABLED");
});

test("a sign-out while KuGou answers a QR poll ends that login", async () => {
  let answer;
  const { provider, stored } = setup({ login_qr_check: () => new Promise(resolve => { answer = resolve; }) }, { stored: signedInSession() });
  const poll = provider.pollQrLogin("a1b2c3d4-qr-key");
  await new Promise(resolve => setImmediate(resolve));
  await provider.logout();
  answer(ok({ status: 1, data: { status: 4, token: "tok-new", userid: "777" } }));
  assert.deepEqual(await poll, { state: "expired" });
  assert.equal(stored().token, undefined);
});

test("a VIP renewal still running for the previous account is not waited on by the next one", async () => {
  const pending = [];
  const { provider, calls } = setup({
    login_token: params => new Promise(resolve => pending.push({ resolve, token: params.cookie.token })),
    login_qr_check: async () => ok({ status: 1, data: { status: 4, token: "tok-b", userid: "222" } }),
    song_url: async () => ok({ status: 1, url: ["http://fs.kugou.com/x.mp3"], fileSize: 4_000_000 })
  }, { stored: signedInSession() });
  const first = provider.resolveStream(HASH);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pending.map(item => item.token), ["tok-1"]);
  await provider.pollQrLogin("a1b2c3d4-qr-key");
  const second = provider.resolveStream(HASH);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pending.map(item => item.token), ["tok-1", "tok-b"], "the new account gets its own renewal");
  pending[1].resolve(ok({ status: 1, data: { userid: "222", token: "tok-b", vip_token: "vip-b" } }));
  pending[0].resolve(ok({ status: 1, data: { userid: "12345", token: "tok-1", vip_token: "vip-a" } }));
  await Promise.all([first, second]);
  const privileged = calls.filter(([name]) => name === "song_url_new").map(([, params]) => params.cookie.vip_token);
  assert.ok(privileged.every(token => token === "vip-b"), "account A's answer never reaches account B");
});

test("the package's HTTP requests get a timeout, a size cap and https for its two plain-http routes", () => {
  const { hardenKugouRequest, KUGOU_REQUEST_TIMEOUT_MS } = require("../../dist-electron/online/kugou/loader");
  const login = hardenKugouRequest({ baseURL: "http://login.user.kugou.com", url: "/v5/login_by_token", headers: {} });
  assert.equal(login.baseURL, "https://gateway.kugou.com");
  assert.equal(login.headers["x-router"], "login.user.kugou.com");
  assert.equal(login.timeout, KUGOU_REQUEST_TIMEOUT_MS);
  assert.ok(login.maxContentLength > 0);
  const priv = hardenKugouRequest({ baseURL: "http://gateway.kugou.com", url: "/v6/priv_url", headers: { "x-router": "tracker.kugou.com" } });
  assert.equal(priv.baseURL, "https://gateway.kugou.com");
  assert.equal(priv.headers["x-router"], "tracker.kugou.com", "its own route is kept");
  const lyrics = hardenKugouRequest({ baseURL: "https://lyrics.kugou.com", url: "/search", headers: {} });
  assert.equal(lyrics.baseURL, "https://lyrics.kugou.com");
  assert.equal(lyrics.timeout, KUGOU_REQUEST_TIMEOUT_MS);
  // NetEase's package may share this axios: other hosts are left exactly as they are.
  const other = { baseURL: "http://music.163.com", url: "/api", headers: {} };
  assert.deepEqual(hardenKugouRequest({ ...other }), other);
  // The real package's axios got the interceptor.
  const { loadKugouApi } = require("../../dist-electron/online/kugou/loader");
  loadKugouApi();
  const kugouMain = require.resolve("kugoumusicapi", { paths: [root] });
  const axios = require(require.resolve("axios", { paths: [path.dirname(kugouMain)] }));
  assert.ok(axios.interceptors.request.handlers.some(handler => handler && handler.fulfilled === hardenKugouRequest));
});

test("a FLAC request answered with an MP3 says so", () => {
  assert.equal(normalize.actualQuality({ extName: "mp3", bitRate: 320 }, "http://x/a.mp3", "flac"), "320");
  assert.equal(normalize.actualQuality({ extName: "mp3", bitRate: 128000 }, "http://x/a.mp3", "flac"), "128");
  assert.equal(normalize.actualQuality({}, "http://x/a.flac?k=1", "320"), "flac");
  assert.equal(normalize.actualQuality({}, "http://x/a.mp3", "128"), "128");
});

test("lyrics: the first candidate's LRC", async () => {
  const { provider, calls } = setup({
    search_lyric: async () => ok({ status: 200, candidates: [{ id: "123", accesskey: "ABC" }] }),
    lyric: async () => ok({ status: 200, content: "x", decodeContent: "[00:01.00]晴天\n" })
  });
  assert.deepEqual(await provider.lyrics(`${HASH}_966846_32100650`), { lrc: "[00:01.00]晴天\n" });
  assert.deepEqual(calls.find(([name]) => name === "lyric")[1].fmt, "lrc");
  const none = setup({ search_lyric: async () => ok({ status: 200, candidates: [] }) });
  assert.equal(await none.provider.lyrics(HASH), null);
});

test("streams: KuGou's own hosts are listed; the policy is log-only because its CDN answers over http", () => {
  const { provider } = setup();
  for (const host of ["fs.youthandroid2.kugou.com", "webfs.tx.kugou.com", "c1.kgimg.com"]) assert.equal(provider.allowStreamHost(host), true, host);
  for (const host of ["kugou.com.evil.example", "evilkugou.com", "127.0.0.1"]) assert.equal(provider.allowStreamHost(host), false, host);
  assert.equal(provider.streamHostPolicy, "log");
});

test("the Kugou source code starts no server and calls only allow-listed modules", () => {
  const files = ["electron/online/providers/kugou.ts", "electron/online/kugou/loader.ts", "electron/online/kugou/normalize.ts"];
  for (const file of files) {
    // Comments may name what the code avoids; only the code is checked.
    const source = fs.readFileSync(path.join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(source, /startService|createServer|\.listen\(/, file);
    assert.doesNotMatch(source, /cookie=\$\{/, `${file}: no cookie in an address`);
  }
  const provider = fs.readFileSync(path.join(root, "electron/online/providers/kugou.ts"), "utf8");
  assert.match(provider, /if \(!OPERATIONS\.has\(operation\)\) throw/);
  const main = fs.readFileSync(path.join(root, "electron/onlineSources.ts"), "utf8");
  assert.match(main, /"online-sessions", "kugou\.bin"/, "the session file is the encrypted one in userData");
  assert.match(main, /validateKugouSession/);
});

test("Kugou credentials and device ids are redacted from log lines", () => {
  const { redactOnlineCredentials } = require("../../dist-electron/online/redact");
  const line = redactOnlineCredentials('cookie {"token":"abc","vip_token":"v","dfid":"D1","KUGOU_API_GUID":"g","KUGOU_API_MID":"123","t1":"x"} http://fs.kugou.com/a.mp3?sign=1');
  for (const secret of ['"abc"', '"v"', '"D1"', '"g"', '"123"', "sign=1"]) assert.equal(line.includes(secret), false, `${secret} in ${line}`);
});
