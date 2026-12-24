// One check decides what is an online stream: anything with onlineSource,
// and NetEase tracks queued before the provider interface (format only).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const online = {};
Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/onlineTrack.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(online);

test("online stream tracks: onlineSource, or the legacy NETEASE format", () => {
  assert.equal(online.isOnlineStreamTrack({ format: "MP3", onlineSource: { provider: "netease", id: "1" } }), true);
  assert.equal(online.isOnlineStreamTrack({ format: "QQ", onlineSource: { provider: "qq", id: "abc" } }), true);
  assert.equal(online.isOnlineStreamTrack({ format: "NETEASE" }), true, "queued by 2.18");
  for (const track of [{ format: "FLAC", sourcePath: "a.flac" }, { format: "STREAM" }, { format: "netease-like" }, null, undefined, {}])
    assert.equal(online.isOnlineStreamTrack(track), false, JSON.stringify(track));
});

test("NetEase tracks keep their id, format and a query-free stream address", () => {
  assert.equal(online.onlineTrackId("netease", "186016"), "netease-186016");
  assert.equal(online.onlineTrackFormat("netease"), "NETEASE");
  assert.equal(online.onlineStreamUrl("netease", "186016"), "auralis-online://netease/186016");
  assert.equal(online.onlineStreamUrl("qq", "a/b?c"), "auralis-online://qq/a%2Fb%3Fc");
});

test("YouTube stream tracks: their own id prefix, the YOUTUBE format label, and the stream path", () => {
  assert.equal(online.onlineTrackId("youtube-stream", "dQw4w9WgXcQ"), "youtube-stream-dQw4w9WgXcQ");
  assert.equal(online.onlineTrackFormat("youtube-stream"), "YOUTUBE");
  assert.equal(online.onlineStreamUrl("youtube-stream", "dQw4w9WgXcQ"), "auralis-online://youtube-stream/dQw4w9WgXcQ");
  assert.equal(online.isOnlineStreamTrack({ format: "YOUTUBE", onlineSource: { provider: "youtube-stream", id: "dQw4w9WgXcQ" } }), true);
  assert.equal(online.isOnlineStreamTrack({ format: "YOUTUBE" }), false, "the label alone is not what routes a track");
});

test("a source signed in through the embedded tab: no login gate or sign-out of its own, and its errors point at that tab", () => {
  const login = {};
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/onlineLogin.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(login);
  assert.equal(login.hasOwnLogin(["embedded-web"]), false, "youtube-stream");
  assert.equal(login.hasOwnLogin(["qr"]), true, "netease");
  assert.equal(login.hasOwnLogin(["embedded-web", "qr"]), true);
  assert.equal(login.onlineErrorKey("LOGIN_REQUIRED", "youtube-stream", false), "source.embeddedLoginHint.youtube-stream");
  assert.equal(login.onlineErrorKey("LOGIN_REQUIRED", "netease", true), "source.error.LOGIN_REQUIRED");
  assert.equal(login.onlineErrorKey("NETWORK", "youtube-stream", false), "source.error.NETWORK");

  // Every source whose only login is the embedded tab has its hint in all three languages.
  const messages = require("node:vm").runInNewContext(`(${/export const onlineSourceMessages = (\{[\s\S]*?\n\}) as const;/.exec(fs.readFileSync(path.join(root, "src/i18n/onlineSources.ts"), "utf8"))[1]})`);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    assert.ok(messages[language]["source.embeddedLoginHint.youtube-stream"], language);
    assert.equal(messages[language]["source.embeddedLoginHint"], undefined, `${language}: no generic hint naming one tab for every source`);
  }

  // The page uses them: no gate, no sign-out, the hint bar, and the account read again before LOGIN_REQUIRED.
  const surface = fs.readFileSync(path.join(root, "src/components/StreamSourceSurface.tsx"), "utf8");
  assert.match(surface, /const ownLogin = hasOwnLogin\(capabilities\.login\);/);
  assert.match(surface, /if \(!account\.loggedIn && ownLogin\) return <div className=\{`\$\{providerClass\} netease-login-gate`\}>/);
  assert.match(surface, /\{ownLogin && <button disabled=\{logoutBusy\}/);
  assert.match(surface, /const accountShown = view !== "playlist" && \(account\.loggedIn \|\| \(!ownLogin && capabilities\.library\)\);/);
  assert.match(surface, /\{accountShown && !account\.loggedIn && <>\s*<b title=\{embeddedHint\(\)\}>\{embeddedHint\(\)\}<\/b>/);
  // Search and account share the one slim top row; the stream note is the search box's tooltip, not a row of its own.
  assert.match(surface, /<div className=\{`netease-user-toolbar stream-source-topbar\$\{accountShown && !account\.loggedIn \? " stream-source-embedded-login" : ""\}`\}>/);
  assert.match(surface, /<form className="netease-search" title=\{streamNote\}/);
  assert.doesNotMatch(surface, /className="netease-status"/);
  // Inside a playlist the search box moves into the playlist's bar instead of taking a row above it.
  assert.match(surface, /\{\(\(searchAllowed && !playlistOpen\) \|\| accountShown\) && <div/);
  assert.match(surface, /<div className=\{`netease-playlist-toolbar\$\{searchForm \? " with-search" : ""\}`\}>[\s\S]*?\{searchForm\}\s*<div className="netease-selection-actions">/);
  const load = /const loadPlaylists = async \(\) => \{([\s\S]*?)\n {2}\};/.exec(surface)[1];
  assert.match(load, /if \(playlistsLoading\.current\) return;\s*playlistsLoading\.current = true;/, "one load at a time");
  assert.ok(load.indexOf("await sources.account(provider)") < load.indexOf('setError(loginRequiredText("LOGIN_REQUIRED"))'), "asks the tab's session before reporting LOGIN_REQUIRED");
  assert.match(load, /finally \{\s*playlistsLoading\.current = false;/);
  assert.match(surface, /if \(rest\.status === "failed"\) setError\(loginRequiredText\(rest\.error\)\);/);
  assert.doesNotMatch(surface, /source\.youtube"/, "the generic page names no particular tab");
});

test("the player, prefetch and favourites use the shared check", () => {
  const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
  const app = readAppSource();
  // ONLINE-RACK-DEMO: the shared check, narrowed only for entries the default-off demo prepared.
  assert.match(app, /const streamOnlineSource = isOnlineStreamTrack\(current\) && !onlineRackDemoReady\(current, state\.uiSettings\);/);
  assert.doesNotMatch(app, /format === "NETEASE"/);
  assert.match(read("src/utils/playbackResources.ts"), /!isOnlineStreamTrack\(track\)/);
  // Online stream tracks have no local file, so no favourite key.
  const { favoriteTrackKey } = loadPlayerStore().exports;
  assert.equal(favoriteTrackKey({ format: "MP3", nativePath: "C:/a.mp3", onlineSource: { provider: "qq", id: "1" } }), "");
  for (const format of ["NETEASE", "netease", "STREAM", "Stream"]) assert.equal(favoriteTrackKey({ format, nativePath: "C:/a.mp3" }), "", format);
  assert.equal(favoriteTrackKey({ format: "MP3", nativePath: "C:/a.mp3" }), "path:c:\\a.mp3");
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /onlineSource: preview \? \{ provider, id: song\.id, preview \} : \{ provider, id: song\.id \}/);
  assert.match(surface, /className=\{providerClass\}/);
  assert.match(surface, /const providerClass = `online-provider-content netease-provider stream-source stream-source-\$\{provider\}`;/);
});

const paging = {};
Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/onlinePaging.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(paging);
const songs = (...ids) => ids.map(id => ({ id: String(id) }));

test("'load more' continues after what the source returned, even when every item was a repeat", () => {
  const shown = songs(1, 2, 3);
  // The second page repeats everything already on screen.
  const page = { items: songs(1, 2, 3), offset: 3, hasMore: true };
  assert.deepEqual(paging.appendUnique(shown, page.items).map(song => song.id), ["1", "2", "3"]);
  assert.equal(paging.nextPageOffset(3, page.items), 6, "not the shown length (3), which would ask for the same page forever");
  assert.equal(paging.nextPageOffset(0, []), 0);
  const surface = fs.readFileSync(path.join(root, "src/components/StreamSourceSurface.tsx"), "utf8");
  assert.match(surface, /const offset = more \? searchOffset : 0;/);
  assert.match(surface, /setSearchOffset\(nextPageOffset\(offset, result\.page\.items\)\);/);
  assert.doesNotMatch(surface, /offset: more \? songs\.length/);
});

test("a playlist loads page by page and reports whether the whole list arrived", async () => {
  const pages = { 2: songs(3, 4), 4: songs(4, 5), 6: [] };
  const requested = [], appended = [];
  const reply = offset => ({ ok: true, page: { items: pages[offset] ?? [], offset, hasMore: offset < 6 } });
  const run = (fetchPage, isCurrent = () => true, maxOffset = 5000) => paging.loadRemainingPages(
    { items: songs(1, 2), offset: 0, hasMore: true },
    async offset => { requested.push(offset); return fetchPage(offset); },
    { maxOffset, isCurrent, onPage: items => appended.push(items.map(song => song.id)) });

  assert.deepEqual(await run(reply), { status: "complete" });
  assert.deepEqual(requested, [2, 4, 6], "offsets follow the raw page sizes");
  assert.deepEqual(appended, [["3", "4"], ["4", "5"]]);

  // Leaving the page (or opening another playlist) stops it without a report.
  requested.length = 0; appended.length = 0;
  let current = true;
  assert.deepEqual(await run(offset => { current = false; return reply(offset); }, () => current), { status: "stale" });
  assert.deepEqual(requested, [2]);
  assert.deepEqual(appended, [], "nothing is appended after the user left");

  // A failed page is not a complete list.
  requested.length = 0;
  assert.deepEqual(await run(offset => offset === 4 ? { ok: false, error: "NETWORK" } : reply(offset)), { status: "failed", error: "NETWORK" });

  // Nothing past what main accepts.
  requested.length = 0;
  assert.deepEqual(await run(reply, () => true, 3), { status: "complete" });
  assert.deepEqual(requested, [2]);

  // An incomplete playlist is not restored as if it were whole.
  const surface = fs.readFileSync(path.join(root, "src/components/StreamSourceSurface.tsx"), "utf8");
  assert.match(surface, /if \(memory\.view === "playlist" && memory\.selectedPlaylist && !memory\.playlistComplete\) void openPlaylist\(memory\.selectedPlaylist\);/);
  assert.match(surface, /if \(rest\.status === "stale"\) return;/);
  assert.match(surface, /else setPlaylistComplete\(true\);/);
});

test("the QR dialog polls every 1800 ms and cancels its ticket when it closes", () => {
  const dialog = fs.readFileSync(path.join(root, "src/components/OnlineLoginDialog.tsx"), "utf8");
  assert.match(dialog, /export const LOGIN_POLL_MS = 1800;/);
  assert.match(dialog, /window\.setInterval\(\(\) => void poll\(\), LOGIN_POLL_MS\)/);
  assert.match(dialog, /if \(ticketRef\.current\) void sources\.cancelLogin\(ticketRef\.current\);/);
  assert.match(dialog, /setAttempt\(value => value \+ 1\)/, "an expired code can be refreshed");
  assert.match(dialog, /result\.state === "failed" && \(result\.message === "DEVICE_VERIFY" \|\| result\.message === "RATE_LIMITED"\) \? result\.message : ""/,
    "a failed login shows only reasons about the login, not the generic UPSTREAM text");
});
