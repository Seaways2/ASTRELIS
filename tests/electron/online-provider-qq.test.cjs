// QQ Music through @yakult-green-tea/qq-music-api's serverless entry: the
// provider is driven with a fake handleRequest (answers shaped like the real
// ones seen on 2026-12-04), so these tests catch our own mapping and session
// mistakes, not upstream changes. The first test loads the real package.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { mainProcessModules } = require("../helpers/mainProcessSource.cjs");

const root = path.join(__dirname, "../..");
const { createQqProvider, validateQqSession, createQqSecret, QQ_REFRESH_LEAD_MS } = require("../../dist-electron/online/providers/qq");
const loader = require("../../dist-electron/online/qq/loader");
const normalize = require("../../dist-electron/online/qq/normalize");

const MID = "0039MnYb0qxYhV";
const MEDIA = "003Qui1q2u1Zho";
const SECRET = "s".repeat(43);
const token = n => `qq1.a.kid0.ivivivivivivivivi.${String(n).padStart(24, "c")}`;
const QR_KEY = "qq1.q.kid0.ivivivivivivivivi.qqqqqqqqqqqqqqqqqqqqqqqq";
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

// One search row as /search answered it on 2026-12-04 (trimmed; the lyric text and CDN hint are upstream noise).
const searchRow = (mid = MID, extra = {}) => ({
  act: 3, action: { alert: 0, msgpay: 0 }, album: { id: 8220, mid: "000MkMni19ClKG", name: "叶惠美", title: "叶惠美" },
  content: "晴天 - 周杰伦\\n故事的小黄花…", file: { media_mid: MEDIA, size_128mp3: 4317292, size_320mp3: 10792943, size_flac: 55397039, size_try: 960887 },
  href3: "http://stream10.qqmusic.qq.com/30097773.mp3", id: 97773, interval: 269, mid, name: "晴天",
  pay: { pay_play: 0 }, singer: [{ id: 4558, mid: "0025NhlN2yWrP4", name: "周杰伦" }], title: "晴天", ...extra
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(routes = {}, options = {}) {
  const calls = [];
  let stored = options.stored === undefined ? { secret: SECRET } : options.stored;
  const saves = [];
  let now = options.now ?? 1_000_000_000;
  const logs = [];
  const timers = [];
  const handle = async (request, env) => {
    const url = new URL(request.url);
    const call = { path: url.pathname, query: Object.fromEntries(url.searchParams), method: request.method, token: request.headers.get("x-qq-session"), secret: env?.QQ_SESSION_SECRET, url: request.url };
    calls.push(call);
    const route = Object.keys(routes).find(key => key === url.pathname || (key.endsWith("/*") && url.pathname.startsWith(key.slice(0, -1))));
    if (!route) return json({ code: 501, message: "not faked" }, 501);
    const answer = await routes[route](call, calls);
    return answer instanceof Response ? answer : json(answer);
  };
  const provider = createQqProvider({
    loadApi: () => handle,
    session: {
      load: () => stored && { ...stored },
      save: value => { stored = { ...value }; saves.push({ ...value }); return true; },
      clear: () => { stored = null; }
    },
    writeLog: (level, message) => logs.push(`${level} ${message}`),
    now: () => now,
    schedule: (run, delay) => { const entry = { run, delay, cancelled: false, cancel() { this.cancelled = true; } }; timers.push(entry); return entry; }
  });
  return { provider, calls, logs, saves, timers, stored: () => stored, advance: ms => { now += ms; }, now: () => now };
}
const signedIn = (extra = {}) => ({ secret: SECRET, token: token(1), expiresAt: 1_000_000_000 + 3 * DAY, signedInAt: 1_000_000_000 - DAY, ...extra });

test("loading the real package: only the serverless entry, no port, no Koa, process.env untouched, its logger quiet", async t => {
  const net = require("node:net");
  const listen = net.Server.prototype.listen;
  const listened = [];
  net.Server.prototype.listen = function (...args) { listened.push(args.map(String).join(",")); throw new Error("the QQ Music library tried to open a port"); };
  t.after(() => { net.Server.prototype.listen = listen; });
  const before = JSON.stringify(process.env);
  const lines = [];
  const handle = loader.loadQqApi((level, message) => lines.push(`${level} ${message}`));
  assert.equal(typeof handle, "function");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(listened, []);
  assert.equal(JSON.stringify(process.env), before, "loading reads no configuration into process.env");
  const files = Object.keys(require.cache);
  const packageFiles = files.filter(file => /qq-music-api[\\/]/.test(file));
  assert.ok(packageFiles.some(file => /dist[\\/]src[\\/]serverless[\\/]index\.js$/.test(file)), "the serverless entry is what loaded");
  assert.equal(packageFiles.some(file => /qq-music-api[\\/]dist[\\/]src[\\/]app\.js$/.test(file)), false, "the package root (app.listen) is never required");
  assert.equal(files.some(file => /[\\/]node_modules[\\/](koa|koa-router|koa-bodyparser|koa-static|ws)[\\/]/.test(file)), false, "no Koa, no WebSocket server");
  assert.equal(loader.loadQqApi(), handle, "loaded once");

  // Its logger: info/debug dropped, warnings reach the app log as an event name only.
  const logger = require.cache[path.join(path.dirname(packageFiles.find(file => /serverless[\\/]index\.js$/.test(file))), "..", "util", "logger.js")].exports.logger;
  const original = console.log;
  const printed = [];
  console.log = (...args) => printed.push(args);
  try {
    logger.info("service.requesting", { songmid: "x" });
    logger.warn("qq-auth.paging-stopped", { musickey: "should-not-appear" });
    logger.warn({ not: "an event name" });
  } finally { console.log = original; }
  assert.deepEqual(printed, []);
  assert.deepEqual(lines, ["INFO QQ Music library: qq-auth.paging-stopped"]);

  // A catalog route without a secret works; without network it fails as a stable code, not a throw.
  const answer = await loader.callQq(handle, { path: "/login/qr/key", query: { channel: "wechat" } }).catch(error => error);
  assert.equal(answer.code, "UNSUPPORTED", "login routes answer 501 without QQ_SESSION_SECRET");
});

test("the QQ source code never requires the package root, opens no port and keeps the secret out of process.env", () => {
  const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
  for (const file of [...walk(path.join(root, "electron/online")), ...mainProcessModules.map(file => path.join(root, file))].filter(file => file.endsWith(".ts"))) {
    const source = strip(fs.readFileSync(file, "utf8"));
    for (const match of source.matchAll(/["'](@yakult-green-tea\/qq-music-api[^"']*)["']/g))
      assert.equal(match[1], "@yakult-green-tea/qq-music-api/serverless", `${path.relative(root, file)} names ${match[1]}`);
    assert.doesNotMatch(source, /process\.env\.QQ_|process\.env\[["']QQ_/, path.relative(root, file));
  }
  for (const file of ["electron/online/providers/qq.ts", "electron/online/qq/loader.ts", "electron/online/qq/normalize.ts"]) {
    const source = strip(fs.readFileSync(path.join(root, file), "utf8"));
    assert.doesNotMatch(source, /createServer|\.listen\(|app\.js/, file);
    assert.doesNotMatch(source, /[?&](cookie|token|x-qq-session)=/i, `${file}: no credential in an address`);
  }
  const provider = fs.readFileSync(path.join(root, "electron/online/providers/qq.ts"), "utf8");
  assert.match(provider, /if \(!ROUTES\.has\(route\)\) throw/);
  const main = fs.readFileSync(path.join(root, "electron/onlineSources.ts"), "utf8");
  assert.match(main, /"online-sessions", "qq\.bin"/, "the session file is the encrypted one in userData");
  assert.match(main, /validateQqSession/);
});

test("callQq: secret per call in env, token in a header, a timeout and a size cap", async () => {
  const seen = [];
  const handle = async (request, env) => { seen.push({ url: request.url, header: request.headers.get("x-qq-session"), env, method: request.method }); return json({ code: 200 }); };
  await loader.callQq(handle, { path: "/user/detail", token: token(1), secret: SECRET, query: { a: "1", skip: undefined } });
  assert.deepEqual(seen[0], { url: "https://qq.invalid/user/detail?a=1", header: token(1), env: { QQ_SESSION_SECRET: SECRET }, method: "GET" });
  assert.doesNotMatch(seen[0].url, /qq1\./, "the token is never in the address");
  await assert.rejects(loader.callQq(handle, { path: "//evil.example/x" }), error => error.code === "INVALID_INPUT");
  await assert.rejects(loader.callQq(handle, { path: "/a/../b" }), error => error.code === "INVALID_INPUT");
  const slow = () => new Promise(() => {});
  await assert.rejects(loader.callQq(slow, { path: "/search", timeoutMs: 20 }), error => error.code === "NETWORK");
  const huge = async () => new Response("x".repeat(10), { headers: { "content-length": String(loader.QQ_MAX_ANSWER_BYTES + 1) } });
  await assert.rejects(loader.callQq(huge, { path: "/search" }), error => error.code === "UPSTREAM" && /too large/.test(error.message));
  await assert.rejects(loader.callQq(async () => new Response("<html>"), { path: "/search" }), error => error.code === "UPSTREAM");
  await assert.rejects(loader.callQq(async () => { throw new Error(`boom ${token(1)}`); }, { path: "/search" }), error => error.code === "UPSTREAM" && !error.message.includes("qq1."));
});

test("the package's failures become stable codes, with only the route, status, key and number in the detail", () => {
  const cases = [
    [401, { code: 401, message: "Login required" }, "LOGIN_REQUIRED"],
    [429, { code: 429, kind: "rate-limited", errorKey: "upstream.rate-limited" }, "RATE_LIMITED"],
    [502, { code: 502, kind: "device-limit", errorKey: "auth.device-limit" }, "DEVICE_VERIFY"],
    [200, { code: 800, message: "QR login failed", failureHint: { key: "login.device-limit" } }, "DEVICE_VERIFY"],
    [502, { code: 502, upstreamCode: 20279 }, "DEVICE_VERIFY"],
    [200, { code: 800, failureHint: { key: "login.rate-limited" } }, "RATE_LIMITED"],
    [400, { code: 400, kind: "input", errorKey: "input.invalid" }, "INVALID_INPUT"],
    [501, { code: 501, message: "QQ_SESSION_SECRET is not set" }, "UNSUPPORTED"],
    [502, { code: 502, kind: "network", errorKey: "network.timeout" }, "NETWORK"],
    [500, { error: "get-music-play failed (HTTP 200, global=0, code=104003)" }, "UPSTREAM"],
    [422, { code: 422, errorKey: "resource.not-found" }, "UPSTREAM"]
  ];
  for (const [status, body, expected] of cases) assert.equal(loader.qqFailure("/x", status, body).code, expected, JSON.stringify(body));
  const detail = loader.qqFailure("/user/detail", 500, { error: "get-login-user failed (HTTP 200, global=0, code=1000)", cookie: `qqmusic_session=${token(1)}` }).message;
  assert.equal(detail, "QQ /user/detail: HTTP 500 code=1000");
});

test("the session secret is made once, saved encrypted with the session, and reused by every later instance", async () => {
  const first = setup({ "/search": () => ({ code: 200, items: [], more: false }) }, { stored: null });
  await first.provider.search("x", { limit: 10, offset: 0 });
  await first.provider.search("y", { limit: 10, offset: 0 });
  assert.equal(first.saves.length, 1, "saved once");
  const secret = first.stored().secret;
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(first.calls.every(call => call.secret === secret), "every call carries the same secret, in env");
  const second = setup({ "/search": () => ({ code: 200, items: [], more: false }) }, { stored: first.stored() });
  await second.provider.search("x", { limit: 10, offset: 0 });
  assert.equal(second.calls[0].secret, secret, "the next launch is the same device");
  assert.equal(second.saves.length, 0);
  assert.notEqual(createQqSecret(), createQqSecret());

  assert.deepEqual(validateQqSession({ secret: SECRET, token: token(1), expiresAt: 5, signedInAt: 4, evil: "x" }), { secret: SECRET, token: token(1), expiresAt: 5, signedInAt: 4 });
  assert.deepEqual(validateQqSession({ secret: SECRET, token: "not a token", expiresAt: 5 }), { secret: SECRET }, "a damaged token is dropped, the secret kept");
  for (const raw of [null, [], { token: token(1) }, { secret: "short" }, { secret: 5 }]) assert.equal(validateQqSession(raw), null, JSON.stringify(raw));
});

test("QR login: WeChat and mobile QQ channels, the states map, and only a well-formed token signs in", async () => {
  const states = [{ code: 801 }, { code: 802 }, { code: 800, message: "QR code expired" },
    { code: 800, message: "QR login failed", failureReason: "upstream-business", primaryFailure: { upstreamCode: 20279 }, failureHint: { key: "login.device-limit" } },
    { code: 800, message: "QR login failed", failureReason: "unexpected-error" }, { code: 503 }];
  const { provider, calls } = setup({
    "/login/qr/key": () => ({ code: 200, data: { unikey: QR_KEY } }),
    "/login/qr/create": () => ({ code: 200, data: { qrimg: "data:image/jpeg;base64,/9j/AAAA" } }),
    "/login/qr/check": () => states.shift()
  });
  const started = await provider.startQrLogin("qr-wechat");
  assert.deepEqual(started, { key: QR_KEY, method: "qr-wechat", qrImage: "data:image/jpeg;base64,/9j/AAAA", expiresAt: 1_000_000_000 + 3 * 60_000 });
  assert.equal(calls[0].query.channel, "wechat");
  assert.equal(calls[1].query.key, QR_KEY);
  await provider.startQrLogin("qr-qq");
  assert.equal(calls[2].query.channel, "qq");
  await assert.rejects(provider.startQrLogin("qr"), error => error.code === "UNSUPPORTED");
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "waiting" });
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "scanned" });
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "expired" });
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "failed", message: "DEVICE_VERIFY" }, "QQ's device limit (20279) says so");
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "failed" });
  assert.deepEqual(await provider.pollQrLogin(QR_KEY), { state: "failed", message: "UPSTREAM" });
  assert.deepEqual(await provider.pollQrLogin("not-a-key"), { state: "expired" });
  assert.ok(calls.every(call => call.token === null), "no session header before a sign-in");

  const images = setup({ "/login/qr/key": () => ({ code: 200, data: { unikey: QR_KEY } }), "/login/qr/create": () => ({ code: 200, data: { qrimg: "https://evil.example/qr.png" } }) });
  await assert.rejects(images.provider.startQrLogin("qr-wechat"), error => error.code === "UPSTREAM", "only an inline image");
  const noSecret = setup({ "/login/qr/key": () => json({ code: 501, message: "QQ_SESSION_SECRET is not set" }, 501) });
  await assert.rejects(noSecret.provider.startQrLogin("qr-wechat"), error => error.code === "UNSUPPORTED");
});

test("a confirmed scan stores the token, answers at once, learns its expiry, and nothing credential-like reaches the renderer", async () => {
  let refreshed;
  const { provider, calls, stored } = setup({
    "/login/qr/check": () => ({ code: 803, message: "Authorization login successful", cookie: `qqmusic_session=${token(7)}` }),
    // Slow on purpose: the confirmation must not wait for it (the registry gives the whole poll 20 s).
    "/login/refresh": call => new Promise(resolve => { refreshed = () => resolve({ code: 200, data: { token: call.token, expiresAt: 1_000_000_000 + 3 * DAY, rotated: false } }); }),
    "/user/detail": () => ({ code: 200, profile: { musicid: "12345", str_musicid: "12345", nickname: "Tester", avatarUrl: "http://thirdqq.qlogo.cn/a.jpg", musickey: "never-shown", info: { nick: "Nick", logo: "https://y.gtimg.cn/music/photo_new/x.jpg" } } }),
    "/user/vip": () => ({ code: 200, isVip: true, vipLevel: "green", upstream: { iVipFlag: 1 } })
  });
  const confirmed = await provider.pollQrLogin(QR_KEY);
  assert.deepEqual(confirmed, { state: "confirmed", account: { loggedIn: true, userId: "", nickname: "", avatarUrl: "" } }, "the page reads the profile itself afterwards");
  assert.equal(calls.some(call => call.path.startsWith("/user/")), false, "no profile read inside the poll");
  assert.deepEqual(stored(), { secret: SECRET, token: token(7), signedInAt: 1_000_000_000 }, "stored before the answer");
  await new Promise(resolve => setImmediate(resolve));
  const refresh =calls.find(call => call.path === "/login/refresh");
  assert.equal(refresh.method, "POST");
  assert.equal(refresh.token, token(7));
  refreshed();
  const signedInAccount = await provider.account();
  assert.deepEqual(signedInAccount, { loggedIn: true, userId: "12345", nickname: "Nick", avatarUrl: "https://y.gtimg.cn/music/photo_new/x.jpg", vip: true });
  assert.deepEqual(stored(), { secret: SECRET, token: token(7), signedInAt: 1_000_000_000, expiresAt: 1_000_000_000 + 3 * DAY });
  assert.equal(calls.filter(call => call.path === "/login/refresh").length, 1, "the background renewal is shared, not repeated");
  assert.ok(calls.filter(call => call.path.startsWith("/user/")).every(call => call.token === token(7)));
  const visible = JSON.stringify([confirmed, signedInAccount]);
  for (const secret of [token(7), SECRET, "never-shown", "qq1."]) assert.equal(visible.includes(secret), false, secret);

  await provider.logout();
  assert.deepEqual(stored(), { secret: SECRET }, "a sign-out drops the token and keeps the device secret");
  assert.deepEqual(await provider.account(), { loggedIn: false, userId: "", nickname: "", avatarUrl: "" });
});

test("renewal: a timer before the six-hour window, POST /login/refresh inside it, the new token kept, a dead one dropped", async () => {
  let rotation = 0;
  const env = setup({
    "/login/refresh": call => ({ code: 200, data: rotation ? { token: token(8), expiresAt: env.now() + 3 * DAY, rotated: true } : { token: call.token, expiresAt: 1_000_000_000 + 3 * DAY, rotated: false } }),
    "/user/playlist": () => ({ code: 200, playlist: [] })
  }, { stored: signedIn() });
  await env.provider.playlists();
  assert.equal(env.calls.filter(call => call.path === "/login/refresh").length, 0, "outside the window nothing is renewed");
  const timer = env.timers.at(-1);
  assert.equal(timer.delay, 12 * HOUR, "the timer waits at most 12 hours, then looks again");
  env.advance(3 * DAY - QQ_REFRESH_LEAD_MS + 1);
  rotation = 1;
  timer.run();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.calls.filter(call => call.path === "/login/refresh").length, 1);
  assert.equal(env.stored().token, token(8), "the renewed token replaces the old one");
  assert.equal(env.stored().expiresAt, env.now() + 3 * DAY);
  await env.provider.playlists();
  assert.equal(env.calls.at(-1).token, token(8));

  // QQ will not renew (the 30-day cap): asked once, then not again for an hour.
  const capped = setup({
    "/login/refresh": call => ({ code: 200, data: { token: call.token, expiresAt: 1_000_000_000 + HOUR, rotated: false } }),
    "/user/playlist": () => ({ code: 200, playlist: [] })
  }, { stored: signedIn({ expiresAt: 1_000_000_000 + HOUR }) });
  await capped.provider.playlists();
  await capped.provider.playlists();
  assert.equal(capped.calls.filter(call => call.path === "/login/refresh").length, 1);
  assert.equal(capped.stored().token, token(1), "still signed in until it expires");

  const dead = setup({}, { stored: signedIn({ expiresAt: 999_999_999 }) });
  assert.deepEqual(await dead.provider.account(), { loggedIn: false, userId: "", nickname: "", avatarUrl: "" });
  await assert.rejects(dead.provider.playlists(), error => error.code === "LOGIN_REQUIRED");
  assert.equal(dead.calls.length, 0);

  // A refused renewal signs out; a failed one keeps the session and waits.
  const refused = setup({ "/login/refresh": () => json({ code: 401, message: "Login required" }, 401), "/user/playlist": () => ({ code: 200, playlist: [] }) }, { stored: signedIn({ expiresAt: undefined }) });
  await assert.rejects(refused.provider.playlists(), error => error.code === "LOGIN_REQUIRED");
  assert.equal(refused.stored().token, undefined);
  const flaky = setup({ "/login/refresh": () => json({ error: "credential-refresh failed (HTTP 502)" }, 500), "/user/playlist": () => ({ code: 200, playlist: [] }) },
    { stored: signedIn({ expiresAt: 1_000_000_000 + HOUR }) });
  await flaky.provider.playlists();
  await flaky.provider.playlists();
  assert.equal(flaky.calls.filter(call => call.path === "/login/refresh").length, 1, "retried after five minutes, not on every call");
  assert.equal(flaky.stored().token, token(1));

  // The same wait when the expiry is not known yet (a fresh sign-in whose first renewal failed).
  const unknown = setup({ "/login/refresh": () => json({ error: "credential-refresh failed (HTTP 502)" }, 500), "/user/playlist": () => ({ code: 200, playlist: [] }) },
    { stored: signedIn({ expiresAt: undefined }) });
  const renewals = () => unknown.calls.filter(call => call.path === "/login/refresh").length;
  for (let index = 0; index < 4; index++) await unknown.provider.playlists();
  assert.equal(renewals(), 1, "a failed renewal is not sent again before every call");
  assert.equal(unknown.calls.filter(call => call.path === "/user/playlist").length, 4);
  assert.ok(unknown.timers.at(-1).delay >= 5 * 60_000 - 1, "the timer waits for the retry time too");
  unknown.advance(5 * 60_000 - 1);
  await unknown.provider.playlists();
  assert.equal(renewals(), 1);
  unknown.advance(2);
  await unknown.provider.playlists();
  assert.equal(renewals(), 2, "asked again once the five minutes are over");
  assert.equal(unknown.stored().token, token(1));
});

test("QQ refusing the credential (401) signs out here too; other failures keep the session", async () => {
  const { provider, stored } = setup({ "/user/playlist": () => json({ code: 401, message: "Login required" }, 401) }, { stored: signedIn() });
  await assert.rejects(provider.playlists(), error => error.code === "LOGIN_REQUIRED");
  assert.equal(stored().token, undefined);
  assert.equal(stored().secret, SECRET);
  const offline = setup({ "/user/detail": () => json({ code: 502, kind: "network", errorKey: "network.timeout" }, 502), "/user/vip": () => json({ code: 502 }, 502) }, { stored: signedIn() });
  assert.deepEqual(await offline.provider.account(), { loggedIn: true, userId: "", nickname: "", avatarUrl: "" });
  assert.equal(offline.stored().token, token(1));
});

test("search works anonymously, pages by QQ's page numbers (at most 20) and returns only the app's own fields", async () => {
  const pages = [];
  const { provider, calls } = setup({
    "/search": call => { pages.push([call.query.page, call.query.limit]); return { code: 200, type: "song", page: Number(call.query.page), total: 820, more: call.query.page !== "3", items: [searchRow(), searchRow("bad"), searchRow("002f6kjO3yqwfd", { album: { mid: "", name: "" }, file: {} })] }; }
  });
  const first = await provider.search(`  ${"周".repeat(80)} `, { limit: 30, offset: 0 });
  assert.equal(calls[0].query.keyword, "周".repeat(60), "QQ takes at most 60 characters");
  assert.equal(calls[0].query.type, "song");
  assert.equal(calls[0].token, null, "anonymous without a sign-in");
  assert.deepEqual(first.items, [
    { provider: "qq", id: `${MID}_${MEDIA}`, name: "晴天", artist: "周杰伦", album: "叶惠美", coverUrl: "https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg", duration: 269 },
    { provider: "qq", id: "002f6kjO3yqwfd", name: "晴天", artist: "周杰伦", album: "", coverUrl: "", duration: 269 }
  ]);
  assert.equal(first.hasMore, true);
  assert.doesNotMatch(JSON.stringify(first), /故事|stream10|href3|pay_play/);
  await provider.search("周".repeat(80), { limit: 30, offset: 2 });
  await provider.search("周".repeat(80), { limit: 30, offset: 4 });
  assert.deepEqual(pages, [["1", "20"], ["2", "20"], ["3", "20"]], "two rows shown after page 1 is page 2, not page 1 again");

  // search.js counts UTF-16 units: an emoji is two, and a pair is never split.
  const units = setup({ "/search": () => ({ code: 200, items: [], more: false }) });
  await units.provider.search(`${"周".repeat(50)}${"🎵".repeat(6)}`, { limit: 10, offset: 0 });
  assert.equal(units.calls[0].query.keyword, `${"周".repeat(50)}${"🎵".repeat(5)}`);
  await units.provider.search(`${"周".repeat(59)}🎵x`, { limit: 10, offset: 0 });
  assert.equal(units.calls[1].query.keyword, "周".repeat(59), "no half emoji");
  await units.provider.search(`${"周".repeat(59)} 🎵`, { limit: 10, offset: 0 });
  assert.equal(units.calls[2].query.keyword, "周".repeat(59), "trimmed after the cut");

  const signed = setup({ "/search": () => ({ code: 200, items: [], more: false }) }, { stored: signedIn() });
  await signed.provider.search("x", { limit: 10, offset: 0 });
  assert.equal(signed.calls[0].token, token(1), "signed in: the account's search");
});

test("playlists: the liked list first (dirid 201), own and collected lists by tid, a public read for official ones", async () => {
  const { provider, calls } = setup({
    "/user/playlist": () => ({ code: 200, total: 4, more: false, playlist: [
      { tid: 7001, dirId: 1, dirName: "Mine", songNum: 3, bigpicUrl: "http://y.gtimg.cn/music/photo_new/p.jpg" },
      { tid: 7000, dirId: 201, dirName: "我喜欢", songNum: 88 },
      { tid: 8123, name: "Collected", songnum: 50, logo: "https://qpic.y.qq.com/music_cover/a/300", dirType: 0 },
      { tid: 9555, name: "每日30首", dirType: 2 },
      { tid: "../x", dirName: "bad" }, { tid: 7001, dirName: "duplicate" }, { tid: 1, name: "evil cover", logo: "https://evil.example/x.jpg" }
    ] }),
    "/user/playlist-detail": call => call.query.tid === "9555" ? { code: 200, songs: [], total: 0, more: false } : { code: 200, total: 120, more: true, songs: [searchRow(), searchRow("0000000000000Z")] },
    "/getSongListDetail/*": () => ({ response: { code: 0, cdlist: [{ dissname: "每日30首", songlist: [searchRow("00000000000001"), searchRow("00000000000002"), searchRow("00000000000003")] }] } })
  }, { stored: signedIn() });
  const lists = await provider.playlists();
  assert.deepEqual(lists, [
    { provider: "qq", id: "liked", name: "我喜欢", coverUrl: "", trackCount: 88, liked: true },
    { provider: "qq", id: "7001", name: "Mine", coverUrl: "https://y.gtimg.cn/music/photo_new/p.jpg", trackCount: 3, liked: false },
    { provider: "qq", id: "8123", name: "Collected", coverUrl: "https://qpic.y.qq.com/music_cover/a/300", trackCount: 50, liked: false },
    { provider: "qq", id: "9555", name: "每日30首", coverUrl: "", trackCount: 0, liked: false },
    { provider: "qq", id: "1", name: "evil cover", coverUrl: "", trackCount: 0, liked: false }
  ]);
  const liked = await provider.playlistTracks("liked", { limit: 50, offset: 0 });
  assert.deepEqual(calls.at(-1).query, { dirid: "201", offset: "0", limit: "50" });
  assert.equal(liked.items.length, 2);
  assert.equal(liked.hasMore, true);
  await provider.playlistTracks("7001", { limit: 500, offset: 2 });
  assert.deepEqual(calls.at(-1).query, { tid: "7001", offset: "2", limit: "100" });
  const official = await provider.playlistTracks("9555", { limit: 2, offset: 0 });
  assert.equal(calls.at(-1).path, "/getSongListDetail/9555", "an empty owned read falls back to the public one");
  assert.deepEqual(official.items.map(song => song.id), [`00000000000001_${MEDIA}`, `00000000000002_${MEDIA}`]);
  assert.equal(official.hasMore, true);
  const rest = await provider.playlistTracks("9555", { limit: 2, offset: 2 });
  assert.deepEqual(rest.items.map(song => song.id), [`00000000000003_${MEDIA}`]);
  assert.equal(rest.hasMore, false);
  assert.equal(calls.filter(call => call.path.startsWith("/getSongListDetail/")).length, 1, "the public list is read once and paged here");
  for (const id of ["../x", "0", "liked2", "", "1".repeat(21)]) assert.equal(provider.isValidPlaylistId(id), false, id);
  await assert.rejects(provider.playlistTracks("../x", { limit: 5, offset: 0 }), error => error.code === "INVALID_INPUT");
  const anonymous = setup();
  await assert.rejects(anonymous.provider.playlists(), error => error.code === "LOGIN_REQUIRED");
});

test("audio: best plain quality first, then M4A, then the preview clip; encrypted files and other failures handled", async () => {
  const asked = [];
  const entry = (url, extra = {}) => ({ code: 200, data: { playUrl: { [MID]: { url, error: url ? false : "暂无播放链接", ...extra } } } });
  const { provider, calls } = setup({
    "/getMusicPlay/*": call => {
      asked.push(call.query.quality ?? `preview=${call.query.preview}`);
      if (call.query.quality === "best") return entry("", { restriction: { key: "url_unavailable" } });
      if (call.query.quality === "m4a") return entry("http://ws.stream.qqmusic.qq.com/O6M0003Qui1q2u1Zho.mgg?vkey=1");
      return entry(`http://isure.stream.qqmusic.qq.com/RS02${MEDIA}.mp3?vkey=2`, { preview: true, source: { kind: "preview", protocol: "preview-rs02" } });
    }
  }, { stored: signedIn() });
  const stream = await provider.resolveStream(`${MID}_${MEDIA}`);
  assert.deepEqual(asked, ["best", "m4a", "preview=1"]);
  assert.deepEqual(stream, { url: `https://isure.stream.qqmusic.qq.com/RS02${MEDIA}.mp3?vkey=2`, fallbackUrl: `http://isure.stream.qqmusic.qq.com/RS02${MEDIA}.mp3?vkey=2`, preview: true, quality: undefined },
    "the CDN's http address (uin and vkey in its query) is played over https, http only as the fallback");
  assert.equal(calls[0].path, `/getMusicPlay/${MID}`);
  assert.equal(calls[0].query.mediaId, MEDIA, "the media mid names the full file");
  assert.equal(calls[0].token, token(1));

  const best = setup({ "/getMusicPlay/*": () => entry(`http://dl.stream.qqmusic.qq.com/F000${MID}${MEDIA}.flac?vkey=3`, { quality: "flac", source: { kind: "full", quality: "flac", codec: "flac" } }) }, { stored: signedIn() });
  assert.deepEqual(await best.provider.resolveStream(`${MID}_${MEDIA}`), { url: `https://dl.stream.qqmusic.qq.com/F000${MID}${MEDIA}.flac?vkey=3`, fallbackUrl: `http://dl.stream.qqmusic.qq.com/F000${MID}${MEDIA}.flac?vkey=3`, preview: false, quality: "flac" });
  const lower = setup({ "/getMusicPlay/*": () => entry(`http://dl.stream.qqmusic.qq.com/M500${MID}${MID}.mp3?vkey=4`, { quality: "320" }) }, { stored: signedIn() });
  assert.equal((await lower.provider.resolveStream(MID)).quality, "128", "the file delivered says what it is");

  // The reason 3.3.9 can name is restriction.hint.key (restriction.key is always url_unavailable),
  // and only for the best/m4a attempts; the preview attempt's "no preview" is not a reason.
  const closed = hint => setup({ "/getMusicPlay/*": call => call.query.preview
    ? entry("", { restriction: { key: "url_unavailable", hint: { key: "playback.preview-missing" } } })
    : entry("", { restriction: { key: "url_unavailable", hint: { key: hint, message: "x" } } }) }, { stored: signedIn() });
  for (const [hint, code] of [["playback.maybe-membership", "VIP_REQUIRED"], ["playback.maybe-music-pack", "VIP_REQUIRED"], ["playback.maybe-region-restricted", "REGION_BLOCKED"],
    ["playback.maybe-taken-down", "UPSTREAM"], ["playback.reason-unconfirmed", "UPSTREAM"]])
    await assert.rejects(closed(hint).provider.resolveStream(MID), error => error.code === code, hint);
  const previewOnlyHint = setup({ "/getMusicPlay/*": call => entry("", { restriction: { key: "url_unavailable", ...(call.query.preview ? { hint: { key: "playback.preview-missing" } } : {}) } }) }, { stored: signedIn() });
  await assert.rejects(previewOnlyHint.provider.resolveStream(MID), error => error.code === "UPSTREAM", "a missing preview is not PREVIEW_ONLY");
  const vip = setup({ "/getMusicPlay/*": () => entry("", { restriction: { key: "membership_required" } }) }, { stored: signedIn() });
  await assert.rejects(vip.provider.resolveStream(MID), error => error.code === "VIP_REQUIRED", "a later package's restriction keys still count");
  const nothing = setup({ "/getMusicPlay/*": () => entry("") }, { stored: signedIn() });
  await assert.rejects(nothing.provider.resolveStream(MID), error => error.code === "UPSTREAM");
  const ape = setup({ "/getMusicPlay/*": () => entry(`http://dl.stream.qqmusic.qq.com/A000${MID}${MID}.ape?vkey=5`) }, { stored: signedIn() });
  await assert.rejects(ape.provider.resolveStream(MID), error => error.code === "UPSTREAM", "APE is not decoded by the player");
  const limited = setup({ "/getMusicPlay/*": () => json({ code: 429, kind: "rate-limited" }, 429) }, { stored: signedIn() });
  await assert.rejects(limited.provider.resolveStream(MID), error => error.code === "RATE_LIMITED");
  assert.equal(limited.calls.length, 1, "a rate limit is not asked again at a lower quality");

  const anonymous = setup({ "/getMusicPlay/*": () => entry("") });
  await assert.rejects(anonymous.provider.resolveStream(MID), error => error.code === "LOGIN_REQUIRED");
  assert.equal(anonymous.calls.length, 0, "without a sign-in QQ is not asked (it answers 401)");
  await assert.rejects(provider.resolveStream("../x"), error => error.code === "INVALID_INPUT");
});

test("play entries: previews, delivered quality and encrypted containers are read from the answer, not assumed", () => {
  const body = entry => ({ data: { playUrl: { [MID]: entry } } });
  assert.deepEqual(normalize.qqPlayEntry(body({ url: `http://x.stream.qqmusic.qq.com/C400${MID}${MEDIA}.m4a?a=1` }), MID), { url: `http://x.stream.qqmusic.qq.com/C400${MID}${MEDIA}.m4a?a=1`, preview: false, quality: "m4a", restriction: undefined, hint: undefined });
  assert.equal(normalize.qqPlayEntry(body({ url: "", restriction: { key: "url_unavailable", hint: { key: "playback.maybe-membership" } } }), MID).hint, "playback.maybe-membership");
  assert.equal(normalize.qqPlayEntry(body({ url: "", restriction: { key: "url_unavailable", hint: "playback.maybe-membership" } }), MID).hint, undefined, "only hint.key");
  assert.equal(normalize.qqPlayEntry(body({ url: `http://x/M800${MID}.mp3` }), MID).quality, "320");
  assert.equal(normalize.qqPlayEntry(body({ url: `http://x/RS02${MEDIA}.mp3` }), MID).preview, true, "an RS02 file is a preview even unmarked");
  assert.equal(normalize.qqPlayEntry(body({ url: "http://x/a.mp3", source: { kind: "preview" } }), MID).preview, true);
  for (const url of [`http://x/F0M0${MID}.mflac`, `http://x/O4M0${MID}.mgg`, "http://x/a.mmp4", "javascript:alert(1)", "file:///C:/a.mp3", ""])
    assert.equal(normalize.qqPlayEntry(body({ url }), MID).url, undefined, url);
  assert.equal(normalize.qqPlayEntry({ data: { playUrl: { other: { url: "http://x/a.mp3" } } } }, MID).url, undefined, "another song's entry is not taken");
  assert.equal(normalize.qqPlayEntry({ data: { playUrl: Object.create({ [MID]: { url: "http://x/a.mp3" } }) } }, MID).url, undefined);
});

test("song ids are the songmid and media mid, nothing else", () => {
  assert.deepEqual(normalize.parseQqSongId(`${MID}_${MEDIA}`), { mid: MID, mediaMid: MEDIA });
  assert.deepEqual(normalize.parseQqSongId(MID), { mid: MID, mediaMid: "" });
  assert.equal(normalize.qqSongId(MID, MID), MID, "a media mid equal to the songmid adds nothing");
  assert.equal(normalize.qqSongId(MID, "short"), MID);
  for (const id of ["", "short", `${MID}_`, `${MID}_${MEDIA}_x`, `${MID}/../x`, `${MID}?a=1`, "Z".repeat(15)]) assert.equal(normalize.isQqSongId(id), false, id);
});

test("lyrics: QQ's LRC with entities decoded and the translation when it has one", async () => {
  const { provider, calls } = setup({
    "/getLyric": () => ({ response: { retcode: 0, code: 0, lyric: "[ti:Love Story]\n[00:01.00]We were both young&#32;when I first saw you\n[00:05.00]Tom &amp; Jerry",
      trans: Buffer.from("[00:01.00]我们都还年轻\n[00:05.00]//").toString("base64") } })
  });
  const lyrics = await provider.lyrics(`${MID}_${MEDIA}`);
  assert.equal(calls[0].query.songmid, MID);
  assert.equal(calls[0].query.trans, "1");
  assert.deepEqual(lyrics, { lrc: "[ti:Love Story]\n[00:01.00]We were both young when I first saw you\n[00:05.00]Tom & Jerry", translated: "[00:01.00]我们都还年轻\n[00:05.00]//" });
  const none = setup({ "/getLyric": () => ({ response: { code: 0, lyric: "", trans: "" } }) });
  assert.equal(await none.provider.lyrics(MID), null);
  const untimed = setup({ "/getLyric": () => ({ response: { code: 0, lyric: "just text", trans: "" } }) });
  assert.equal(await untimed.provider.lyrics(MID), null);
});

test("switching the source off stops the instance: no late sign-in, no timer, no new calls", async () => {
  let answer;
  const { provider, stored, saves, timers } = setup({ "/login/qr/check": () => new Promise(resolve => { answer = resolve; }) }, { stored: signedIn() });
  await provider.account().catch(() => undefined);
  const poll = provider.pollQrLogin(QR_KEY);
  await new Promise(resolve => setImmediate(resolve));
  const writes = saves.length;
  await provider.dispose();
  answer({ code: 803, cookie: `qqmusic_session=${token(9)}` });
  assert.deepEqual(await poll, { state: "expired" });
  assert.equal(stored().token, token(1), "the old instance does not sign in over the new one's file");
  assert.equal(saves.length, writes);
  assert.ok(timers.every(timer => timer.cancelled), "the renewal timer is cancelled");
  await assert.rejects(provider.search("x", { limit: 10, offset: 0 }), error => error.code === "DISABLED");
});

test("a sign-out while QQ answers a QR check ends that login", async () => {
  let answer;
  const { provider, stored } = setup({ "/login/qr/check": () => new Promise(resolve => { answer = resolve; }) }, { stored: signedIn() });
  const poll = provider.pollQrLogin(QR_KEY);
  await new Promise(resolve => setImmediate(resolve));
  await provider.logout();
  answer({ code: 803, cookie: `qqmusic_session=${token(9)}` });
  assert.deepEqual(await poll, { state: "expired" });
  assert.equal(stored().token, undefined);
});

test("streams: QQ's CDN hosts are listed over https, its http addresses upgraded; the policy stays log-only", () => {
  const { provider } = setup();
  for (const host of ["dl.stream.qqmusic.qq.com", "sjy6.stream.qqmusic.qq.com", "ws.stream.qqmusic.qq.com", "isure.stream.qqmusic.qq.com", "aqqmusic.tc.qq.com"]) assert.equal(provider.allowStreamHost(host), true, host);
  for (const host of ["qqmusic.qq.com.evil.example", "evilqqmusic.qq.com", "qq.com", "127.0.0.1"]) assert.equal(provider.allowStreamHost(host), false, host);
  assert.equal(provider.streamHostPolicy, "log");
  const { qqStreamAddress } = require("../../dist-electron/online/providers/qq");
  assert.deepEqual(qqStreamAddress("http://sjy6.stream.qqmusic.qq.com/M500a.mp3?guid=1&vkey=2&uin=3"), { url: "https://sjy6.stream.qqmusic.qq.com/M500a.mp3?guid=1&vkey=2&uin=3", fallbackUrl: "http://sjy6.stream.qqmusic.qq.com/M500a.mp3?guid=1&vkey=2&uin=3" });
  assert.deepEqual(qqStreamAddress("http://aqqmusic.tc.qq.com/M500a.mp3?vkey=2"), { url: "https://aqqmusic.tc.qq.com/M500a.mp3?vkey=2", fallbackUrl: "http://aqqmusic.tc.qq.com/M500a.mp3?vkey=2" });
  for (const url of ["https://dl.stream.qqmusic.qq.com/a.mp3", "http://stream10.qqmusic.qq.com/a.mp3", "http://dl.stream.qqmusic.qq.com:8080/a.mp3", "http://stream.qqmusic.qq.com.evil.example/a.mp3", "not a url"])
    assert.deepEqual(qqStreamAddress(url), { url }, url);
  assert.equal(provider.capabilities.searchRequiresLogin, false);
  assert.deepEqual([...provider.capabilities.login], ["qr-wechat", "qr-qq"]);
});

test("QQ session tokens, QR keys and the secret are redacted from log lines", () => {
  const { redactOnlineCredentials } = require("../../dist-electron/online/redact");
  const line = redactOnlineCredentials(`x-qq-session: ${token(1)} cookie qqmusic_session=${token(2)} {"QQ_SESSION_SECRET":"${SECRET}"} key ${QR_KEY} bare ${token(3)}`);
  for (const secret of [token(1), token(2), token(3), SECRET, QR_KEY]) assert.equal(line.includes(secret), false, `${secret} in ${line}`);
});
