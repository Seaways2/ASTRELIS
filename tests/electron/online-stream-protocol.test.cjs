// auralis-online://<provider>/<id> (and the 2.18 auralis-netease://stream/<id>)
// proxy online audio: validated target, cached signed URL, one retry after a
// stale URL, CDN host checks, no renderer headers upstream, no URLs in logs.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const {
  createOnlineStreamHandler, createOnlineStreamUrl, parseLegacyNeteaseStreamUrl, parseOnlineStreamUrl, upstreamStreamHeaders
} = require("../../dist-electron/online/streamProtocol");
const { StreamUrlCache } = require("../../dist-electron/online/streamUrlCache");
const { fetchNativeStream, StreamHostRefusedError } = require("../../dist-electron/nativeHttpStream");
const { redactOnlineCredentials } = require("../../dist-electron/online/redact");

test("stream URLs carry a provider and one id segment, nothing else", () => {
  assert.equal(createOnlineStreamUrl("netease", "186016"), "auralis-online://netease/186016");
  const odd = "a/b?c#d e";
  assert.deepEqual(parseOnlineStreamUrl(createOnlineStreamUrl("qq", odd)), { provider: "qq", id: odd }, "ids round-trip encoded");
  assert.deepEqual(parseOnlineStreamUrl("auralis-online://NetEase/1"), { provider: "netease", id: "1" });
  for (const url of [
    "auralis-online://netease/1?cookie=x", "auralis-online://netease/1#x", "auralis-online://netease/1/2", "auralis-online://netease/",
    "auralis-online://user:pw@netease/1", "auralis-online://netease:8080/1", "auralis-netease://stream/1", "https://netease/1", "not a url",
    "auralis-online://netease/%E0%A4%A"
  ]) assert.equal(parseOnlineStreamUrl(url), null, url);
  assert.deepEqual(parseLegacyNeteaseStreamUrl("auralis-netease://stream/186016"), { provider: "netease", id: "186016" });
  for (const url of ["auralis-netease://other/1", "auralis-netease://stream/1?x=1", "auralis-netease://stream/", "auralis-online://netease/1"])
    assert.equal(parseLegacyNeteaseStreamUrl(url), null, url);
});

test("only the byte range and the provider's headers go upstream", () => {
  const request = new Headers({ Range: "bytes=100-", Origin: "app://renderer", Cookie: "MUSIC_U=renderer", Referer: "app://renderer/", Authorization: "x" });
  const headers = upstreamStreamHeaders(request, { Referer: "https://music.163.com/", "User-Agent": "UA", Range: "bytes=0-1", Bad: "a\r\nInjected: 1" });
  assert.equal(headers.Range, "bytes=100-");
  assert.equal(headers.Referer, "https://music.163.com/", "the provider's referer, not the renderer's");
  assert.equal(headers["User-Agent"], "UA");
  assert.equal(headers.Bad, undefined, "no header injection");
  for (const name of Object.keys(headers)) assert.doesNotMatch(name, /^(origin|cookie|authorization)$/i, name);
  assert.equal(upstreamStreamHeaders(new Headers({ Range: "bytes=x" })).Range, undefined, "a malformed range is dropped");
});

function streamProvider(overrides = {}) {
  return {
    id: "netease",
    capabilities: { playback: "stream", login: ["qr"], search: true, searchPaging: true, searchRequiresLogin: false, library: true, playlistTracks: true, lyrics: true },
    isValidMediaId: id => /^[1-9]\d{0,17}$/.test(id),
    allowStreamHost: host => /(^|\.)126\.net$/.test(host),
    streamHostPolicy: "log",
    resolveStream: async () => { throw new Error("use the cache"); },
    account: async () => ({}),
    ...overrides
  };
}

function harness({ provider = streamProvider(), statuses = [206], resolve, fetchStream } = {}) {
  let now = 0, resolves = 0;
  const fetches = [], logs = [];
  const cache = new StreamUrlCache(async (name, id) => {
    resolves++;
    if (resolve) return resolve(name, id, resolves);
    return { url: `https://m701.music.126.net/${id}-${resolves}.mp3?vuutv=signature&MUSIC_U=secret`, headers: { Referer: "https://music.163.com/" }, preview: false };
  }, { now: () => now });
  const handler = createOnlineStreamHandler({
    streamProvider: name => name === provider.id ? provider : undefined,
    cache,
    fetchStream: fetchStream ?? (async (url, method, headers, options) => {
      const target = new URL(url);
      if (options.allowHost && !options.allowHost(target.hostname, target.protocol)) throw new StreamHostRefusedError(target.hostname);
      fetches.push({ url, method, headers });
      const status = statuses[Math.min(fetches.length - 1, statuses.length - 1)];
      return {
        status, statusText: "", host: target.hostname,
        headers: new Headers({ "content-type": "audio/mpeg", "set-cookie": "cdn=1", "content-range": "bytes 0-1/2" }),
        body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.close(); } })
      };
    }),
    writeLog: (level, message) => logs.push(`${level} ${message}`)
  });
  return { handler, cache, fetches, logs, resolves: () => resolves, advance: ms => { now += ms; } };
}

const get = (url, headers = {}) => new Request(url, { headers });

test("seeking reuses the resolved URL; renderer headers never reach the CDN; logs hold no URL", async () => {
  const { handler, fetches, logs, resolves, advance } = harness();
  const target = parseOnlineStreamUrl("auralis-online://netease/186016");
  for (const range of ["bytes=0-", "bytes=5000-", "bytes=90000-"]) {
    const response = await handler(get("auralis-online://netease/186016", { Range: range, Origin: "http://localhost:41739", Cookie: "a=b", Referer: "http://localhost/" }), target);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("set-cookie"), null, "CDN cookies stay out of the renderer");
    assert.equal(response.headers.get("accept-ranges"), "bytes");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([1, 2]));
  }
  assert.equal(resolves(), 1, "three range requests, one resolve");
  assert.deepEqual(fetches.map(fetch => fetch.headers.Range), ["bytes=0-", "bytes=5000-", "bytes=90000-"]);
  for (const { headers } of fetches) {
    assert.equal(headers.Referer, "https://music.163.com/");
    assert.equal(Object.keys(headers).some(name => /^(origin|cookie)$/i.test(name)), false);
  }
  advance(5 * 60_000 + 1);
  await handler(get("auralis-online://netease/186016"), target);
  assert.equal(resolves(), 2, "resolved again after the default five minutes");
  assert.ok(logs.some(line => line.includes("Online stream netease/186016: 206 audio/mpeg via m701.music.126.net bytes=0-")));
  for (const line of logs) assert.doesNotMatch(line, /https?:|\?|signature|secret|MUSIC_U/, line);
});

test("concurrent requests share one resolve; a failed resolve is not cached", async () => {
  let fail = true;
  const cache = new StreamUrlCache(async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    if (fail) throw new Error("NetEase said no");
    return { url: "https://m701.music.126.net/a.mp3", preview: false };
  });
  let calls = 0;
  const counting = new StreamUrlCache(async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return { url: "https://x/a", preview: false }; });
  const results = await Promise.all([counting.get("netease", "1"), counting.get("netease", "1"), counting.get("netease", "1")]);
  assert.equal(calls, 1);
  assert.ok(results.every(result => result === results[0]));
  await counting.get("netease", "2");
  assert.equal(calls, 2, "another id resolves on its own");
  await assert.rejects(cache.get("netease", "1"), /NetEase said no/);
  fail = false;
  assert.equal((await cache.get("netease", "1")).url, "https://m701.music.126.net/a.mp3");
  counting.clear("netease");
  await counting.get("netease", "1");
  assert.equal(calls, 3, "logging out clears the provider's URLs");
});

test("a provider's expiry is honoured, minus a safety margin", async () => {
  let now = 0, calls = 0;
  const cache = new StreamUrlCache(async () => { calls++; return { url: "https://x/a", preview: false, expiresAt: now + 60_000 }; }, { now: () => now });
  await cache.get("netease", "1");
  now = 29_000; await cache.get("netease", "1");
  assert.equal(calls, 1);
  now = 30_001; await cache.get("netease", "1");
  assert.equal(calls, 2, "dropped 30 s before the URL expires");
});

test("a stale signed URL (403/404/410) is resolved again once, never more", async () => {
  for (const stale of [403, 404, 410]) {
    const { handler, fetches, resolves } = harness({ statuses: [stale, 206] });
    const response = await handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
    assert.equal(response.status, 206, String(stale));
    assert.equal(resolves(), 2);
    assert.equal(fetches.length, 2);
    assert.notEqual(fetches[0].url, fetches[1].url, "the retry uses the new URL");
  }
  const { handler, fetches, resolves, logs } = harness({ statuses: [403, 403, 403] });
  const response = await handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
  assert.equal(response.status, 403);
  assert.equal(resolves(), 2);
  assert.equal(fetches.length, 2, "one retry only");
  assert.ok(logs.some(line => line.startsWith("ERROR Online stream netease/1: 403")));
});

test("invalid ids, unknown or disabled sources and other methods are refused before any resolve", async () => {
  const { handler, resolves } = harness();
  for (const target of [null, { provider: "netease", id: "abc" }, { provider: "netease", id: "0" }, { provider: "qq", id: "1" }, { provider: "youtube", id: "dQw4w9WgXcQ" }]) {
    const response = await handler(get("auralis-online://x/1"), target);
    assert.equal(response.status, 400, JSON.stringify(target));
  }
  const options = await handler(new Request("auralis-online://netease/1", { method: "OPTIONS" }), { provider: "netease", id: "1" });
  assert.equal(options.status, 204);
  assert.match(options.headers.get("access-control-allow-headers"), /Range/);
  const post = await handler(new Request("auralis-online://netease/1", { method: "POST", body: "x" }), { provider: "netease", id: "1" });
  assert.equal(post.status, 405);
  const embedded = harness({ provider: streamProvider({ id: "youtube", capabilities: { ...streamProvider().capabilities, playback: "embedded" } }) });
  assert.equal((await embedded.handler(get("auralis-online://youtube/1"), { provider: "youtube", id: "1" })).status, 400, "embedded sources have no stream");
  assert.equal(resolves(), 0);
});

test("auralis-netease://stream/<id> plays through the same handler", async () => {
  const { handler, fetches } = harness();
  const response = await handler(get("auralis-netease://stream/186016", { Range: "bytes=0-" }), parseLegacyNeteaseStreamUrl("auralis-netease://stream/186016"));
  assert.equal(response.status, 206);
  assert.match(fetches[0].url, /\/186016-1\.mp3/);
});

test("CDN hosts: an enforcing provider refuses an unlisted host; a log-only one records it once", async () => {
  const outside = (name, id) => ({ url: `https://evil.example/${id}.mp3?sig=1`, preview: false });
  const enforced = harness({ provider: streamProvider({ streamHostPolicy: "enforce" }), resolve: outside });
  const refused = await enforced.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
  assert.equal(refused.status, 502);
  assert.equal(await refused.text(), "STREAM_HOST_REFUSED");
  assert.equal(enforced.fetches.length, 0);

  const logged = harness({ resolve: outside });
  for (let index = 0; index < 3; index++)
    assert.equal((await logged.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" })).status, 206);
  const notices = logged.logs.filter(line => line.startsWith("SECURITY"));
  assert.equal(notices.length, 1, "one line per host, not per range request");
  assert.match(notices[0], /unlisted CDN host evil\.example \(https\)/);

  // Plain http is unlisted even on a listed host.
  const plain = harness({ provider: streamProvider({ streamHostPolicy: "enforce" }), resolve: (name, id) => ({ url: `http://m701.music.126.net/${id}.mp3`, preview: false }) });
  assert.equal((await plain.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" })).status, 502);
  // ...and under "log" it is let through with a notice (NetEase's song_url often answers http://).
  const plainLogged = harness({ resolve: (name, id) => ({ url: `http://m701.music.126.net/${id}.mp3`, preview: false }) });
  assert.equal((await plainLogged.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" })).status, 206);
  assert.ok(plainLogged.logs.some(line => /^SECURITY .*m701\.music\.126\.net \(http\)/.test(line)));

  // A stream provider without an allow-list has nothing listed: enforce refuses everything.
  const unlisted = harness({ provider: streamProvider({ streamHostPolicy: "enforce", allowStreamHost: undefined }) });
  const noList = await unlisted.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
  assert.equal(noList.status, 502);
  assert.equal(await noList.text(), "STREAM_HOST_REFUSED");
  assert.equal(unlisted.fetches.length, 0);
});

test("a fallback address is tried only when the resolved one fails, then preferred for that host", async () => {
  const stream = { url: "https://dl.stream.qqmusic.qq.com/M500a.mp3?vkey=k", fallbackUrl: "http://dl.stream.qqmusic.qq.com/M500a.mp3?vkey=k", preview: false };
  const provider = streamProvider({ id: "qq", isValidMediaId: () => true, allowStreamHost: host => /\.stream\.qqmusic\.qq\.com$/.test(host) });
  const answer = (status, host) => ({ status, statusText: "", host, headers: new Headers({ "content-type": "audio/mpeg" }), body: new ReadableStream({ start(controller) { controller.close(); } }) });
  const run = async (primary, requests = 1) => {
    const fetched = [];
    const { handler, logs } = harness({
      provider, resolve: () => stream,
      fetchStream: async (url, method, headers, options) => {
        const target = new URL(url);
        if (!options.allowHost(target.hostname, target.protocol)) throw new StreamHostRefusedError(target.hostname);
        fetched.push(target.protocol);
        if (target.protocol === "https:") return primary(target.hostname);
        return answer(206, target.hostname);
      }
    });
    const statuses = [];
    for (let index = 0; index < requests; index++) statuses.push((await handler(get("auralis-online://qq/1"), { provider: "qq", id: "1" })).status);
    return { fetched, logs, statuses };
  };

  const working = await run(host => answer(206, host), 2);
  assert.deepEqual(working.fetched, ["https:", "https:"], "https works: the fallback is never used");
  const noTls = await run(() => { throw Object.assign(new Error("self signed certificate https://dl.stream.qqmusic.qq.com/?vkey=k"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }); }, 3);
  assert.deepEqual(noTls.statuses, [206, 206, 206]);
  assert.deepEqual(noTls.fetched, ["https:", "http:", "http:", "http:"], "after one failure the host goes straight to the fallback");
  assert.ok(noTls.logs.some(line => line === "INFO Online stream qq/1: dl.stream.qqmusic.qq.com failed (DEPTH_ZERO_SELF_SIGNED_CERT); trying the fallback address"));
  for (const line of noTls.logs) assert.doesNotMatch(line, /vkey|https?:\/\//, line);
  const refusing = await run(host => answer(502, host));
  assert.deepEqual(refusing.fetched, ["https:", "http:"], "an error status tries the fallback too");
  assert.deepEqual(refusing.statuses, [206]);
});

test("this machine and the LAN are never reached, even by a log-only provider", async () => {
  const { isLocalNetworkHost } = require("../../dist-electron/online/streamProtocol");
  for (const url of [
    "http://127.0.0.1:8384/rest/x", "http://localhost/x", "https://LOCALHOST./x", "http://api.localhost/x", "http://nas.local/x",
    "http://10.0.0.2/x", "http://172.16.5.1/x", "http://172.31.255.255/x", "http://192.168.1.1/x", "http://169.254.169.254/latest",
    "http://100.64.0.1/x", "http://0.0.0.0/x", "http://2130706433/x", "http://0x7f.1/x", "http://224.0.0.1/x",
    "http://[::1]/x", "http://[::]/x", "http://[fd12:3456::1]/x", "http://[fe80::1]/x", "http://[::ffff:127.0.0.1]/x",
    "http://[::ffff:192.168.0.1]/x", "http://[ff02::1]/x"
  ]) assert.equal(isLocalNetworkHost(new URL(url).hostname), true, url);
  for (const url of [
    "https://m701.music.126.net/x", "https://8.8.8.8/x", "https://172.32.0.1/x", "https://192.169.0.1/x", "https://100.128.0.1/x",
    "https://[2001:4860::8888]/x", "https://[::ffff:8.8.8.8]/x", "https://fc.example/x", "https://localhost.example/x"
  ]) assert.equal(isLocalNetworkHost(new URL(url).hostname), false, url);

  for (const url of ["http://127.0.0.1:8384/rest/system", "https://192.168.1.1/admin", "https://[::1]/x"]) {
    const local = harness({ resolve: () => ({ url, preview: false }) });
    const response = await local.handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
    assert.equal(response.status, 502, url);
    assert.equal(await response.text(), "STREAM_HOST_REFUSED");
    assert.equal(local.fetches.length, 0, url);
    assert.equal(local.logs.some(line => line.startsWith("SECURITY")), false, "refused, not merely logged");
  }
});

test("upstream errors reach the log redacted and the renderer only as a code", async () => {
  const { handler, logs } = harness({ resolve: () => { throw new Error("request https://interface.music.163.com/eapi?params=SECRET failed; Cookie: MUSIC_U=abc; __csrf=x"); } });
  const response = await handler(get("auralis-online://netease/1"), { provider: "netease", id: "1" });
  assert.equal(response.status, 502);
  assert.equal(await response.text(), "UPSTREAM");
  const line = logs.find(entry => entry.startsWith("ERROR"));
  assert.ok(line);
  assert.doesNotMatch(line, /SECRET|abc|params=|__csrf=x/);
  assert.equal(redactOnlineCredentials("MUSIC_U=abc; __csrf=x1; token=t; vip_token=v; dfid=d; qqmusic_key=q; SAPISID=s"),
    "MUSIC_U=[redacted]; __csrf=[redacted]; token=[redacted]; vip_token=[redacted]; dfid=[redacted]; qqmusic_key=[redacted]; SAPISID=[redacted]");
  assert.equal(redactOnlineCredentials("via https://m701.music.126.net/a.mp3?vuutv=1#x"), "via https://m701.music.126.net/a.mp3?…");
  assert.equal(redactOnlineCredentials('{"cookie":"MUSIC_U=1"}'), '{"cookie":"[redacted]"}');
});

test("fetchNativeStream checks the host before the first request and before every redirect", async t => {
  const seen = [];
  const server = http.createServer((request, response) => {
    seen.push(request.url);
    if (request.url === "/hop") { response.writeHead(302, { Location: "/final" }); response.end(); return; }
    if (request.url === "/away") { response.writeHead(302, { Location: "http://blocked.invalid/x" }); response.end(); return; }
    response.writeHead(200, { "Content-Type": "audio/mpeg" });
    response.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const checked = [];
  const allowHost = host => { checked.push(host); return host === "127.0.0.1"; };

  const ok = await fetchNativeStream(`${base}/hop`, "GET", {}, { allowHost });
  assert.equal(ok.status, 200);
  assert.equal(ok.host, "127.0.0.1");
  assert.equal(await new Response(ok.body).text(), "ok");
  assert.deepEqual(checked, ["127.0.0.1", "127.0.0.1"], "first request and the redirect");

  await assert.rejects(fetchNativeStream(`${base}/away`, "GET", {}, { allowHost }), error => error instanceof StreamHostRefusedError && error.host === "blocked.invalid");
  const requests = seen.length;
  await assert.rejects(fetchNativeStream(`${base}/final`, "GET", {}, { allowHost: () => false }), StreamHostRefusedError);
  assert.equal(seen.length, requests, "a refused first host is never contacted");
  await assert.rejects(fetchNativeStream("ftp://127.0.0.1/x", "GET", {}), /Unsupported stream protocol/);
});

test("the protocol handlers are wired: auralis-online is privileged and auralis-netease delegates", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "../..");
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  const protocols = fs.readFileSync(path.join(root, "electron/mediaProtocols.ts"), "utf8");
  assert.match(main, /\{ scheme: "auralis-online", privileges: \{ standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true \} \}/);
  assert.match(main, /\{ scheme: "auralis-netease", privileges: /);
  assert.match(protocols, /protocol\.handle\("auralis-online", request => onlineStream\(request, parseOnlineStreamUrl\(request\.url\)\)\);/);
  assert.match(protocols, /protocol\.handle\("auralis-netease", request => onlineStream\(request, parseLegacyNeteaseStreamUrl\(request\.url\)\)\);/);
  assert.doesNotMatch(protocols, /resolveNeteaseStream|NetEase CDN/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "electron/nativeHttpStream.ts"), "utf8"), /NetEase/);
});
