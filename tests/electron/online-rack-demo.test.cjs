// ONLINE-RACK-DEMO (online music in the rack; see electron/online/rackDemo/README.md).
// The demo turns an online track into a cached float32 WAV for the native
// host: whole download through the shared stream fetch path, ffmpeg decode,
// a 40-hex name in decoded-audio, a small cap that never deletes pinned
// files, and one IPC channel that validates and never leaks URLs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const { OnlineRackDemoCache, OnlineRackDemoCancelled, onlineRackDemoKey } = require("../../dist-electron/online/rackDemo/onlineRackDemoCache");
const { downloadOnlineTrack, writeDownload } = require("../../dist-electron/online/rackDemo/onlineRackDemoDownload");
const { registerOnlineRackDemoIpc, ONLINE_RACK_DEMO_CHANNEL, ONLINE_RACK_DEMO_CANCEL_CHANNEL } = require("../../dist-electron/online/rackDemo/onlineRackDemoIpc");
const { onlineRackDemoFfmpegArgs, ONLINE_RACK_DEMO_MAX_WAV_BYTES } = require("../../dist-electron/online/rackDemo");
const { createOnlineUpstreamFetch } = require("../../dist-electron/online/streamProtocol");
const { StreamUrlCache } = require("../../dist-electron/online/streamUrlCache");
const { StreamHostRefusedError } = require("../../dist-electron/nativeHttpStream");
const { AudioCacheMaintenance } = require("../../dist-electron/audioCacheMaintenance");
const { OnlineRegistry } = require("../../dist-electron/online/registry");

/** A minimal valid float32 stereo WAV, like ffmpeg's pcm_f32le output. */
function floatWav(frames = 4) {
  const data = Buffer.alloc(frames * 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii"); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii"); header.writeUInt32LE(16, 16); header.writeUInt16LE(3, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48000, 24); header.writeUInt32LE(48000 * 8, 28); header.writeUInt16LE(8, 32); header.writeUInt16LE(32, 34);
  header.write("data", 36, "ascii"); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-rack-demo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setupCache(t, overrides = {}) {
  const userData = folder(t);
  const calls = { download: [], decode: [] }, logs = [], pinned = new Set();
  let now = 1000;
  const cache = new OnlineRackDemoCache({
    directory: path.join(userData, "decoded-audio"),
    workDirectory: path.join(userData, "online-rack-demo"),
    download: async (provider, id, destination) => {
      calls.download.push([provider, id, destination]);
      fs.writeFileSync(destination, "compressed audio bytes");
      return { preview: false };
    },
    decode: async (input, output) => {
      calls.decode.push([input, output]);
      assert.ok(fs.existsSync(input), "the download is there while decoding");
      fs.writeFileSync(output, floatWav());
    },
    isProtected: file => pinned.has(path.resolve(file).toLowerCase()),
    guard: operation => operation(),
    writeLog: (level, message) => logs.push(`${level} ${message}`),
    now: () => ++now,
    ...overrides
  });
  const pin = file => pinned.add(path.resolve(file).toLowerCase());
  return { cache, calls, logs, userData, pin, decoded: path.join(userData, "decoded-audio"), work: path.join(userData, "online-rack-demo") };
}

const leftovers = (decoded, work) => [
  ...(fs.existsSync(decoded) ? fs.readdirSync(decoded).filter(name => name.includes(".tmp.")) : []),
  ...(fs.existsSync(path.join(work, "downloads")) ? fs.readdirSync(path.join(work, "downloads")) : [])
];

test("the WAV gets a 40-hex sha1 name in decoded-audio that the normal cache maintenance lists and clears", async t => {
  const { cache, userData, decoded, work } = setupCache(t);
  const key = onlineRackDemoKey("netease", "186016");
  assert.match(key, /^[a-f0-9]{40}$/);
  assert.notEqual(key, onlineRackDemoKey("qq", "186016"), "the provider is part of the key");
  const prepared = await cache.prepare("netease", "186016");
  assert.deepEqual(prepared, { path: path.join(decoded, `${key}.wav`), preview: false });
  assert.ok(fs.existsSync(prepared.path));
  assert.deepEqual(leftovers(decoded, work), [], "no temporary download or decode file stays");
  const index = JSON.parse(fs.readFileSync(path.join(work, "index.json"), "utf8"));
  assert.deepEqual(Object.keys(index.entries), [key]);
  assert.doesNotMatch(JSON.stringify(index), /netease|186016/, "the index holds hashes, not what was played");
  const maintenance = new AudioCacheMaintenance(userData);
  assert.ok((await maintenance.inspect()).decodedBytes > 0, "counted as decoded audio");
  maintenance.protect("native", [prepared.path]);
  assert.equal(maintenance.isProtected(prepared.path), true);
  assert.equal((await maintenance.clear()).removedBytes, 0, "a pinned WAV survives the cache clear");
  maintenance.protect("native", []);
  assert.ok((await maintenance.clear()).removedBytes > 0);
  assert.equal(fs.existsSync(prepared.path), false, "the normal cache clear removes it");
});

test("concurrent prepares share one download and one decode; a full track is reused, a preview fetched again", async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { cache, calls } = setupCache(t, {
    download: async (provider, id, destination) => {
      calls.download.push([provider, id]);
      await gate;
      fs.writeFileSync(destination, "x");
      return { preview: id === "2" };
    }
  });
  const first = cache.prepare("netease", "1"), second = cache.prepare("netease", "1");
  assert.equal(first, second, "the same job");
  release();
  assert.equal((await first).path, (await second).path);
  assert.equal(calls.download.length, 1);
  assert.equal(calls.decode.length, 1);
  await cache.prepare("netease", "1");
  assert.equal(calls.download.length, 1, "a complete full-track WAV is used again");
  assert.equal((await cache.prepare("netease", "2")).preview, true);
  assert.equal((await cache.prepare("netease", "2")).preview, true);
  assert.equal(calls.download.length, 3, "a trial clip is downloaded again (a login may unlock the song)");
});

test("failed downloads and decodes leave no temporary files and are not cached", async t => {
  let fail = "download";
  const { cache, decoded, work, logs } = setupCache(t, {
    download: async (provider, id, destination) => {
      fs.writeFileSync(destination, "partial");
      if (fail === "download") { const error = new Error("cdn said https://m701.music.126.net/a.mp3?vuutv=secret&MUSIC_U=abc"); error.code = "NETWORK"; throw error; }
      return { preview: false };
    },
    decode: async (input, output) => {
      fs.writeFileSync(output, "not a wav");
      if (fail === "decode") { const error = new Error("ffmpeg exited 1"); error.stderr = "Invalid data found when processing input"; throw error; }
    }
  });
  await assert.rejects(cache.prepare("netease", "1"), error => error.code === "NETWORK");
  assert.deepEqual(leftovers(decoded, work), []);
  fail = "decode";
  await assert.rejects(cache.prepare("netease", "1"), error => error.code === "UPSTREAM");
  assert.deepEqual(leftovers(decoded, work), []);
  assert.ok(logs.some(line => /ffmpeg failed: Invalid data/.test(line)));
  fail = "";
  await assert.rejects(cache.prepare("netease", "1"), error => error.code === "UPSTREAM", "an invalid WAV is refused");
  assert.deepEqual(leftovers(decoded, work), []);
  assert.equal(fs.existsSync(path.join(decoded, `${onlineRackDemoKey("netease", "1")}.wav`)), false);
});

test("downloads left by a crash are swept before the first prepare", async t => {
  const { cache, work } = setupCache(t);
  fs.mkdirSync(path.join(work, "downloads"), { recursive: true });
  fs.writeFileSync(path.join(work, "downloads", "old.part"), "x");
  await cache.prepare("netease", "1");
  assert.deepEqual(fs.readdirSync(path.join(work, "downloads")), []);
});

test("two prepares that start together both wait for the one sweep (2.19.0 review)", async t => {
  const { cache, work } = setupCache(t);
  fs.mkdirSync(path.join(work, "downloads"), { recursive: true });
  fs.writeFileSync(path.join(work, "downloads", "old.part"), "x");
  const results = await Promise.all([cache.prepare("netease", "1"), cache.prepare("netease", "2")]);
  for (const result of results) assert.ok(fs.existsSync(result.path), JSON.stringify(result));
  const source = fs.readFileSync(path.join(__dirname, "../../electron/online/rackDemo/onlineRackDemoCache.ts"), "utf8");
  assert.match(source, /return this\.sweeping \?\?= fs\.promises\.rm\(this\.downloads/);
  assert.doesNotMatch(source, /this\.swept\b/);
});

test("the cap deletes the oldest demo WAVs but never a pinned one, and forgets files a cache clear removed", async t => {
  const { cache, pin, decoded } = setupCache(t, { maxEntries: 2 });
  const file = id => path.join(decoded, `${onlineRackDemoKey("netease", id)}.wav`);
  await cache.prepare("netease", "1");
  pin(file("1"));
  await cache.prepare("netease", "2");
  await cache.prepare("netease", "3");
  assert.ok(fs.existsSync(file("1")), "pinned by a player: kept although oldest");
  assert.equal(fs.existsSync(file("2")), false, "the oldest unpinned one goes");
  assert.ok(fs.existsSync(file("3")));
  // A local decoded file in the same folder is never touched by the demo's cap.
  const local = path.join(decoded, `${"a".repeat(40)}.wav`);
  fs.writeFileSync(local, floatWav());
  fs.rmSync(file("3"));
  await cache.prepare("netease", "4");
  await cache.prepare("netease", "5");
  assert.ok(fs.existsSync(local), "only the demo's own index entries are evicted");
  assert.ok(fs.existsSync(file("1")));
  assert.equal(fs.existsSync(file("4")), false);
  assert.ok(fs.existsSync(file("5")));
});

test("a tampered index cannot make the cap delete other files", async t => {
  const { cache, work, userData } = setupCache(t, { maxEntries: 1 });
  fs.mkdirSync(work, { recursive: true });
  const victim = path.join(userData, "keep.txt");
  fs.writeFileSync(victim, "x");
  fs.writeFileSync(path.join(work, "index.json"), JSON.stringify({ v: 1, entries: { "../keep": { usedAt: 0 }, "..\\keep.txt": { usedAt: 0 } } }));
  await cache.prepare("netease", "1");
  await cache.prepare("netease", "2");
  assert.ok(fs.existsSync(victim));
});

test("ffmpeg decodes the first audio stream to float32 WAV/RF64, as for local files, from known audio containers only and with an output limit", () => {
  const args = onlineRackDemoFfmpegArgs("in.part", "out.tmp.wav");
  assert.deepEqual(args,
    ["-v", "error", "-nostdin", "-y", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,flac,ogg,aac,wav,asf", "-protocol_whitelist", "file", "-i", "in.part",
      "-map", "0:a:0", "-threads", "1", "-c:a", "pcm_f32le", "-rf64", "auto", "-fs", String(4 * 1024 ** 3), "-f", "wav", "out.tmp.wav"]);
  // Input options: they must come before -i to apply to the downloaded file.
  const input = args.indexOf("-i");
  assert.ok(args.indexOf("-format_whitelist") >= 0 && args.indexOf("-format_whitelist") < input);
  assert.ok(args.indexOf("-protocol_whitelist") >= 0 && args.indexOf("-protocol_whitelist") < input);
  // CDN bytes must never be probed as a playlist or manifest that opens other files.
  const formats = args[args.indexOf("-format_whitelist") + 1].split(",");
  for (const demuxer of ["dash", "hls", "concat", "sdp", "image2", "rtsp", "tee", "data", "ffmetadata"]) assert.equal(formats.includes(demuxer), false, demuxer);
  assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file");
  // Output limit: before the output, equal to the size the cache refuses.
  assert.ok(args.indexOf("-fs") > input && args.indexOf("-fs") < args.length - 1);
  assert.equal(args[args.indexOf("-fs") + 1], String(ONLINE_RACK_DEMO_MAX_WAV_BYTES));
  const main = fs.readFileSync(path.join(root, "electron/audioSources.ts"), "utf8");
  assert.match(main, /"-map", "0:a:0", "-threads", "1", "-c:a", "pcm_f32le", "-rf64", "auto", "-f", "wav", outputPath/, "the same decode DecodedAudioCache uses");
});

test("a WAV that reached the output limit (cut short or a decompression bomb) is refused and removed", async t => {
  const { cache, decoded, work, calls } = setupCache(t, {
    maxWavBytes: 100,
    decode: async (input, output) => { calls.decode.push([input, output]); fs.writeFileSync(output, floatWav(64)); }
  });
  await assert.rejects(cache.prepare("netease", "1"), error => error.code === "UPSTREAM" && /too long/.test(error.message));
  assert.deepEqual(leftovers(decoded, work), []);
  assert.equal(fs.existsSync(path.join(decoded, `${onlineRackDemoKey("netease", "1")}.wav`)), false);
  // Below the limit: kept.
  const small = setupCache(t, { maxWavBytes: 1000 });
  assert.ok(fs.existsSync((await small.cache.prepare("netease", "1")).path));
});

test("the demo WAVs together stay under a byte budget; pinned files are kept", async t => {
  // Each floatWav(4) is 76 bytes: a budget of 160 holds two.
  const { cache, pin, decoded } = setupCache(t, { maxTotalBytes: 160 });
  const file = id => path.join(decoded, `${onlineRackDemoKey("netease", id)}.wav`);
  await cache.prepare("netease", "1");
  pin(file("1"));
  await cache.prepare("netease", "2");
  await cache.prepare("netease", "3");
  assert.ok(fs.existsSync(file("1")), "pinned: kept although oldest");
  assert.equal(fs.existsSync(file("2")), false, "over the budget: the oldest unpinned one goes");
  assert.ok(fs.existsSync(file("3")));
});

test("a prepare every requester gave up stops its download and decode and caches nothing", async t => {
  let started, finishDownload;
  const signals = [];
  const { cache, calls, decoded, work, userData } = setupCache(t, {
    download: (provider, id, destination, signal) => {
      calls.download.push([provider, id]);
      signals.push(signal);
      fs.writeFileSync(destination, "partial");
      started?.();
      return new Promise((resolve, reject) => {
        finishDownload = () => resolve({ preview: false });
        signal.addEventListener("abort", () => reject(Object.assign(new Error("download cancelled"), { code: "NETWORK" })));
      });
    }
  });
  let ready = new Promise(resolve => { started = resolve; });
  const first = cache.acquire("netease", "1"), second = cache.acquire("netease", "1");
  await ready;
  assert.equal(calls.download.length, 1, "both wait on one job");
  first.release();
  await assert.rejects(first.result, error => error instanceof OnlineRackDemoCancelled && error.code === "CANCELLED");
  assert.equal(signals[0].aborted, false, "someone still waits: the job goes on");
  second.release();
  await assert.rejects(second.result, error => error instanceof OnlineRackDemoCancelled);
  assert.equal(signals[0].aborted, true, "nobody waits: the download is stopped");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(leftovers(decoded, work), [], "its partial download is removed");
  assert.equal(calls.decode.length, 0, "and never decoded");
  assert.equal(fs.existsSync(path.join(decoded, `${onlineRackDemoKey("netease", "1")}.wav`)), false);
  assert.equal(fs.existsSync(path.join(userData, "online-rack-demo", "index.json")), false, "nothing cached or evicted");
  // The same track asked again starts a new job (the stopped one is not reused).
  ready = new Promise(resolve => { started = resolve; });
  const again = cache.acquire("netease", "1");
  await ready;
  finishDownload();
  assert.ok(fs.existsSync((await again.result).path));
  assert.equal(calls.download.length, 2);
  // Releasing after it is ready changes nothing.
  again.release();
  assert.ok(fs.existsSync(path.join(decoded, `${onlineRackDemoKey("netease", "1")}.wav`)));
});

test("a decode given up is killed through its signal and nothing is cached", async t => {
  let decodeSignal;
  const { cache, decoded, work } = setupCache(t, {
    decode: (input, output, signal) => {
      decodeSignal = signal;
      fs.writeFileSync(output, "half");
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("The operation was aborted"), { code: "ABORT_ERR" }))));
    }
  });
  const request = cache.acquire("netease", "1");
  while (!decodeSignal) await new Promise(resolve => setTimeout(resolve, 1));
  request.release();
  await assert.rejects(request.result, error => error instanceof OnlineRackDemoCancelled);
  assert.equal(decodeSignal.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(leftovers(decoded, work), []);
  assert.equal(fs.existsSync(path.join(decoded, `${onlineRackDemoKey("netease", "1")}.wav`)), false);
});

function body(bytes) {
  return new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(bytes)); controller.close(); } });
}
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

test("resolveStream sources download through the shared fetch path: stale-URL re-resolve, fallback, host policy", async t => {
  const dir = folder(t);
  const logs = [], fetches = [];
  let resolves = 0, statuses = [403, 200], fallback = false;
  const provider = streamProvider();
  const cache = new StreamUrlCache(async (name, id) => {
    resolves++;
    return {
      url: `https://m701.music.126.net/${id}-${resolves}.flac?vuutv=signature&MUSIC_U=secret`,
      fallbackUrl: fallback ? `http://m701.music.126.net/${id}-${resolves}.flac?vuutv=signature` : undefined,
      headers: { Referer: "https://music.163.com/" }, preview: resolves > 1
    };
  });
  const fetchStream = async (url, method, headers, options) => {
    const target = new URL(url);
    if (options.allowHost && !options.allowHost(target.hostname, target.protocol)) throw new StreamHostRefusedError(target.hostname);
    fetches.push({ url, method, headers });
    const status = statuses[Math.min(fetches.length - 1, statuses.length - 1)];
    return { status, statusText: "", host: target.hostname, headers: new Headers({ "content-type": "audio/flac", "content-length": "4" }), body: body([1, 2, 3, 4]) };
  };
  const deps = {
    streamProvider: name => name === "netease" ? provider : undefined,
    prepareStream: async () => { throw new Error("not an openStream source"); },
    fetchUpstream: createOnlineUpstreamFetch({ cache, fetchStream, writeLog: (level, message) => logs.push(`${level} ${message}`) }),
    writeLog: (level, message) => logs.push(`${level} ${message}`)
  };
  const destination = path.join(dir, "a.part");
  const result = await downloadOnlineTrack(deps, "netease", "186016", destination);
  assert.deepEqual(result, { preview: true, bytes: 4 }, "the preview flag of the URL that was downloaded");
  assert.deepEqual([...fs.readFileSync(destination)], [1, 2, 3, 4]);
  assert.equal(resolves, 2, "a 403 resolves once more");
  assert.equal(fetches[0].method, "GET");
  assert.equal(fetches[0].headers.Referer, "https://music.163.com/", "the provider's headers");
  assert.equal(fetches[0].headers.Range, undefined, "the whole file");
  for (const line of logs) assert.doesNotMatch(line, /vuutv|MUSIC_U|signature|https?:\/\//, line);

  // https fails, the provider's http fallback answers.
  fallback = true; statuses = [502, 200]; fetches.length = 0;
  cache.clear();
  const second = path.join(dir, "b.part");
  await downloadOnlineTrack(deps, "netease", "2", second);
  assert.deepEqual(fetches.map(fetch => new URL(fetch.url).protocol), ["https:", "http:"]);

  // A stream URL on this machine or the LAN is refused before any request.
  fetches.length = 0; fallback = false; statuses = [200];
  const local = new StreamUrlCache(async () => ({ url: "http://127.0.0.1:8080/x.mp3", preview: false }));
  await assert.rejects(downloadOnlineTrack({ ...deps, fetchUpstream: createOnlineUpstreamFetch({ cache: local, fetchStream, writeLog: () => {} }) }, "netease", "3", path.join(dir, "c.part")),
    error => error.code === "STREAM_HOST_REFUSED");
  assert.equal(fetches.length, 0);
  assert.equal(fs.existsSync(path.join(dir, "c.part")), false);

  // Error statuses and oversized answers are refused.
  statuses = [404, 404];
  await assert.rejects(downloadOnlineTrack(deps, "netease", "4", path.join(dir, "d.part")), error => error.code === "UPSTREAM");
  statuses = [200];
  await assert.rejects(downloadOnlineTrack({ ...deps, maxBytes: 3 }, "netease", "5", path.join(dir, "e.part")), error => error.code === "UPSTREAM" && /larger/.test(error.message));
  await assert.rejects(downloadOnlineTrack(deps, "netease", "abc", path.join(dir, "f.part")), error => error.code === "INVALID_INPUT");
  await assert.rejects(downloadOnlineTrack(deps, "qq", "1", path.join(dir, "g.part")), error => error.code === "UNSUPPORTED");
});

test("openStream sources (YouTube direct) are planned, then read whole through openStream without a range", async t => {
  const dir = folder(t);
  const calls = [];
  const provider = streamProvider({
    id: "youtube-stream", isValidMediaId: id => /^[A-Za-z0-9_-]{11}$/.test(id), resolveStream: undefined,
    openStream: async (id, request) => { calls.push(["open", id, request]); return { status: 200, headers: { "Content-Type": "audio/webm", "Content-Length": "3" }, body: body([7, 8, 9]), host: "rr1.googlevideo.com" }; }
  });
  const deps = {
    streamProvider: () => provider,
    prepareStream: async (name, id) => { calls.push(["prepare", name, id]); return { preview: false }; },
    fetchUpstream: async () => { throw new Error("must not be used"); },
    writeLog: () => {}
  };
  const result = await downloadOnlineTrack(deps, "youtube-stream", "dQw4w9WgXcQ", path.join(dir, "y.part"));
  assert.deepEqual(result, { preview: false, bytes: 3 });
  assert.deepEqual(calls, [["prepare", "youtube-stream", "dQw4w9WgXcQ"], ["open", "dQw4w9WgXcQ", { method: "GET", range: null }]]);
});

test("a stalled download stops at the deadline, or at once when it is given up", async () => {
  const stalled = () => new ReadableStream({ pull() { return new Promise(() => {}); } });
  const file = path.join(os.tmpdir(), `astrelis-rack-demo-stall-${process.pid}.part`);
  try {
    await assert.rejects(writeDownload(stalled(), file, 1024, Date.now() + 50), error => error.code === "NETWORK");
    fs.rmSync(file, { force: true });
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(writeDownload(stalled(), file, 1024, Date.now() + 60_000, controller.signal), error => /cancelled/.test(error.message));
    assert.ok(Date.now() - started < 5000, "not held until the deadline");
  } finally { fs.rmSync(file, { force: true }); }
});

test("a download given up while the source is still answering stops and discards the late answer", async t => {
  const dir = folder(t);
  let answer, cancelledBody = false;
  const provider = streamProvider();
  const deps = {
    streamProvider: () => provider,
    prepareStream: async () => ({ preview: false }),
    fetchUpstream: () => new Promise(resolve => { answer = resolve; }),
    writeLog: () => {}
  };
  const controller = new AbortController();
  const download = downloadOnlineTrack(deps, "netease", "1", path.join(dir, "late.part"), controller.signal);
  controller.abort();
  await assert.rejects(download, error => /cancelled/.test(error.message));
  answer({ stream: { preview: false }, answer: { status: 200, host: "m701.music.126.net", headers: new Headers(), body: new ReadableStream({ cancel() { cancelledBody = true; } }) } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(cancelledBody, true, "the late body is cancelled, not read");
  assert.equal(fs.existsSync(path.join(dir, "late.part")), false);
});

function setupIpc(t, { prepare, acquire } = {}) {
  const dir = folder(t);
  const provider = streamProvider();
  const embedded = { ...streamProvider({ id: "youtube", resolveStream: undefined }), capabilities: { ...streamProvider().capabilities, playback: "embedded" } };
  const registry = new OnlineRegistry({
    settingsFile: path.join(dir, "online-sources.json"),
    descriptors: [
      { id: "netease", capabilities: provider.capabilities, enabledByDefault: true, create: () => provider },
      { id: "youtube", capabilities: embedded.capabilities, enabledByDefault: true, create: () => embedded },
      { id: "qq", capabilities: provider.capabilities, enabledByDefault: false, create: () => ({ ...provider, id: "qq" }) }
    ]
  });
  const handlers = new Map(), logs = [], prepared = [];
  registerOnlineRackDemoIpc({
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    registry,
    acquire: acquire ?? ((name, id) => ({
      result: (prepare ?? (async () => { prepared.push([name, id]); return { path: `C:\\cache\\decoded-audio\\${"b".repeat(40)}.wav`, preview: false }; }))(name, id),
      release() {}
    })),
    trustedCacheRequest: event => event.trusted === true,
    writeLog: (level, message) => logs.push(`${level} ${message}`)
  });
  const invoke = (trusted, ...args) => handlers.get(ONLINE_RACK_DEMO_CHANNEL)({ trusted, sender: { id: 7 } }, ...args);
  const cancel = (trusted, ...args) => handlers.get(ONLINE_RACK_DEMO_CANCEL_CHANNEL)({ trusted, sender: { id: 7 } }, ...args);
  return { handlers, invoke, cancel, logs, prepared, registry };
}

test("the IPC channel checks the sender, the provider and the id before anything is prepared", async t => {
  const { handlers, invoke, prepared, registry } = setupIpc(t);
  assert.deepEqual([...handlers.keys()], ["online-rack-demo:prepare", "online-rack-demo:cancel"]);
  assert.deepEqual(await invoke(false, "netease", "1"), { ok: false, error: "UNTRUSTED_SENDER" });
  for (const provider of ["kugou", "evil", 1, null, undefined])
    assert.deepEqual(await invoke(true, provider, "1"), { ok: false, error: "INVALID_INPUT" }, String(provider));
  assert.deepEqual(await invoke(true, "youtube", "dQw4w9WgXcQ"), { ok: false, error: "UNSUPPORTED" }, "the embedded page is not a stream source");
  assert.deepEqual(await invoke(true, "qq", "1"), { ok: false, error: "DISABLED" }, "a switched-off source");
  for (const id of ["abc", "0", "../1", 5, null, "1".repeat(300)])
    assert.deepEqual(await invoke(true, "netease", id), { ok: false, error: "INVALID_INPUT" }, String(id));
  assert.deepEqual(prepared, [], "nothing was prepared");
  assert.deepEqual(await invoke(true, "netease", "186016"), { ok: true, path: `C:\\cache\\decoded-audio\\${"b".repeat(40)}.wav`, preview: false });
  registry.setEnabled("netease", false);
  assert.deepEqual(await invoke(true, "netease", "186016"), { ok: false, error: "DISABLED" });
  assert.deepEqual(prepared, [["netease", "186016"]]);
  // Its own channel, not one of the 12 source:* channels.
  const { ONLINE_SOURCE_CHANNELS } = require("../../dist-electron/ipc/onlineSourceIpc");
  assert.equal(ONLINE_SOURCE_CHANNELS.includes(ONLINE_RACK_DEMO_CHANNEL), false);
  assert.equal(ONLINE_SOURCE_CHANNELS.length, 12);
});

test("failures reply with a code only; the log line is redacted", async t => {
  const { invoke, logs } = setupIpc(t, {
    prepare: async () => { throw new Error("GET https://m701.music.126.net/x.flac?vuutv=sig&MUSIC_U=abc failed; Cookie: MUSIC_U=abc"); }
  });
  const reply = await invoke(true, "netease", "1");
  assert.deepEqual(reply, { ok: false, error: "UPSTREAM" });
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /vuutv=sig|MUSIC_U=abc/);
  const rate = setupIpc(t, { prepare: async () => { const error = new Error("slow down"); error.code = "RATE_LIMITED"; throw error; } });
  assert.deepEqual(await rate.invoke(true, "netease", "1"), { ok: false, error: "RATE_LIMITED" });
});

test("cancel gives up that sender's request only; the waiting prepare answers CANCELLED quietly", async t => {
  const releases = [];
  const { invoke, cancel, logs, handlers } = setupIpc(t, {
    acquire: (name, id) => {
      let giveUp;
      const result = new Promise((_, reject) => { giveUp = reject; });
      releases.push(`${name}/${id}`);
      return { result, release: () => { releases.push(`released ${name}/${id}`); giveUp(new OnlineRackDemoCancelled()); } };
    }
  });
  const pending = invoke(true, "netease", "186016", 3);
  assert.deepEqual(await cancel(false, 3), { ok: false, error: "UNTRUSTED_SENDER" });
  assert.deepEqual(await cancel(true, "3"), { ok: false, error: "INVALID_INPUT" });
  // Another window's request number 3 is not this one.
  assert.deepEqual(await handlers.get(ONLINE_RACK_DEMO_CANCEL_CHANNEL)({ trusted: true, sender: { id: 8 } }, 3), { ok: true });
  assert.deepEqual(releases, ["netease/186016"]);
  assert.deepEqual(await cancel(true, 3), { ok: true });
  assert.deepEqual(await pending, { ok: false, error: "CANCELLED" });
  assert.deepEqual(releases, ["netease/186016", "released netease/186016"]);
  assert.deepEqual(logs, [], "giving up is not an error");
  assert.deepEqual(await cancel(true, 3), { ok: true }, "a second cancel is harmless");
  // A prepare reusing a request number replaces (gives up) the older one.
  const older = invoke(true, "netease", "1", 9);
  const newer = invoke(true, "netease", "2", 9);
  assert.deepEqual(await older, { ok: false, error: "CANCELLED" });
  await cancel(true, 9);
  assert.deepEqual(await newer, { ok: false, error: "CANCELLED" });
});

test("the stream protocol and the demo share one fetch path; main registers the demo with one marked call", () => {
  const protocol = fs.readFileSync(path.join(root, "electron/online/streamProtocol.ts"), "utf8");
  assert.match(protocol, /export function createOnlineUpstreamFetch\(/);
  assert.match(protocol, /const fetchUpstream = createOnlineUpstreamFetch\(deps\);/);
  assert.equal(protocol.match(/STALE_URL_STATUS\.has\(/g).length, 1, "the stale-URL retry exists once");
  assert.equal(protocol.match(/isLocalNetworkHost\(host\)\) return false/g).length, 1, "the host policy exists once");
  const wiring = fs.readFileSync(path.join(root, "electron/online/rackDemo/index.ts"), "utf8");
  assert.match(wiring, /createOnlineUpstreamFetch\(\{ cache: streamCache, fetchStream: fetchNativeStream, writeLog \}\)/);
  const main = fs.readFileSync(path.join(root, "electron/main.ts"), "utf8");
  assert.equal(main.match(/registerOnlineRackDemo\(\{/g).length, 1);
  assert.match(main, /\/\/ ONLINE-RACK-DEMO[^\n]*\n[^\n]*\n\s*registerOnlineRackDemo\(\{ ipc: ipcMain, registry: onlineRegistry, streamCache: onlineStreamCache, audioCache,/);
  // The demo's main-process code never touches the renderer PCM path.
  for (const file of fs.readdirSync(path.join(root, "electron/online/rackDemo")).filter(name => name.endsWith(".ts"))) {
    const source = fs.readFileSync(path.join(root, "electron/online/rackDemo", file), "utf8");
    assert.doesNotMatch(source, /online-start|stream-start|pcm-start|pcm-data|sendPlaybackPcm|pushPcm/, file);
    assert.match(source, /ONLINE-RACK-DEMO/, file);
  }
});
