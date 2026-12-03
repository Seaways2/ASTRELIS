// The NetEase provider is a thin wrapper over neteaseApi.ts: string ids,
// QR codes mapped to the shared states, no Chinese placeholders, and
// error codes instead of upstream text.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createNeteaseProvider, isNeteaseMediaId, NETEASE_CAPABILITIES } = require("../../dist-electron/online/providers/netease");

function fakeApi(overrides = {}) {
  const calls = [];
  const song = (id, extra = {}) => ({ id, name: `Song ${id}`, artist: "Artist", album: "Album", coverUrl: "https://p1.music.126.net/c.jpg", duration: 200, ...extra });
  const api = {
    getNeteaseLoginStatus: async () => ({ loggedIn: true, userId: 123456789, nickname: "nick", avatarUrl: "https://a/b.jpg" }),
    createNeteaseQr: async () => ({ key: "unikey", qrImage: "data:image/png;base64,AA", qrUrl: "https://music.163.com/login?codekey=unikey" }),
    checkNeteaseQr: async () => ({ code: 801, message: "", loggedIn: false }),
    logoutNetease: async () => { calls.push(["logout"]); return { loggedOut: true }; },
    searchNeteasePage: async (query, limit, offset) => { calls.push(["search", query, limit, offset]); return { songs: [song(1), song(2, { name: "未知曲目", artist: "未知艺术家", album: "未知专辑" })], total: 3 }; },
    getNeteasePlaylists: async () => [{ id: 77, name: "未命名歌单", coverUrl: "", trackCount: 120, liked: true }],
    getNeteasePlaylistTracks: async (id, limit, offset) => {
      calls.push(["tracks", id, limit, offset]);
      return Array.from({ length: Math.max(0, Math.min(limit, 120 - offset)) }, (_, index) => song(offset + index + 1));
    },
    resolveNeteaseStream: async id => { calls.push(["resolve", id]); return `https://m701.music.126.net/${id}.mp3?vuutv=signed`; },
    getNeteaseLyrics: async id => ({ lrc: `[00:01.00]${id}`, translated: "" }),
    ...overrides
  };
  return { api, calls };
}

test("ids are strings and only positive integers are NetEase ids", () => {
  for (const id of ["1", "186016", "1999999999999"]) assert.equal(isNeteaseMediaId(id), true, id);
  for (const id of ["0", "-1", "01", "1.5", "abc", "", "1e5", "99999999999999999999", " 1"]) assert.equal(isNeteaseMediaId(id), false, id);
  assert.equal(NETEASE_CAPABILITIES.playback, "stream");
  assert.deepEqual([...NETEASE_CAPABILITIES.login], ["qr"]);
});

test("account, search and playlists map to the shared shapes without placeholder text", async () => {
  const { api, calls } = fakeApi();
  const provider = createNeteaseProvider(api);
  assert.deepEqual(await provider.account(), { loggedIn: true, userId: "123456789", nickname: "nick", avatarUrl: "https://a/b.jpg" });
  const signedOut = createNeteaseProvider(fakeApi({ getNeteaseLoginStatus: async () => ({ loggedIn: false, userId: 0, nickname: "", avatarUrl: "" }) }).api);
  assert.equal((await signedOut.account()).userId, "");

  const page = await provider.search("jay", { limit: 2, offset: 0 });
  assert.deepEqual(calls.at(-1), ["search", "jay", 2, 0]);
  assert.equal(page.hasMore, true, "2 of 3 results");
  assert.deepEqual(page.items[0], { provider: "netease", id: "1", name: "Song 1", artist: "Artist", album: "Album", coverUrl: "https://p1.music.126.net/c.jpg", duration: 200 });
  assert.deepEqual([page.items[1].name, page.items[1].artist, page.items[1].album], ["", "", ""], "the renderer localises empty fields");
  assert.equal((await provider.search("jay", { limit: 2, offset: 2 })).hasMore, false);

  assert.deepEqual(await provider.playlists(), [{ provider: "netease", id: "77", name: "", coverUrl: "", trackCount: 120, liked: true }]);
  const anonymous = createNeteaseProvider(fakeApi({ getNeteasePlaylists: async () => { throw new Error("请先登录网易云音乐"); } }).api);
  await assert.rejects(anonymous.playlists(), error => error.code === "LOGIN_REQUIRED");
});

test("playlist pages after the first come from the tracks already loaded", async () => {
  const { api, calls } = fakeApi();
  const provider = createNeteaseProvider(api);
  const pages = [];
  for (let offset = 0, more = true; more; offset += 50) {
    const page = await provider.playlistTracks("77", { limit: 50, offset });
    pages.push(page.items.length);
    more = page.hasMore;
  }
  assert.deepEqual(pages, [50, 50, 20]);
  assert.deepEqual(calls.filter(call => call[0] === "tracks"), [["tracks", 77, 1000, 0]], "one NetEase request for the playlist");
  await provider.playlistTracks("77", { limit: 50, offset: 0 });
  assert.equal(calls.filter(call => call[0] === "tracks").length, 2, "reopening the playlist reloads it");
  await assert.rejects(provider.playlistTracks("x", { limit: 50, offset: 0 }), error => error.code === "INVALID_INPUT");
});

test("QR states: 800 expired, 801 waiting, 802 scanned, 803 confirmed (with a session)", async () => {
  let result = { code: 801, loggedIn: false };
  const provider = createNeteaseProvider(fakeApi({ checkNeteaseQr: async () => result }).api);
  const started = await provider.startQrLogin("qr");
  assert.deepEqual(started, { key: "unikey", method: "qr", qrImage: "data:image/png;base64,AA", qrUrl: "https://music.163.com/login?codekey=unikey" });
  await assert.rejects(provider.startQrLogin("qr-wechat"), error => error.code === "UNSUPPORTED");
  const expected = { 800: "expired", 801: "waiting", 802: "scanned", 8821: "waiting" };
  for (const [code, state] of Object.entries(expected)) {
    result = { code: Number(code), loggedIn: false };
    assert.equal((await provider.pollQrLogin("unikey")).state, state, code);
  }
  result = { code: 803, loggedIn: true };
  const confirmed = await provider.pollQrLogin("unikey");
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.account.nickname, "nick");
  result = { code: 803, loggedIn: false };
  assert.deepEqual(await provider.pollQrLogin("unikey"), { state: "failed", message: "UPSTREAM" });
});

test("streams resolve with NetEase's referer, as full songs; lyrics and logout pass through", async () => {
  const { api, calls } = fakeApi();
  const provider = createNeteaseProvider(api);
  const stream = await provider.resolveStream("186016");
  assert.deepEqual(calls.at(-1), ["resolve", 186016]);
  assert.equal(stream.preview, false);
  assert.equal(stream.headers.Referer, "https://music.163.com/");
  assert.match(stream.headers["User-Agent"], /Chrome/);
  await assert.rejects(provider.resolveStream("../1"), error => error.code === "INVALID_INPUT");
  assert.deepEqual(await provider.lyrics("5"), { lrc: "[00:01.00]5", translated: "" });
  await provider.logout();
  assert.deepEqual(calls.at(-1), ["logout"]);
  // The CDN list is still being learned: unlisted hosts are logged, not blocked.
  assert.equal(provider.streamHostPolicy, "log");
  for (const host of ["m701.music.126.net", "m10.music.126.net", "p1.music.126.net", "music.163.com"]) assert.equal(provider.allowStreamHost(host), true, host);
  for (const host of ["evil.example", "126.net.evil.example", "music.163.com.evil"]) assert.equal(provider.allowStreamHost(host), false, host);
});

test("the wrapper loads without the NetEase package", () => {
  assert.deepEqual(Object.keys(require.cache).filter(file => file.includes("@neteasecloudmusicapienhanced")), []);
});

// After the test above: neteaseApi.js is required here.
test("a trial clip (freeTrialInfo) is not played as the song: PREVIEW_ONLY", async () => {
  const { isNeteaseTrialClip, NeteasePreviewOnlyError } = require("../../dist-electron/neteaseApi");
  assert.equal(isNeteaseTrialClip({ url: "https://m701.music.126.net/a.mp3", freeTrialInfo: { start: 0, end: 30 } }), true);
  assert.equal(isNeteaseTrialClip({ url: "https://m701.music.126.net/a.mp3", freeTrialInfo: null }), false);
  assert.equal(isNeteaseTrialClip({ url: "https://m701.music.126.net/a.mp3" }), false);
  assert.equal(isNeteaseTrialClip(null), false);

  const provider = createNeteaseProvider(fakeApi({ resolveNeteaseStream: async () => { throw new NeteasePreviewOnlyError(); } }).api);
  await assert.rejects(provider.resolveStream("186016"), error => error.code === "PREVIEW_ONLY");
  const failing = createNeteaseProvider(fakeApi({ resolveNeteaseStream: async () => { throw new Error("版权限制"); } }).api);
  await assert.rejects(failing.resolveStream("186016"), error => error.code !== "PREVIEW_ONLY");

  // Both endpoints check the clip before taking an address.
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../electron/neteaseApi.ts"), "utf8");
  const body = source.slice(source.indexOf("export const resolveNeteaseStream"), source.indexOf("export const getNeteaseLyrics"));
  assert.equal(body.match(/if \(url && isNeteaseTrialClip\(item\)\) \{ trialOnly = true; break; \}\s+if \(url\) return url;/g)?.length, 2);
  assert.match(body, /if \(trialOnly\) throw new NeteasePreviewOnlyError\(\);/);
});
