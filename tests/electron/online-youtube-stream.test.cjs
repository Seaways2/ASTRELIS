// The YouTube Music stream source ("youtube-stream"): format choice, 10 MB
// pieces and range answers, PoTokens minted only through the sandbox, host
// allow-lists, the embedded tab's cookie kept in main, lazy loading, redacted
// logs and the protocol handler's openStream path. No window, no network:
// youtubei.js, bgutils-js, the sandbox page and the CDN are all fakes here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const formats = require("../../dist-electron/online/youtube/formats");
const catalog = require("../../dist-electron/online/youtube/catalog");
const network = require("../../dist-electron/online/youtube/network");
const { createTokenMinter } = require("../../dist-electron/online/youtube/poToken");
const { createYouTubeSandbox } = require("../../dist-electron/online/youtube/sandbox");
const { createYouTubeStreamProvider, YOUTUBE_STREAM_CAPABILITIES } = require("../../dist-electron/online/providers/youtubeStream");
const { createOnlineStreamHandler, parseOnlineStreamUrl } = require("../../dist-electron/online/streamProtocol");
const { redactOnlineCredentials } = require("../../dist-electron/online/redact");

const MB = 1024 * 1024;
const VIDEO = "dQw4w9WgXcQ";
const COOKIE_VALUE = "sapisid-secret-value";

const audioFormat = (itag, bitrate, extra = {}) => ({
  itag, bitrate, mime_type: itag === 140 ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"',
  content_length: 25 * MB + 123, has_audio: true, has_video: false, url: `https://rr1---sn-abc.googlevideo.com/videoplayback?itag=${itag}`, ...extra
});

test("format choice: highest-bitrate original audio-only format, Premium-only formats left out", () => {
  const offered = [
    audioFormat(249, 48_000), audioFormat(250, 64_000), audioFormat(251, 135_000), audioFormat(140, 130_000),
    audioFormat(774, 256_000, { audio_quality: "AUDIO_QUALITY_HIGH" }), audioFormat(141, 258_000),
    audioFormat(18, 500_000, { has_video: true }), audioFormat(600, 300_000, { is_drc: true }),
    audioFormat(601, 400_000, { is_dubbed: true }), audioFormat(602, 410_000, { audio_track: { audio_is_default: false } }),
    audioFormat(603, 420_000, { content_length: 0 })
  ];
  assert.equal(formats.pickAudioFormat(offered).itag, 251, "Opus 251 over AAC 140; no video, DRC, dub, empty or Premium format");
  assert.equal(formats.pickAudioFormat([audioFormat(140, 130_000), audioFormat(250, 64_000)]).itag, 140);
  assert.equal(formats.pickAudioFormat([audioFormat(774, 256_000)]).itag, 774, "a Premium-only format plays when it is all there is");
  assert.equal(formats.pickAudioFormat([audioFormat(18, 1, { has_video: true })]), undefined);
  assert.equal(formats.mimeOf(audioFormat(251, 1)), "audio/webm");
  assert.equal(formats.mimeOf(audioFormat(140, 1)), "audio/mp4");
});

test("range mapping: closed 10 MB pieces, 206/200/416 answers", () => {
  assert.equal(formats.PIECE_BYTES, 10 * MB);
  assert.deepEqual(formats.planPieces(0, 25 * MB - 1), [
    { start: 0, end: 10 * MB - 1 }, { start: 10 * MB, end: 20 * MB - 1 }, { start: 20 * MB, end: 25 * MB - 1 }
  ]);
  assert.deepEqual(formats.planPieces(5, 9), [{ start: 5, end: 9 }]);
  assert.deepEqual(formats.nextPiece(3 * MB, 100 * MB), { start: 3 * MB, end: 13 * MB - 1 }, "a seek starts its own piece");
  const size = 1000;
  assert.equal(formats.parseRangeHeader(null, size), null);
  assert.deepEqual(formats.parseRangeHeader("bytes=0-", size), { start: 0, end: 999 });
  assert.deepEqual(formats.parseRangeHeader("bytes=100-199", size), { start: 100, end: 199 });
  assert.deepEqual(formats.parseRangeHeader("bytes=900-5000", size), { start: 900, end: 999 }, "clamped to the file");
  assert.deepEqual(formats.parseRangeHeader("bytes=-100", size), { start: 900, end: 999 });
  for (const bad of ["bytes=1000-", "bytes=5-4", "bytes=-0", "bytes=x", "items=0-1", "bytes=0-1,5-6"])
    assert.equal(formats.parseRangeHeader(bad, size), "invalid", bad);
  assert.deepEqual(formats.rangeAnswer({ start: 100, end: 199 }, size, "audio/webm"), {
    status: 206, span: { start: 100, end: 199 },
    headers: { "Content-Type": "audio/webm", "Accept-Ranges": "bytes", "Content-Length": "100", "Content-Range": "bytes 100-199/1000" }
  });
  const whole = formats.rangeAnswer(null, size, "audio/webm");
  assert.equal(whole.status, 200);
  assert.equal(whole.headers["Content-Length"], "1000");
  assert.equal(whole.headers["Content-Range"], undefined);
  assert.deepEqual(formats.rangeAnswer("invalid", size, "audio/webm"), { status: 416, headers: { "Content-Range": "bytes */1000" }, span: null });
});

test("video and playlist ids", () => {
  for (const id of [VIDEO, "a-b_c-d_e-f"]) assert.equal(catalog.isYouTubeVideoId(id), true, id);
  for (const id of ["short", `${VIDEO}x`, "dQw4w9WgX/Q", "dQw4w9WgX?Q", "", "../../etc/x"]) assert.equal(catalog.isYouTubeVideoId(id), false, id);
  for (const id of ["LM", "PLabc_DEF-123", "OLAK5uy_abcdef", "RDCLAK5uy_x"]) assert.equal(catalog.isYouTubePlaylistId(id), true, id);
  for (const id of ["L", "PL/x", "PL x", "x".repeat(65), "VL?x"]) assert.equal(catalog.isYouTubePlaylistId(id), false, id);
  const provider = createYouTubeStreamProvider(fakeDeps().deps);
  assert.equal(provider.isValidMediaId(VIDEO), true);
  assert.equal(provider.isValidMediaId("123"), false);
  assert.equal(provider.isValidPlaylistId("PLabc"), true);
  assert.equal(provider.isValidPlaylistId(VIDEO + "/x"), false);
});

test("hosts: audio from googlevideo.com only, API calls to YouTube/Google only, never this machine or the LAN", async () => {
  for (const host of ["rr3---sn-a5mekn7s.googlevideo.com", "redirector.googlevideo.com", "GOOGLEVIDEO.COM."])
    assert.equal(network.isGoogleVideoHost(host), true, host);
  for (const host of ["youtube.com", "music.youtube.com", "googlevideo.com.evil.example", "evilgooglevideo.com", "localhost", "127.0.0.1", "192.168.1.2", ""])
    assert.equal(network.isGoogleVideoHost(host), false, host);
  for (const host of ["www.youtube.com", "music.youtube.com", "m.youtube.com", "youtube.com", "WWW.YOUTUBE.COM.", "youtubei.googleapis.com", "jnn-pa.googleapis.com", "www.google.com"])
    assert.equal(network.isYouTubeApiHost(host), true, host);
  for (const host of ["rr3---sn-a5mekn7s.googlevideo.com", "youtube.com.evil.example", "notyoutube.com", "googleapis.com", "storage.googleapis.com", "localhost", "10.0.0.1",
    "consent.youtube.com", "studio.youtube.com", "anything.youtube.com", "accounts.google.com", "google.com", "sites.google.com"])
    assert.equal(network.isYouTubeApiHost(host), false, `${host}: only the hosts the two packages use`);

  const sent = [];
  const apiFetch = network.createApiFetch(async (url, init) => { sent.push({ url, init }); return new Response("{}"); });
  await apiFetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", { method: "POST", body: "{}", redirect: "follow" });
  await apiFetch(new Request("https://www.youtube.com/api/jnn/v1/Create", { method: "POST", body: "[1]", headers: { "x-goog-api-key": "k" } }));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].init.method, "POST", "a Request becomes an address and its init");
  assert.equal(new TextDecoder().decode(sent[1].init.body), "[1]");
  // Only the first address is checked here, so no redirect may take the request elsewhere.
  assert.deepEqual(sent.map(request => request.init.redirect), ["error", "error"], "redirects are refused, even when the caller asks to follow");
  for (const url of ["http://music.youtube.com/", "https://rr1---sn-x.googlevideo.com/videoplayback", "https://evil.example/", "https://127.0.0.1/", "https://user:pw@www.youtube.com/", "not a url"])
    await assert.rejects(apiFetch(url), error => error.code === "NETWORK", url);
  assert.equal(sent.length, 2, "refused before anything is sent");
});

test("the account's headers go to www/music.youtube.com only, never through a redirect", async () => {
  const sent = [];
  const guarded = network.guardAccountHeaders(async (url, init) => { sent.push({ url, init, headers: new Headers(init.headers) }); return new Response("{}"); });
  await guarded("https://music.youtube.com/youtubei/v1/browse", { headers: { Cookie: `SAPISID=${COOKIE_VALUE}`, Authorization: "SAPISIDHASH x" } });
  assert.equal(sent[0].init.redirect, "error");
  assert.equal(sent[0].headers.get("cookie"), `SAPISID=${COOKIE_VALUE}`);
  await guarded("https://youtubei.googleapis.com/youtubei/v1/browse", { headers: { Cookie: `SAPISID=${COOKIE_VALUE}`, Authorization: "x", "X-Goog-AuthUser": "0", "Content-Type": "application/json" } });
  assert.equal(sent[1].headers.get("cookie"), null);
  assert.equal(sent[1].headers.get("authorization"), null);
  assert.equal(sent[1].headers.get("x-goog-authuser"), null);
  assert.equal(sent[1].headers.get("content-type"), "application/json");
  await guarded("https://www.youtube.com/sw.js_data", {});
  assert.equal(sent[2].init.redirect, undefined, "a request without account headers may follow redirects");

  const header = network.accountCookieHeader([
    { name: "SAPISID", value: COOKIE_VALUE }, { name: "__Secure-3PSID", value: "p3" }, { name: "SID", value: "s" },
    { name: "tracking_junk", value: "x" }, { name: "HSID", value: "a;b" }, { name: "SID", value: "second" }
  ]);
  assert.equal(header, `SAPISID=${COOKIE_VALUE}; __Secure-3PSID=p3; SID=s`);
  assert.equal(network.accountCookieHeader([{ name: "SID", value: "s" }]), "", "no SAPISID: not signed in");
});

test("PoTokens: BotGuard runs only through the sandbox; one set-up is shared and renewed at half its lifetime", async () => {
  let now = 0;
  const scripts = [], challenges = [], generated = [];
  let mintAnswer = binding => `token-for-${binding}`;
  const evaluate = async code => {
    scripts.push(code);
    if (code.includes("INTERPRETER-CODE")) return true;
    if (code.includes("PROGRAM-CODE")) return "botguard-answer";
    if (code.includes("__auralisYtMint = async")) return true;
    const binding = /__auralisYtMint\("([^"]+)"\)/.exec(code)?.[1];
    return binding ? mintAnswer(binding) : null;
  };
  const minter = createTokenMinter({
    now: () => now,
    evaluate,
    fetch: async (url, init) => { generated.push({ url, body: init.body }); return new Response(JSON.stringify(["integrity-token", 3600])); },
    loadLibrary: async () => ({
      getChallenge: async config => {
        challenges.push(config.requestKey);
        assert.equal(config.useYouTubeAPI, true);
        return { program: "PROGRAM-CODE", globalName: "bgvm", interpreterJavascript: { privateDoNotAccessOrElseSafeScriptWrappedValue: "INTERPRETER-CODE" } };
      },
      buildURL: (name, youtube) => `https://www.youtube.com/api/jnn/v1/${name}${youtube ? "" : "?not-youtube"}`,
      getHeaders: () => ({ "content-type": "application/json+protobuf" })
    })
  });
  const [first, second] = await Promise.all([minter.mint(VIDEO), minter.mint("a-b_c-d_e-f")]);
  assert.equal(first, `token-for-${VIDEO}`);
  assert.equal(second, "token-for-a-b_c-d_e-f");
  assert.equal(challenges.length, 1, "concurrent mints share one set-up");
  assert.deepEqual(generated.map(request => request.url), ["https://www.youtube.com/api/jnn/v1/GenerateIT"]);
  assert.deepEqual(JSON.parse(generated[0].body), ["O43z0dpjhgX20SCx4KAo", "botguard-answer"]);
  assert.ok(scripts.some(code => code.includes("INTERPRETER-CODE")), "the interpreter ran in the page");
  assert.ok(scripts.some(code => code.includes(JSON.stringify("integrity-token"))), "the integrity token went to the page's minter");

  now = 1800 * 1000 - 1;
  await minter.mint(VIDEO);
  assert.equal(challenges.length, 1, "still within half the token's lifetime");
  now = 1800 * 1000;
  await minter.mint(VIDEO);
  assert.equal(challenges.length, 2, "renewed at half its lifetime");

  // The page was replaced (no minter in it): one new set-up, then the token.
  let missing = 1;
  mintAnswer = binding => (missing-- > 0 ? null : `again-${binding}`);
  assert.equal(await minter.mint(VIDEO), `again-${VIDEO}`);
  assert.equal(challenges.length, 3);
  mintAnswer = () => null;
  await assert.rejects(minter.mint(VIDEO), /BotGuard minted no token/);

  const broken = createTokenMinter({ evaluate, fetch: async () => new Response("[]"), loadLibrary: async () => ({ getChallenge: async () => ({ program: "p" }), buildURL: () => "", getHeaders: () => ({}) }) });
  await assert.rejects(broken.mint(VIDEO), /incomplete/);
});

test("sandbox: opened on first use, shared, replaced when it stops answering, closed for good on quit", async () => {
  const pages = [];
  let allowed = true;
  const openPage = async () => {
    const page = { destroyed: false, runs: [], run: async code => { page.runs.push(code); return code === "hang" ? new Promise(() => {}) : `ran:${code}`; }, isDestroyed: () => page.destroyed, destroy: () => { page.destroyed = true; } };
    pages.push(page);
    return page;
  };
  const sandbox = createYouTubeSandbox({ openPage, isAllowed: () => allowed, timeoutMs: 30 });
  assert.equal(pages.length, 0, "nothing opens before it is needed");
  assert.equal(sandbox.open, false);
  assert.deepEqual(await Promise.all([sandbox.evaluate("a"), sandbox.evaluate("b")]), ["ran:a", "ran:b"]);
  assert.equal(pages.length, 1, "one page for concurrent callers");
  await assert.rejects(sandbox.evaluate("hang"), /did not answer/);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(pages[0].destroyed, true, "a page that does not answer is closed");
  assert.equal(await sandbox.evaluate("c"), "ran:c");
  assert.equal(pages.length, 2, "and replaced on the next call");
  pages[1].destroyed = true; // crashed
  assert.equal(await sandbox.evaluate("d"), "ran:d");
  assert.equal(pages.length, 3);
  allowed = false;
  sandbox.destroy();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(pages[2].destroyed, true);
  await assert.rejects(sandbox.evaluate("e"), /closed/);
  assert.equal(pages.length, 3, "no page opens while the app quits");
});

/* ---------- the provider, with youtubei.js and the CDN faked ---------- */

const byteAt = index => index % 251;
const bodyOf = (start, end, chunk = 256 * 1024) => {
  let position = start;
  return new ReadableStream({
    pull(controller) {
      if (position > end) { controller.close(); return; }
      const upTo = Math.min(end, position + chunk - 1);
      const bytes = new Uint8Array(upTo - position + 1);
      for (let index = 0; index < bytes.length; index++) bytes[index] = byteAt(position + index);
      position = upTo + 1;
      controller.enqueue(bytes);
    }
  });
};

function fakeDeps(options = {}) {
  const total = options.total ?? 25 * MB + 123;
  const calls = { load: 0, create: [], basicInfo: 0, executes: [], fetches: [], logs: [], evaluated: [], minted: [], cookieReads: 0 };
  let planNumber = 0;
  const library = {
    Platform: { shim: { eval: () => { throw new Error("youtubei.js's own evaluator must never run"); } } },
    Parser: {
      parseResponse: data => data.parsed,
      setParserErrorHandler: () => {}
    },
    YTNodes: { MusicPlaylistShelf: "MusicPlaylistShelf" },
    Innertube: {
      create: async createOptions => {
        calls.create.push(createOptions);
        return {
          session: { player: { id: "player" } },
          music: {
            search: async (query, filters) => {
              calls.executes.push(["search", query, filters]);
              return options.search ? options.search(query) : {
                contents: [{ type: "MusicShelf", continuation: "next-1", contents: [
                  { id: VIDEO, title: "Song", artists: [{ name: "A" }, { name: "B" }], album: { name: "Album" }, duration: { seconds: 213 },
                    thumbnail: { contents: [{ url: "https://lh3.googleusercontent.com/x=w60-h60-l90-rj", width: 60 }] } },
                  { id: "UCartist", title: "Artist card" }
                ] }]
              };
            }
          },
          actions: {
            execute: async (endpoint, args) => {
              calls.executes.push([endpoint, args]);
              if (options.execute) return options.execute(endpoint, args, createOptions);
              if (endpoint === "/search") return { continuation_contents: { contents: [{ id: "a-b_c-d_e-f", title: "Second", artists: [{ name: "C" }] }] } };
              throw new Error(`unexpected ${endpoint}`);
            }
          },
          getBasicInfo: async (videoId, infoOptions) => {
            calls.basicInfo++;
            planNumber++;
            assert.equal(infoOptions.client, "YTMUSIC");
            assert.equal(infoOptions.po_token, `pot-${videoId}`);
            if (options.basicInfo) return options.basicInfo(videoId, planNumber);
            return {
              playability_status: { status: "OK" },
              streaming_data: { adaptive_formats: [
                { ...audioFormat(251, 135_000), content_length: total, decipher: async player => {
                  assert.deepEqual(player, { id: "player" });
                  return `https://rr${planNumber}---sn-abc.googlevideo.com/videoplayback?expire=9999999999&sig=SIGNED-${planNumber}&n=x`;
                } },
                { ...audioFormat(140, 130_000), content_length: total, decipher: async () => "https://rr1---sn-abc.googlevideo.com/videoplayback?itag=140" }
              ] }
            };
          }
        };
      }
    }
  };
  const deps = {
    loadLibrary: async () => { calls.load++; return library; },
    loadBotGuard: async () => { throw new Error("tests mint through the fake minter"); },
    apiFetch: async () => { throw new Error("no network in tests"); },
    sandbox: { evaluate: async code => { calls.evaluated.push(code); return { evaluated: true }; }, destroy: () => { calls.sandboxDestroyed = true; }, open: false },
    streamFetch: async (url, method, headers, fetchOptions) => {
      const target = new URL(url);
      if (!fetchOptions.allowHost(target.hostname, target.protocol)) { const error = new Error(`refused ${target.hostname}`); error.code = "STREAM_HOST_REFUSED"; throw error; }
      calls.fetches.push({ url, headers });
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range);
      const status = options.status ? options.status(calls.fetches.length, url) : 206;
      if (status !== 206) return { status, statusText: "", headers: new Headers(), body: bodyOf(0, -1), host: target.hostname };
      // A server may send less than it was asked for.
      const last = options.short ? Math.min(Number(end), Number(start) + options.short - 1) : Number(end);
      return {
        status: 206, statusText: "", host: target.hostname,
        headers: new Headers({ "content-range": `bytes ${start}-${last}/${total}`, "content-type": "audio/webm", "set-cookie": "cdn=1" }),
        body: bodyOf(Number(start), last)
      };
    },
    hasLoginCookie: async () => options.loggedIn ?? false,
    accountCookies: async () => { calls.cookieReads++; return [{ name: "SAPISID", value: COOKIE_VALUE }, { name: "SID", value: "sid-secret" }]; },
    accountUserAgent: () => "Mozilla/5.0 Electron-UA",
    writeLog: (level, message) => calls.logs.push(`${level} ${message}`),
    minter: { mint: async binding => { calls.minted.push(binding); return `pot-${binding}`; }, reset: () => { calls.minterReset = (calls.minterReset ?? 0) + 1; } },
    stallMs: options.stallMs ?? 2000,
    now: options.now
  };
  return { deps, calls, total };
}

const readAll = async stream => new Uint8Array(await new Response(stream).arrayBuffer());

test("lazy: requiring the registry or the provider loads no YouTube package; the first search does", async t => {
  const { createDefaultOnlineRegistry } = require("../../dist-electron/online/registry");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-yt-stream-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let built = 0;
  const registry = createDefaultOnlineRegistry({
    settingsFile: path.join(folder, "online-sources.json"),
    youtube: { hasLoginCookie: async () => false, openSearch: () => false },
    youtubeStream: () => { built++; return fakeDeps().deps; }
  });
  assert.deepEqual(registry.ids(), ["netease", "youtube", "youtube-stream", "qq", "kugou"]);
  const info = registry.list().find(item => item.id === "youtube-stream");
  assert.equal(info.enabled, false, "off until the user accepts the risk");
  assert.deepEqual(info.capabilities, YOUTUBE_STREAM_CAPABILITIES);
  assert.equal(info.capabilities.playback, "stream");
  assert.deepEqual([...info.capabilities.login], ["embedded-web"]);
  assert.throws(() => registry.provider("youtube-stream"), error => error.code === "DISABLED");
  assert.equal(registry.streamProvider("youtube-stream"), undefined);
  assert.equal(built, 0, "nothing of the source exists before it is turned on and used");
  const loaded = Object.keys(require.cache).filter(file => /[\\/](youtubei\.js|bgutils-js|googlevideo)[\\/]/.test(file));
  assert.deepEqual(loaded, []);

  const { deps, calls } = fakeDeps();
  const provider = createYouTubeStreamProvider(deps);
  assert.equal(calls.load, 0, "creating the provider loads nothing");
  await provider.account();
  assert.equal(calls.load, 0, "nor does reading the account");
  await provider.search("lofi", { limit: 30, offset: 0 });
  assert.equal(calls.load, 1);
  await provider.search("lofi", { limit: 30, offset: 0 });
  assert.equal(calls.load, 1, "loaded once");

  // The main process never imports the packages statically.
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(directory, entry.name)) : entry.name.endsWith(".ts") ? [path.join(directory, entry.name)] : []);
  for (const file of walk(path.join(root, "electron")))
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /^import (?!type )[^;]*from "(?:youtubei\.js|bgutils-js|googlevideo)|require\("(?:youtubei\.js|bgutils-js|googlevideo)/m, file);
  const host = fs.readFileSync(path.join(root, "electron/online/youtube/electronHost.ts"), "utf8");
  assert.match(host, /importEsm<YouTubeLibrary>\("youtubei\.js"\)/);
  assert.match(fs.readFileSync(path.join(root, "electron/online/esmImport.ts"), "utf8"), /new Function\("specifier", "return import\(specifier\)"\)/);
});

test("search: songs only, mapped without account data, continued by token for later offsets", async () => {
  const { deps, calls } = fakeDeps();
  const provider = createYouTubeStreamProvider(deps);
  const first = await provider.search("lofi", { limit: 1, offset: 0 });
  assert.deepEqual(first.items, [{
    provider: "youtube-stream", id: VIDEO, name: "Song", artist: "A / B", album: "Album",
    coverUrl: "https://lh3.googleusercontent.com/x=w544-h544-l90-rj", duration: 213
  }]);
  assert.equal(first.hasMore, true);
  assert.deepEqual(calls.executes[0], ["search", "lofi", { type: "song" }]);
  assert.equal(calls.create[0].retrieve_player, false);
  assert.equal(calls.create[0].cookie, undefined, "search is a guest's");
  const second = await provider.search("lofi", { limit: 1, offset: 1 });
  assert.deepEqual(second.items.map(song => song.id), ["a-b_c-d_e-f"]);
  assert.deepEqual(calls.executes.at(-1), ["/search", { continuation: "next-1", client: "YTMUSIC", parse: true }]);
  assert.equal(second.hasMore, false);
  assert.equal(calls.cookieReads, 0, "the account is not read for a search");
});

test("sign-out is the embedded browser's: its session is cleared through main; without that, none here", async () => {
  let signOuts = 0;
  const { deps } = fakeDeps({ loggedIn: true });
  const provider = createYouTubeStreamProvider({ ...deps, signOut: async () => { signOuts++; } });
  await provider.logout();
  assert.equal(signOuts, 1);
  await assert.rejects(createYouTubeStreamProvider(fakeDeps().deps).logout(), error => error.code === "UNSUPPORTED");
  // main: the view closes and the whole embedded session is cleared.
  const main = fs.readFileSync(path.join(root, "electron/onlineSources.ts"), "utf8");
  assert.match(main, /signOut: online\.signOut,/);
  const view = fs.readFileSync(path.join(root, "electron/onlineView.ts"), "utf8");
  assert.match(view, /signOut: async \(\) => \{\s*destroyOnlineView\(\);\s*watchOnlineSignIn\(\);\s*await session\.fromPartition\(ONLINE_PARTITION\)\.clearStorageData\(\);/);
  const host = fs.readFileSync(path.join(root, "electron/online/youtube/electronHost.ts"), "utf8");
  assert.match(host, /hasLoginCookie,\s*signOut,/);
});

test("library: read as the embedded tab's account; the cookie stays in main and only goes to YouTube", async () => {
  const signedIn = { responseContext: { serviceTrackingParams: [{ service: "GFEEDBACK", params: [{ key: "logged_in", value: "1" }] }] } };
  const card = (browseId, title, count) => ({ musicTwoRowItemRenderer: {
    navigationEndpoint: { browseEndpoint: { browseId } }, title: { runs: [{ text: title }] },
    subtitle: { runs: [{ text: "Playlist" }, { text: " • " }, { text: `${count} songs` }] },
    thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/a.jpg", width: 226 }] } } }
  } });
  const execute = async (endpoint, args, createOptions) => {
    assert.equal(createOptions.cookie, `SAPISID=${COOKIE_VALUE}; SID=sid-secret`);
    assert.equal(createOptions.user_agent, "Mozilla/5.0 Electron-UA", "the cookies' own browser");
    assert.equal(createOptions.retrieve_player, false, "the account never plays");
    if (args.browseId === "FEmusic_liked_playlists") return { data: { ...signedIn, contents: { gridRenderer: { items: [
      { musicTwoRowItemRenderer: { title: { runs: [{ text: "New playlist" }] } } },
      card("VLPLmine123", "Mine", "1,234"), card("VLLM", "Liked music", 87), card("MPREb_album", "An album", 3)
    ] } } } };
    if (args.browseId === "VLPLmine123") return { data: { ...signedIn, parsed: { contents_memo: { getType: type => type === "MusicPlaylistShelf"
      ? [{ contents: [{ id: VIDEO, title: "Row", artists: [{ name: "A" }] }, { type: "ContinuationItem", endpoint: { payload: { token: "rows-2" } } }] }] : [] } } } };
    if (args.continuation === "rows-2") return { data: { ...signedIn, parsed: { on_response_received_actions: [{ type: "AppendContinuationItemsAction", contents: [{ id: "a-b_c-d_e-f", title: "Row 2" }] }] } } };
    throw new Error(`unexpected ${JSON.stringify(args)}`);
  };
  const { deps, calls } = fakeDeps({ loggedIn: true, execute });
  const provider = createYouTubeStreamProvider(deps);
  assert.deepEqual(await provider.account(), { loggedIn: true, userId: "", nickname: "", avatarUrl: "" });
  const playlists = await provider.playlists();
  assert.deepEqual(playlists.map(item => [item.id, item.name, item.trackCount, item.liked]), [["LM", "Liked music", 87, true], ["PLmine123", "Mine", 1234, false]]);
  const tracks = await provider.playlistTracks("PLmine123", { limit: 50, offset: 0 });
  assert.deepEqual(tracks.items.map(song => song.id), [VIDEO, "a-b_c-d_e-f"], "the next page is fetched by its token");
  assert.equal(tracks.hasMore, false);
  for (const reply of [playlists, tracks, await provider.account()]) {
    const text = JSON.stringify(reply);
    assert.doesNotMatch(text, /sapisid-secret|sid-secret|SAPISID|Cookie/i, "nothing of the cookie reaches the renderer");
  }
  for (const line of calls.logs) assert.doesNotMatch(line, /secret/);
  await assert.rejects(provider.playlistTracks("PL/../x", { limit: 5, offset: 0 }), error => error.code === "INVALID_INPUT");

  // Not signed in in the tab, or YouTube answering as to a guest: LOGIN_REQUIRED.
  const out = createYouTubeStreamProvider(fakeDeps({ loggedIn: false }).deps);
  await assert.rejects(out.playlists(), error => error.code === "LOGIN_REQUIRED");
  const guest = createYouTubeStreamProvider(fakeDeps({ loggedIn: true, execute: async () => ({ data: { responseContext: { serviceTrackingParams: [{ service: "GFEEDBACK", params: [{ key: "logged_in", value: "0" }] }] } } }) }).deps);
  await assert.rejects(guest.playlists(), error => error.code === "LOGIN_REQUIRED");
});

test("playback: player code is evaluated in the sandbox, the PoToken goes with every piece, ranges map to 206/200/416", async () => {
  const { deps, calls, total } = fakeDeps();
  const provider = createYouTubeStreamProvider(deps);
  assert.deepEqual(await provider.prepareStream(VIDEO), { preview: false });
  assert.equal(calls.basicInfo, 1);
  // youtubei.js's evaluator was pointed at the sandbox before anything used it.
  const shim = (await deps.loadLibrary()).Platform.shim;
  assert.deepEqual(await shim.eval({ output: "return { n: 'x' };" }, { n: "y" }), { evaluated: true });
  assert.equal(calls.evaluated.at(-1), "(() => { return { n: 'x' };\n })()");
  assert.deepEqual(calls.create.find(options => options.retrieve_player), { retrieve_player: true, fetch: deps.apiFetch }, "the player session has no account");

  const whole = await provider.openStream(VIDEO, { method: "GET", range: "bytes=0-" });
  assert.equal(whole.status, 206);
  assert.equal(whole.headers["Content-Range"], `bytes 0-${total - 1}/${total}`);
  assert.equal(whole.headers["Content-Type"], "audio/webm");
  assert.equal(whole.headers["Content-Length"], String(total));
  const bytes = await readAll(whole.body);
  assert.equal(bytes.length, total);
  for (const index of [0, 1, 10 * MB - 1, 10 * MB, 20 * MB + 7, total - 1]) assert.equal(bytes[index], byteAt(index), String(index));
  assert.deepEqual(calls.fetches.map(fetch => fetch.headers.Range), [`bytes=0-${10 * MB - 1}`, `bytes=${10 * MB}-${20 * MB - 1}`, `bytes=${20 * MB}-${total - 1}`]);
  for (const { url } of calls.fetches) {
    const address = new URL(url);
    assert.equal(address.searchParams.get("pot"), `pot-${VIDEO}`);
    assert.match(address.hostname, /\.googlevideo\.com$/);
  }
  assert.equal(calls.basicInfo, 1, "the prepared plan is reused");

  calls.fetches.length = 0;
  const middle = await provider.openStream(VIDEO, { method: "GET", range: "bytes=1000-1999" });
  assert.equal(middle.status, 206);
  assert.equal((await readAll(middle.body)).length, 1000);
  assert.deepEqual(calls.fetches.map(fetch => fetch.headers.Range), ["bytes=1000-1999"]);

  const plain = await provider.openStream(VIDEO, { method: "GET", range: null });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["Content-Range"], undefined);
  await plain.body.cancel();

  calls.fetches.length = 0;
  const head = await provider.openStream(VIDEO, { method: "HEAD", range: null });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  const outside = await provider.openStream(VIDEO, { method: "GET", range: `bytes=${total}-` });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers["Content-Range"], `bytes */${total}`);
  assert.equal(calls.fetches.length, 0, "HEAD and 416 fetch nothing");
  await assert.rejects(provider.openStream("bad", { method: "GET", range: null }), error => error.code === "INVALID_INPUT");
  // No log line holds the signed address, its signature or the token.
  for (const line of calls.logs) assert.doesNotMatch(line, /videoplayback\?|SIGNED|pot-|sig=/, line);
  assert.ok(calls.logs.some(line => /YouTube stream dQw4w9WgXcQ: itag 251 audio\/webm 135 kbit\/s/.test(line)));
});

test("playback: a short answer continues where it stopped; a refused address is planned again once", async () => {
  const short = fakeDeps({ total: 3000, short: 700 });
  const provider = createYouTubeStreamProvider(short.deps);
  const answer = await provider.openStream(VIDEO, { method: "GET", range: "bytes=0-2999" });
  const bytes = await readAll(answer.body);
  assert.equal(bytes.length, 3000);
  assert.equal(bytes[2999], byteAt(2999));
  assert.deepEqual(short.calls.fetches.map(fetch => fetch.headers.Range), ["bytes=0-2999", "bytes=700-2999", "bytes=1400-2999", "bytes=2100-2999", "bytes=2800-2999"]);

  const stale = fakeDeps({ total: 3000, status: count => (count === 1 ? 403 : 206) });
  const again = createYouTubeStreamProvider(stale.deps);
  const replanned = await again.openStream(VIDEO, { method: "GET", range: "bytes=0-" });
  assert.equal(replanned.status, 206);
  assert.equal((await readAll(replanned.body)).length, 3000);
  assert.equal(stale.calls.basicInfo, 2, "planned again after the 403");
  assert.notEqual(new URL(stale.calls.fetches[0].url).hostname, new URL(stale.calls.fetches[1].url).hostname, "with the new address");
  assert.equal(stale.calls.minterReset, 1, "and a fresh BotGuard set-up");

  const refused = fakeDeps({ total: 3000, status: () => 403 });
  await assert.rejects(createYouTubeStreamProvider(refused.deps).openStream(VIDEO, { method: "GET", range: "bytes=0-" }), error => error.code === "UPSTREAM");
  assert.equal(refused.calls.basicInfo, 2, "one retry only");
});

test("playback: only googlevideo.com is fetched; refusals and YouTube's answers become stable codes", async () => {
  const offHost = fakeDeps({ basicInfo: () => ({ playability_status: { status: "OK" }, streaming_data: { adaptive_formats: [
    { ...audioFormat(251, 1), decipher: async () => "https://evil.example/videoplayback?sig=x" }] } }) });
  await assert.rejects(createYouTubeStreamProvider(offHost.deps).prepareStream(VIDEO), error => error.code === "UPSTREAM" && /unexpected host evil\.example/.test(error.message));
  assert.equal(offHost.calls.fetches.length, 0);

  const sabr = fakeDeps({ basicInfo: () => ({ playability_status: { status: "OK" }, streaming_data: { server_abr_streaming_url: "https://x.googlevideo.com/sabr", adaptive_formats: [
    { ...audioFormat(251, 1), url: undefined, decipher: async () => { throw new Error("not reached"); } }] } }) });
  await assert.rejects(createYouTubeStreamProvider(sabr.deps).prepareStream(VIDEO), error => error.code === "UNSUPPORTED" && /SABR/.test(error.message));

  for (const [playability, code] of [
    [{ status: "LOGIN_REQUIRED", reason: "Sign in to confirm you’re not a bot" }, "RATE_LIMITED"],
    [{ status: "UNPLAYABLE", reason: "The uploader has not made this video available in your country" }, "REGION_BLOCKED"],
    [{ status: "ERROR", reason: "Video unavailable" }, "UPSTREAM"]
  ]) {
    const refused = fakeDeps({ basicInfo: () => ({ playability_status: playability }) });
    await assert.rejects(createYouTubeStreamProvider(refused.deps).prepareStream(VIDEO), error => error.code === code, playability.status);
  }

  const missing = fakeDeps();
  missing.deps.loadLibrary = async () => { const error = new Error("Cannot find package 'youtubei.js'"); error.code = "ERR_MODULE_NOT_FOUND"; throw error; };
  await assert.rejects(createYouTubeStreamProvider(missing.deps).search("x", { limit: 5, offset: 0 }), error => error.code === "UNSUPPORTED");

  // The fetch the provider is given refuses other hosts at every hop (the Electron fetch checks redirects with it).
  const checked = [];
  const hops = fakeDeps({ total: 100 });
  const original = hops.deps.streamFetch;
  hops.deps.streamFetch = async (url, method, headers, options) => {
    for (const [host, protocol] of [["rr1---sn-abc.googlevideo.com", "https:"], ["rr1---sn-abc.googlevideo.com", "http:"], ["evil.example", "https:"], ["127.0.0.1", "https:"]])
      checked.push([host, protocol, options.allowHost(host, protocol)]);
    return original(url, method, headers, options);
  };
  await readAll((await createYouTubeStreamProvider(hops.deps).openStream(VIDEO, { method: "GET", range: null })).body);
  assert.deepEqual(checked.slice(0, 4).map(item => item[2]), [true, false, false, false]);
});

test("protocol: an openStream provider gets the validated range and its 206/200/416 answer goes back with CORS", async () => {
  const requests = [], logs = [];
  let answer = { status: 206, headers: { "Content-Type": "audio/webm", "Content-Range": "bytes 0-1/2", "Set-Cookie": "x=1" }, host: "rr1---sn-abc.googlevideo.com" };
  const provider = {
    id: "youtube-stream", capabilities: YOUTUBE_STREAM_CAPABILITIES, isValidMediaId: catalog.isYouTubeVideoId,
    account: async () => ({}),
    openStream: async (id, request) => {
      requests.push({ id, ...request });
      if (answer instanceof Error) throw answer;
      return { ...answer, body: request.method === "HEAD" ? null : new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([7, 8])); controller.close(); } }) };
    }
  };
  const cache = { get: async () => { throw new Error("an openStream provider never resolves a URL"); }, invalidate: () => {} };
  const handler = createOnlineStreamHandler({
    streamProvider: name => (name === "youtube-stream" ? provider : undefined), cache,
    fetchStream: async () => { throw new Error("nor is it proxied"); },
    writeLog: (level, message) => logs.push(`${level} ${message}`)
  });
  const url = `auralis-online://youtube-stream/${VIDEO}`;
  const target = parseOnlineStreamUrl(url);
  assert.deepEqual(target, { provider: "youtube-stream", id: VIDEO });
  const response = await handler(new Request(url, { headers: { Range: "bytes=0-", Cookie: "a=b", Origin: "app://x" } }), target);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("content-range"), "bytes 0-1/2");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([7, 8]));
  assert.deepEqual(requests[0], { id: VIDEO, method: "GET", range: "bytes=0-" });

  for (const [range, passed] of [["bytes=0-1,4-5", null], ["bytes=x", null], ["bytes=-500", "bytes=-500"], [undefined, null]]) {
    answer = { status: 200, headers: { "Content-Type": "audio/webm" } };
    const reply = await handler(new Request(url, { headers: range ? { Range: range } : {} }), target);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("accept-ranges"), "bytes");
    assert.equal(requests.at(-1).range, passed, String(range));
  }
  answer = { status: 416, headers: { "Content-Range": "bytes */2" } };
  assert.equal((await handler(new Request(url, { headers: { Range: "bytes=9-" } }), target)).status, 416);
  answer = { status: 200, headers: { "Content-Type": "audio/webm", "Content-Length": "2" } };
  const head = await handler(new Request(url, { method: "HEAD" }), target);
  assert.equal(head.status, 200);
  assert.equal(requests.at(-1).method, "HEAD");

  answer = Object.assign(new Error("audio answered 403 via https://rr1---sn-abc.googlevideo.com/videoplayback?sig=SECRET&pot=TOKEN"), { code: "UPSTREAM" });
  const failed = await handler(new Request(url), target);
  assert.equal(failed.status, 502);
  assert.equal(await failed.text(), "UPSTREAM");
  answer = Object.assign(new Error("Stream host refused: evil.example"), { code: "STREAM_HOST_REFUSED" });
  assert.equal(await (await handler(new Request(url), target)).text(), "STREAM_HOST_REFUSED");
  for (const line of logs) assert.doesNotMatch(line, /SECRET|TOKEN|sig=|pot=/, line);
  assert.equal((await handler(new Request(`auralis-online://youtube-stream/short`), { provider: "youtube-stream", id: "short" })).status, 400);
});

test("googlevideo addresses and tokens are redacted from log lines", () => {
  const line = redactOnlineCredentials("GET https://rr3---sn-a5mekn7s.googlevideo.com/videoplayback?expire=1&sig=SECRET&pot=TOKEN&n=abc failed; Cookie: SAPISID=s; SID=t");
  assert.doesNotMatch(line, /SECRET|TOKEN|SAPISID=s|SID=t/);
  assert.match(line, /rr3---sn-a5mekn7s\.googlevideo\.com\/videoplayback\?…/);

  // Every cookie accountCookieHeader may send, echoed without a "Cookie:" label, and PoTokens outside a URL.
  const names = ["SAPISID", "APISID", "HSID", "SID", "SSID", "LOGIN_INFO", "__Secure-1PSID", "__Secure-3PSID", "__Secure-1PAPISID", "__Secure-3PAPISID",
    "__Secure-1PSIDTS", "__Secure-3PSIDTS", "__Secure-1PSIDCC", "__Secure-3PSIDCC", "SIDCC", "VISITOR_INFO1_LIVE", "VISITOR_PRIVACY_METADATA", "YSC", "__Secure-ROLLOUT_TOKEN"];
  const echoed = redactOnlineCredentials(`session options: ${names.map((name, index) => `${name}=value${index}x`).join("; ")}`);
  assert.doesNotMatch(echoed, /value\d+x/, echoed);
  for (const name of names) assert.ok(echoed.includes(`${name}=[redacted]`), name);
  const tokens = redactOnlineCredentials('player request {"po_token":"MINTED1","poToken":"MINTED2"} pot=MINTED3 failed');
  assert.doesNotMatch(tokens, /MINTED/, tokens);
});

test("an unexpected TypeError is UPSTREAM; only a fetch that got no answer is NETWORK", async () => {
  for (const [thrown, code] of [
    [new TypeError("Cannot read properties of undefined (reading 'contents')"), "UPSTREAM"],
    [new TypeError("fetch failed"), "NETWORK"],
    [Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }), "NETWORK"],
    [new TypeError("net::ERR_PROXY_CONNECTION_FAILED"), "NETWORK"],
    [new Error("net::ERR_CONNECTION_RESET"), "NETWORK"]
  ]) {
    const planned = fakeDeps({ basicInfo: () => { throw thrown; } });
    await assert.rejects(createYouTubeStreamProvider(planned.deps).prepareStream(VIDEO), error => error.code === code, `${thrown.message} (prepare)`);
    const searched = fakeDeps({ search: () => { throw thrown; } });
    await assert.rejects(createYouTubeStreamProvider(searched.deps).search("x", { limit: 5, offset: 0 }), error => error.code === code, `${thrown.message} (search)`);
  }
});

test("the registry and the IPC treat it as a stream source with its own playlist ids and prepare path", async t => {
  const { createDefaultOnlineRegistry } = require("../../dist-electron/online/registry");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-yt-stream-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const fake = fakeDeps({ total: 100 });
  const registry = createDefaultOnlineRegistry({
    settingsFile: path.join(folder, "online-sources.json"),
    youtube: { hasLoginCookie: async () => false, openSearch: () => false },
    youtubeStream: () => fake.deps
  });
  registry.setEnabled("youtube-stream", true);
  assert.equal(registry.opensStreams("youtube-stream"), true);
  assert.equal(registry.opensStreams("netease"), false);
  assert.equal(registry.isValidPlaylistId("youtube-stream", "PLabc"), true);
  assert.equal(registry.isValidPlaylistId("youtube-stream", VIDEO), true);
  assert.equal(registry.isValidPlaylistId("youtube-stream", "PL/x"), false);
  assert.equal(registry.isValidMediaId("youtube-stream", "PLabc"), false, "a playlist id is not a track id");
  assert.deepEqual(await registry.prepareStream("youtube-stream", VIDEO), { preview: false });
  await assert.rejects(registry.prepareStream("youtube-stream", "x"), error => error.code === "INVALID_INPUT");
  await assert.rejects(registry.startLogin("youtube-stream", "embedded-web"), error => error.code === "UNSUPPORTED");
  const ipc = fs.readFileSync(path.join(root, "electron/ipc/onlineSourceIpc.ts"), "utf8");
  assert.match(ipc, /registry\.playlistTracks\(source, playlistId\(source, id\), parsePage\(page, 50\)\)/);
  assert.match(ipc, /registry\.opensStreams\(source\) \? await registry\.prepareStream\(source, track\) : await streamCache\.get\(source, track\)/);
  await registry.dispose();
  assert.equal(fake.calls.sandboxDestroyed, true, "disposing the source closes its sandbox page");
});

test("main wires the source lazily and the sandbox page is locked down", () => {
  const main = fs.readFileSync(path.join(root, "electron/onlineSources.ts"), "utf8");
  assert.match(fs.readFileSync(path.join(root, "electron/main.ts"), "utf8"), /app\.on\("will-quit", \(\) => \{[\s\S]*?\n  onlineSources\?\.dispose\(\);[\s\S]*?\n\}\);/);
  assert.match(main, /youtubeStream: \(\) => \{\s*youtubeStreamHost \?\?= createYouTubeStreamHost\(/);
  assert.match(main, /dispose: \(\) => youtubeStreamHost\?\.dispose\(\)/);
  const host = fs.readFileSync(path.join(root, "electron/online/youtube/electronHost.ts"), "utf8");
  for (const pattern of [
    /show: false/, /sandbox: true/, /contextIsolation: true/, /nodeIntegration: false/, /partition: SANDBOX_PARTITION/,
    /const SANDBOX_PARTITION = "auralis-youtube-sandbox";/, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/, /"will-navigate", event => event\.preventDefault\(\)/,
    // The session lock-down and the audio fetch are electronNet.ts's, tested with fakes below.
    /createSandboxSetup\(\(\) => session\.fromPartition\(SANDBOX_PARTITION, \{ cache: false \}\)\)/, /await configureSandbox\(\);/,
    /createElectronStreamFetch\(options => net\.request\(options\), networkSession\)/, /credentials: "omit"/
  ]) assert.match(host, pattern, String(pattern));
  assert.doesNotMatch(host, /^\s*preload\s*:/m, "the sandbox page has no preload");
  assert.doesNotMatch(host, /persist:auralis-youtube/, "its partitions are in memory only");
});

/* ---------- electronNet.ts: Electron's objects faked ---------- */

const electronNet = require("../../dist-electron/online/youtube/electronNet");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");

/** net.request as a script: answer each request with these redirects, then a 206 (or nothing, to time out). */
function fakeNet(redirects, { answer = true } = {}) {
  const requests = [];
  const makeRequest = options => {
    const request = new EventEmitter();
    let hop = 0;
    const step = () => setImmediate(() => {
      if (request.aborted) return;
      if (hop < redirects.length) { request.emit("redirect", 302, "GET", redirects[hop++], {}); return; }
      if (!answer) return;
      const response = Readable.from([Buffer.from("audio")]);
      Object.assign(response, { statusCode: 206, statusMessage: "Partial Content", headers: { "content-range": "bytes 0-4/5", "content-type": ["audio/webm"] } });
      request.emit("response", response);
    });
    Object.assign(request, {
      options, headers: {}, aborted: false, followed: 0,
      setHeader: (name, value) => { request.headers[name] = value; },
      abort: () => { request.aborted = true; },
      followRedirect: () => { request.followed++; step(); },
      end: () => step()
    });
    requests.push(request);
    return request;
  };
  return { makeRequest, requests };
}
const AUDIO = "https://rr1---sn-abc.googlevideo.com/videoplayback?sig=x";
const audioOnly = { allowHost: (host, protocol) => protocol === "https:" && network.isGoogleVideoHost(host) };
const fakeSession = { name: "network-session" };

test("electron stream fetch: every redirect hop is checked before it is followed", async () => {
  const followed = fakeNet(["https://redirector.googlevideo.com/x", "https://rr9---sn-xyz.googlevideo.com/videoplayback"]);
  const fetchVia = electronNet.createElectronStreamFetch(followed.makeRequest, () => fakeSession);
  const answer = await fetchVia(AUDIO, "GET", { Range: "bytes=0-4" }, audioOnly);
  assert.equal(answer.status, 206);
  assert.equal(answer.host, "rr9---sn-xyz.googlevideo.com", "the host that answered");
  assert.equal(answer.headers.get("content-type"), "audio/webm");
  assert.equal(new TextDecoder().decode(await readAll(answer.body)), "audio");
  const [request] = followed.requests;
  assert.equal(request.followed, 2);
  assert.deepEqual(request.headers, { Range: "bytes=0-4" });
  assert.equal(request.options.redirect, "manual", "Chromium waits for followRedirect()");
  assert.equal(request.options.credentials, "omit");
  assert.equal(request.options.useSessionCookies, false);
  assert.equal(request.options.session, fakeSession);

  for (const target of ["https://evil.example/a", "https://127.0.0.1/a", "https://192.168.1.1/a", "http://rr1---sn-abc.googlevideo.com/a", "https://googlevideo.com.evil.example/"]) {
    const refused = fakeNet(["https://redirector.googlevideo.com/x", target]);
    await assert.rejects(electronNet.createElectronStreamFetch(refused.makeRequest, () => fakeSession)(AUDIO, "GET", {}, audioOnly),
      error => error.code === "STREAM_HOST_REFUSED", target);
    assert.equal(refused.requests[0].followed, 1, `${target}: not followed`);
    assert.equal(refused.requests[0].aborted, true, `${target}: the request is ended`);
  }

  const looping = fakeNet(Array.from({ length: 6 }, (_, index) => `https://rr${index}---sn-a.googlevideo.com/x`));
  await assert.rejects(electronNet.createElectronStreamFetch(looping.makeRequest, () => fakeSession)(AUDIO, "GET", {}, audioOnly), /too many/);
  assert.equal(looping.requests[0].followed, electronNet.MAX_STREAM_REDIRECTS);
  assert.equal(looping.requests[0].aborted, true);

  const first = fakeNet([]);
  await assert.rejects(electronNet.createElectronStreamFetch(first.makeRequest, () => fakeSession)("https://evil.example/", "GET", {}, audioOnly), error => error.code === "STREAM_HOST_REFUSED");
  assert.equal(first.requests.length, 0, "a refused first address is never requested");
});

test("electron stream fetch: a silent server times out and a cancelled body ends the request", async () => {
  const silent = fakeNet([], { answer: false });
  await assert.rejects(electronNet.createElectronStreamFetch(silent.makeRequest, () => fakeSession, 20)(AUDIO, "GET", {}, audioOnly), /timed out/);
  assert.equal(silent.requests[0].aborted, true);

  const answered = fakeNet([]);
  const answer = await electronNet.createElectronStreamFetch(answered.makeRequest, () => fakeSession)(AUDIO, "GET", {}, audioOnly);
  assert.equal(answered.requests[0].aborted, false);
  await answer.body.cancel();
  assert.equal(answered.requests[0].aborted, true, "a seek stops the download upstream");
});

test("sandbox session lock-down: answered locally, permissions refused, and a failed set-up is tried again", async () => {
  const session = {
    handled: new Map(), proxies: [], events: [], failProxy: 1,
    protocol: {
      isProtocolHandled: scheme => session.handled.has(scheme),
      handle: (scheme, handler) => { if (session.handled.has(scheme)) throw new Error(`${scheme} is already handled`); session.handled.set(scheme, handler); }
    },
    webRequest: { onBeforeRequest: (filter, listener) => { session.sockets = { filter, listener }; } },
    setPermissionRequestHandler: handler => { session.permission = handler; },
    setPermissionCheckHandler: handler => { session.check = handler; },
    setDevicePermissionHandler: handler => { session.device = handler; },
    on: (name, listener) => session.events.push([name, listener]),
    setProxy: async config => { session.proxies.push(config); if (session.failProxy-- > 0) throw new Error("setProxy failed"); }
  };
  const setUp = electronNet.createSandboxSetup(() => session);
  await assert.rejects(setUp(), /setProxy failed/);
  await setUp();
  await setUp();
  assert.equal(session.proxies.length, 2, "retried once after the failure, then kept");
  assert.deepEqual(session.proxies[1], { proxyRules: "socks5://127.0.0.1:1", proxyBypassRules: "<-loopback>" });
  assert.deepEqual([...session.handled.keys()], ["https", "http"], "handlers installed once, not again on the retry");
  assert.deepEqual(session.events.map(([name]) => name), ["will-download"]);

  const handler = session.handled.get("https");
  const page = await handler(new Request(electronNet.SANDBOX_ORIGIN));
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  for (const url of ["https://www.youtube.com/s/player/x/base.js", "https://www.google.com/js/th/x.js", "https://evil.example/"])
    assert.equal((await handler(new Request(url))).status, 403, url);
  assert.equal((await session.handled.get("http")(new Request("http://www.youtube.com/"))).status, 403);
  assert.deepEqual(session.sockets.filter.urls, ["ws://*/*", "wss://*/*"]);
  let cancelled; session.sockets.listener({}, answer => { cancelled = answer.cancel; });
  assert.equal(cancelled, true);
  let granted; session.permission(null, "media", value => { granted = value; });
  assert.equal(granted, false);
  assert.equal(session.check(), false);
  assert.equal(session.device(), false);
  let prevented = false; session.events[0][1]({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true, "no downloads");
});

/* ---------- review fixes in the provider ---------- */

test("playback: a re-plan keeps the file the element started with, or fails instead of switching", async () => {
  const total = 3000;
  const format = (itag, bitrate, planNumber) => ({
    ...audioFormat(itag, bitrate), content_length: total,
    decipher: async () => `https://rr${planNumber}---sn-abc.googlevideo.com/videoplayback?itag=${itag}&expire=9999999999`
  });
  const offers = {
    1: [251], // the element starts on Opus
    2: [140, 251], // AAC would win a fresh pick (higher bitrate below); the pinned 251 is kept
    3: [140], // 251 gone: fail rather than splice MP4 into WebM
    4: [140] // the reload starts over
  };
  const fake = fakeDeps({
    total,
    basicInfo: (_videoId, planNumber) => ({
      playability_status: { status: "OK" },
      streaming_data: { adaptive_formats: offers[planNumber].map(itag => format(itag, itag === 140 ? 300_000 : 135_000, planNumber)) }
    }),
    status: count => (count === 2 || count === 4 ? 403 : 206)
  });
  const provider = createYouTubeStreamProvider(fake.deps);
  const first = await provider.openStream(VIDEO, { method: "GET", range: "bytes=0-99" });
  assert.equal(first.headers["Content-Type"], "audio/webm");
  await readAll(first.body);

  const replanned = await provider.openStream(VIDEO, { method: "GET", range: "bytes=100-199" });
  assert.equal(fake.calls.basicInfo, 2, "the 403 planned again");
  assert.equal(replanned.headers["Content-Type"], "audio/webm");
  assert.equal(replanned.headers["Content-Range"], `bytes 100-199/${total}`);
  assert.match(fake.calls.fetches.at(-1).url, /itag=251/, "the same file from the new answer");
  await readAll(replanned.body);

  await assert.rejects(provider.openStream(VIDEO, { method: "GET", range: "bytes=200-299" }),
    error => error.code === "UPSTREAM" && /no longer offers the file this track started with \(itag 251/.test(error.message));
  assert.equal(fake.calls.fetches.filter(fetch => /itag=140/.test(fetch.url)).length, 0, "no MP4 byte was served to the WebM element");

  const reloaded = await provider.openStream(VIDEO, { method: "GET", range: "bytes=0-" });
  assert.equal(reloaded.headers["Content-Type"], "audio/mp4", "after the failure the track starts over on what YouTube offers now");
  await readAll(reloaded.body);
});

test("playback: a fresh prepare lets YouTube choose again once the old plan is gone", async () => {
  let now = 1_000_000;
  const offers = { 1: [251], 2: [140] };
  const fake = fakeDeps({
    total: 100, now: () => now,
    basicInfo: (_videoId, planNumber) => ({
      playability_status: { status: "OK" },
      streaming_data: { adaptive_formats: offers[planNumber].map(itag => ({ ...audioFormat(itag, 1), content_length: 100,
        decipher: async () => `https://rr1---sn-abc.googlevideo.com/videoplayback?itag=${itag}` })) }
    })
  });
  const provider = createYouTubeStreamProvider(fake.deps);
  await provider.prepareStream(VIDEO);
  now += 31 * 60_000; // the plan expired
  await provider.prepareStream(VIDEO);
  const answer = await provider.openStream(VIDEO, { method: "GET", range: null });
  assert.equal(answer.headers["Content-Type"], "audio/mp4");
  await answer.body.cancel();
});

test("paging: every read renews a list, so slow paging never restarts it; an idle one is read again", async () => {
  let now = 0;
  const { deps, calls } = fakeDeps({ now: () => now });
  const provider = createYouTubeStreamProvider(deps);
  const searches = () => calls.executes.filter(call => call[0] === "search").length;
  await provider.search("lofi", { limit: 1, offset: 0 });
  now += 10 * 60_000;
  assert.deepEqual((await provider.search("lofi", { limit: 1, offset: 1 })).items.map(song => song.id), ["a-b_c-d_e-f"]);
  now += 10 * 60_000;
  await provider.search("lofi", { limit: 1, offset: 1 });
  assert.equal(searches(), 1, "20 minutes in, but never idle for 15: still the same list");
  now += 16 * 60_000;
  await provider.search("lofi", { limit: 1, offset: 1 });
  assert.equal(searches(), 2, "idle past the limit: read again from the start");
});

/** A body that sends nothing until it is cancelled. */
const silentBody = onCancel => new ReadableStream({ pull: () => new Promise(() => {}), cancel: () => { onCancel(); } });

test("playback: a seek during a piece's request or before its first byte ends it quietly", async () => {
  // (1) Cancelled while the second piece's headers are on their way.
  const waiting = fakeDeps({ total: 3000, short: 700 });
  let release, secondCancelled = false, count = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const original = waiting.deps.streamFetch;
  waiting.deps.streamFetch = async (...args) => {
    const call = ++count;
    if (call === 2) await gate;
    const answer = await original(...args);
    if (call === 2) {
      const reader = answer.body.getReader();
      answer.body = new ReadableStream({
        pull: async controller => { const { done, value } = await reader.read(); if (done) controller.close(); else controller.enqueue(value); },
        cancel: reason => { secondCancelled = true; return reader.cancel(reason); }
      });
    }
    return answer;
  };
  const opened = await createYouTubeStreamProvider(waiting.deps).openStream(VIDEO, { method: "GET", range: "bytes=0-2999" });
  const reader = opened.body.getReader();
  assert.equal((await reader.read()).value.byteLength, 700);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(count, 2, "the next piece is being asked for");
  await reader.cancel();
  release();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(secondCancelled, true, "the piece that arrived after the seek is cancelled at once");
  assert.equal(waiting.calls.fetches.length, 2);
  assert.deepEqual(waiting.calls.logs.filter(line => line.startsWith("ERROR")), []);

  // (2) Cancelled while the second piece's first chunk is awaited.
  const stalled = fakeDeps({ total: 3000, short: 700 });
  let stalledCancelled = false, calls = 0;
  const plain = stalled.deps.streamFetch;
  stalled.deps.streamFetch = async (...args) => {
    const answer = await plain(...args);
    if (++calls === 2) answer.body = silentBody(() => { stalledCancelled = true; });
    return answer;
  };
  const second = await createYouTubeStreamProvider(stalled.deps).openStream(VIDEO, { method: "GET", range: "bytes=0-2999" });
  const secondReader = second.body.getReader();
  await secondReader.read();
  await new Promise(resolve => setTimeout(resolve, 10));
  await secondReader.cancel();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(stalledCancelled, true);
  assert.deepEqual(stalled.calls.logs.filter(line => line.startsWith("ERROR")), [], "not reported as a piece that sent nothing");
});

test("switching the source off disposes it: the sandbox page closes; switched on, it is built again", async t => {
  const { createDefaultOnlineRegistry } = require("../../dist-electron/online/registry");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-yt-stream-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const built = [];
  const registry = createDefaultOnlineRegistry({
    settingsFile: path.join(folder, "online-sources.json"),
    youtube: { hasLoginCookie: async () => false, openSearch: () => false },
    youtubeStream: () => { const fake = fakeDeps({ total: 100 }); built.push(fake); return fake.deps; }
  });
  registry.setEnabled("youtube-stream", true);
  await registry.prepareStream("youtube-stream", VIDEO);
  assert.equal(built.length, 1);
  registry.setEnabled("youtube-stream", false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(built[0].calls.sandboxDestroyed, true, "no YouTube code keeps running after consent is withdrawn");
  assert.equal(registry.streamProvider("youtube-stream"), undefined);
  registry.setEnabled("youtube-stream", true);
  await registry.prepareStream("youtube-stream", VIDEO);
  assert.equal(built.length, 2, "a new instance, not the disposed one");
  await registry.dispose();
});
