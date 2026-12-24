// 2.19.2: playlist right-click → "Convert to" MP3/FLAC/WAV/M4A/OGG/Opus through
// the bundled ffmpeg, into a folder the user picks (no video, no VST).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const converter = require(path.join(root, "dist-electron/library/media/AudioConverter.js"));
const { readAppSource } = require("../renderer/helpers/appSource.cjs");
const ffmpeg = path.join(root, "ffmpeg", "ffmpeg.exe");

const FLAC_REPORT = `Input #0, flac, from 'a.flac':
  Metadata:
    title           : 测试歌
  Duration: 00:03:45.50, start: 0.000000, bitrate: 849 kb/s
  Stream #0:0: Audio: flac, 96000 Hz, stereo, s32 (24 bit)
  Stream #0:1: Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 64x64 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)`;
const M4A_REPORT = `  Duration: 00:00:03.00, start: 0.000000, bitrate: 187 kb/s
  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 181 kb/s (default)
  Stream #0:1[0x0]: Video: h264 (High), yuv420p, 1920x1080`;

test("ffmpeg's input report gives codec, rate, sample format, duration and a JPEG/PNG cover only", () => {
  assert.deepEqual(converter.parseSourceReport(FLAC_REPORT),
    { codec: "flac", sampleRate: 96000, sampleFormat: "s32", duration: 225.5, coverStream: 1 });
  // A real video stream is not a cover.
  assert.deepEqual(converter.parseSourceReport(M4A_REPORT), { codec: "aac", sampleRate: 44100, sampleFormat: "fltp", duration: 3 });
  assert.deepEqual(converter.parseSourceReport(""), {});
  assert.deepEqual(converter.parseSourceReport("  Duration: N/A, bitrate: N/A\n  Stream #0:0: Audio: dsd_lsbf_planar, 2822400 Hz, stereo, fltp"),
    { codec: "dsd_lsbf_planar", sampleRate: 2822400, sampleFormat: "fltp" });
});

test("lossless targets keep 16-bit and lossy sources at 16 bits, everything else at 24; rates are capped per family", () => {
  assert.equal(converter.losslessDepth({ sampleFormat: "s16" }), 16);
  assert.equal(converter.losslessDepth({ sampleFormat: "s16p" }), 16);
  assert.equal(converter.losslessDepth({ codec: "mp3", sampleFormat: "fltp" }), 16);
  assert.equal(converter.losslessDepth({ codec: "flac", sampleFormat: "s32" }), 24);
  assert.equal(converter.losslessDepth({ codec: "dsd_lsbf_planar", sampleFormat: "fltp" }), 24);
  assert.equal(converter.losslessDepth({}), 24);
  assert.equal(converter.targetSampleRate(44100, false), undefined);
  assert.equal(converter.targetSampleRate(96000, false), 48000);
  assert.equal(converter.targetSampleRate(88200, false), 44100);
  assert.equal(converter.targetSampleRate(192000, true), undefined);
  assert.equal(converter.targetSampleRate(2822400, true), 176400);
  assert.equal(converter.targetSampleRate(384000, true), 192000);
  assert.equal(converter.targetSampleRate(undefined, true), undefined);
});

test("encode arguments: first audio stream, tags, codec settings, explicit muxer and progress on stdout", () => {
  const info = converter.parseSourceReport(FLAC_REPORT);
  const mp3 = converter.encodeArgs("C:\\in\\a.flac", "C:\\out\\x.tmp", "mp3", info);
  assert.deepEqual(mp3.slice(-6), ["-progress", "pipe:1", "-nostats", "-f", "mp3", "C:\\out\\x.tmp"]);
  for (const part of [["-map", "0:a:0"], ["-map_metadata", "0"], ["-c:a", "libmp3lame"], ["-b:a", "320k"], ["-ar", "48000"], ["-id3v2_version", "3"]])
    assert.ok(mp3.join("\u0000").includes(part.join("\u0000")), part.join(" "));
  assert.ok(!mp3.includes("0:1"), "the cover is added in a second pass, so progress keeps working");
  const flac = converter.encodeArgs("a", "b", "flac", info).join(" ");
  assert.match(flac, /-sample_fmt s32 -bits_per_raw_sample 24/);
  assert.doesNotMatch(flac, /-ar /);
  assert.match(converter.encodeArgs("a", "b", "wav", { sampleFormat: "s16" }).join(" "), /-c:a pcm_s16le .*-rf64 auto/);
  assert.match(converter.encodeArgs("a", "b", "wav", info).join(" "), /-c:a pcm_s24le/);
  assert.match(converter.encodeArgs("a", "b", "m4a", info).join(" "), /-c:a aac -b:a 256k .*-f ipod b$/);
  // Ogg/Opus sources keep their tags on the stream.
  assert.match(converter.encodeArgs("a", "b", "opus", { codec: "vorbis" }).join(" "), /-map_metadata 0:s:a:0 -c:a libopus -b:a 192k/);
  assert.match(converter.coverArgs("e", "s", "o", "mp3", 1).join(" "),
    /-i e -i s -map 0:a:0 -map 1:1 -map_metadata 0 -c copy -disposition:v:0 attached_pic -id3v2_version 3 -f mp3 o$/);
  assert.equal(converter.isConvertFormat("mp3"), true);
  assert.equal(converter.isConvertFormat("exe"), false);
  assert.equal(converter.isConvertFormat(undefined), false);
});

test("an existing file is never overwritten: the name gets a number", async () => {
  const taken = new Set(["C:\\out\\song.mp3", "C:\\out\\song (1).mp3"].map(file => path.normalize(file)));
  assert.equal(await converter.availableName("C:\\out", "song", ".mp3", async file => taken.has(path.normalize(file))), path.join("C:\\out", "song (2).mp3"));
  assert.equal(await converter.availableName("C:\\out", "new", ".flac", async () => false), path.join("C:\\out", "new.flac"));
  assert.equal(converter.progressSeconds("out_time_us=1000000\nprogress=continue\nout_time_us=2500000\n"), 2.5);
  assert.equal(converter.progressSeconds("out_time_us=N/A\n"), undefined);
});

const temporaryFolder = () => fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-convert-"));
const waitFor = async predicate => { for (let i = 0; i < 200 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(predicate()); };

function fakeConverter({ report = FLAC_REPORT, run } = {}) {
  const states = [], logs = [], calls = [];
  const instance = new converter.AudioConverter({
    ffmpeg: () => "ffmpeg.exe",
    probe: async () => report,
    run: async (executable, args, onStdout, signal) => {
      calls.push(args);
      if (run) return run(args, onStdout, signal);
      fs.writeFileSync(args[args.length - 1], "audio");
    },
    onState: state => states.push(state),
    log: message => logs.push(message),
    now: () => states.length * 1000
  });
  return { instance, states, logs, calls };
}

test("the queue converts one file at a time, adds the cover in a second pass and renames into a free name", async () => {
  const folder = temporaryFolder();
  try {
    fs.writeFileSync(path.join(folder, "a.mp3"), "existing");
    const { instance, states, calls } = fakeConverter({
      run: async (args, onStdout) => {
        if (args.includes("-progress")) { onStdout("out_time_us=112750000\nprogress=continue\n"); }
        fs.writeFileSync(args[args.length - 1], args.includes("-progress") ? "audio" : "audio+cover");
      }
    });
    instance.enqueue({ source: "D:\\music\\a.flac", folder, format: "mp3" });
    instance.enqueue({ source: "D:\\music\\b.flac", folder, format: "mp3" });
    await waitFor(() => !instance.busy && states.at(-1).done === 2);
    assert.equal(calls.length, 4, "two passes per file");
    assert.equal(fs.readFileSync(path.join(folder, "a.mp3"), "utf8"), "existing", "the existing file is untouched");
    assert.equal(fs.readFileSync(path.join(folder, "a (1).mp3"), "utf8"), "audio+cover");
    assert.equal(fs.readFileSync(path.join(folder, "b.mp3"), "utf8"), "audio+cover");
    assert.deepEqual(fs.readdirSync(folder).filter(name => name.endsWith(".tmp")), [], "no temporary files are left");
    const progress = states.find(state => state.active?.progress !== undefined);
    assert.ok(progress && Math.abs(progress.active.progress - 0.5) < 1e-9, "progress is out_time / duration");
    assert.equal(progress.active.name, "a.flac");
    assert.deepEqual({ ...states.at(-1) }, { running: false, active: undefined, total: 2, done: 2, failed: 0, cancelled: false, error: undefined, lastOutput: "b.mp3" });
    assert.equal(instance.lastOutput, path.join(folder, "b.mp3"));
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("a failed cover pass keeps the converted audio; a failed encode is counted and logged", async () => {
  const folder = temporaryFolder();
  try {
    const { instance, states, logs } = fakeConverter({
      run: async (args) => {
        if (args.some(arg => arg.endsWith("bad.flac")) && args.includes("-progress")) throw new Error("Invalid data found when processing input");
        if (!args.includes("-progress")) throw new Error("cover codec not supported");
        fs.writeFileSync(args[args.length - 1], "audio only");
      }
    });
    instance.enqueue({ source: "D:\\music\\good.flac", folder, format: "flac" });
    instance.enqueue({ source: "D:\\music\\bad.flac", folder, format: "flac" });
    await waitFor(() => !instance.busy && states.at(-1).total === 2 && states.at(-1).done + states.at(-1).failed === 2);
    assert.equal(fs.readFileSync(path.join(folder, "good.flac"), "utf8"), "audio only");
    assert.equal(fs.existsSync(path.join(folder, "bad.flac")), false);
    assert.equal(states.at(-1).failed, 1);
    assert.match(states.at(-1).error, /Invalid data/);
    assert.ok(logs.some(line => line.startsWith("CONVERT_COVER_SKIPPED")));
    assert.ok(logs.some(line => line.startsWith("CONVERT_FAILED")));
    assert.deepEqual(fs.readdirSync(folder).filter(name => name.endsWith(".tmp")), []);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("cancel stops the current file, drops the queue, deletes the partial output and counts nothing as failed", async () => {
  const folder = temporaryFolder();
  try {
    let started;
    const running = new Promise(resolve => { started = resolve; });
    const { instance, states } = fakeConverter({
      run: (args, onStdout, signal) => new Promise((resolve, reject) => {
        fs.writeFileSync(args[args.length - 1], "partial");
        started();
        signal.addEventListener("abort", () => reject(new Error("CONVERT_CANCELLED")));
      })
    });
    instance.enqueue({ source: "D:\\music\\a.flac", folder, format: "wav" });
    instance.enqueue({ source: "D:\\music\\b.flac", folder, format: "wav" });
    instance.enqueue({ source: "D:\\music\\c.flac", folder, format: "wav" });
    await running;
    instance.cancelAll();
    await waitFor(() => !instance.busy && states.at(-1).running === false);
    assert.deepEqual(fs.readdirSync(folder), [], "neither the partial file nor a result is left");
    const last = states.at(-1);
    assert.equal(last.cancelled, true);
    assert.equal(last.failed, 0);
    assert.equal(last.done, 0);
    assert.equal(last.total, 0);
    // The next batch starts fresh.
    const next = fakeConverter();
    next.instance.enqueue({ source: "D:\\music\\a.flac", folder, format: "ogg" });
    await waitFor(() => !next.instance.busy && next.states.at(-1).done === 1);
    assert.equal(next.states.at(-1).cancelled, false);
    assert.ok(fs.existsSync(path.join(folder, "a.ogg")));
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("a batch is queued with one report; files that may not be read count as failed and the next batch starts fresh", async () => {
  const folder = temporaryFolder();
  try {
    const { instance, states, logs } = fakeConverter();
    instance.enqueueMany([
      { source: "D:\\music\\a.flac", folder, format: "mp3" },
      { source: "D:\\music\\b.flac", folder, format: "mp3" }
    ], [{ source: "C:\\Windows\\win.ini", error: "音源未授权" }]);
    assert.equal(states.length >= 1 && states[0].total, 3, "the whole batch shows at once");
    assert.equal(states[0].failed, 1);
    await waitFor(() => !instance.busy && states.at(-1).done === 2);
    assert.deepEqual({ total: states.at(-1).total, done: states.at(-1).done, failed: states.at(-1).failed, error: states.at(-1).error },
      { total: 3, done: 2, failed: 1, error: "音源未授权" });
    assert.ok(logs.some(line => line.startsWith("CONVERT_REJECTED") && line.includes("win.ini")));
    assert.deepEqual(fs.readdirSync(folder).sort(), ["a.mp3", "b.mp3"]);
    const count = states.length;
    instance.enqueueMany([]);
    assert.equal(states.length, count, "an empty batch reports nothing");
    instance.enqueueMany([{ source: "D:\\music\\c.flac", folder, format: "mp3" }]);
    await waitFor(() => !instance.busy && states.at(-1).done === 1);
    assert.deepEqual({ total: states.at(-1).total, failed: states.at(-1).failed, error: states.at(-1).error }, { total: 1, failed: 0, error: undefined });
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("IPC: main window only, known formats only, authorised audio files, and one folder from main's own dialog", async () => {
  const handlers = new Map();
  let dialogResult = { canceled: true, filePaths: [] };
  const dialogs = [];
  const revealed = [];
  const mainFrame = {};
  const window = { isDestroyed: () => false, webContents: { mainFrame, send: () => undefined } };
  const electron = {
    app: { on: () => undefined },
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    dialog: { showOpenDialog: async (_window, options) => { dialogs.push(options); return dialogResult; } },
    shell: { showItemInFolder: file => revealed.push(file) }
  };
  const file = path.join(root, "dist-electron/ipc/audioConvertIpc.js");
  delete require.cache[file];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return request === "electron" ? electron : originalLoad.call(this, request, ...rest); };
  let instance;
  try {
    instance = require(file).registerAudioConvertIpc({
      getMainWindow: () => window,
      trusted: event => event.sender === window.webContents && event.senderFrame === mainFrame,
      authorisedAudio: async input => {
        if (typeof input !== "string" || !/^d:\\music\\[ab]\.flac$/i.test(input)) throw new Error("音源未授权 / Audio source is not authorised");
        return input;
      },
      ffmpeg: () => "ffmpeg.exe",
      log: () => undefined
    });
  } finally { Module._load = originalLoad; }
  const trustedEvent = { sender: window.webContents, senderFrame: mainFrame };
  const start = handlers.get("convert:start");
  const one = (file, duration) => [{ path: file, duration }];
  assert.deepEqual(await start({ sender: {}, senderFrame: {} }, one("D:\\music\\a.flac"), "mp3"), { ok: false, error: "UNTRUSTED_SENDER" });
  assert.deepEqual(await start(trustedEvent, one("D:\\music\\a.flac"), "exe"), { ok: false, error: "CONVERT_FORMAT" });
  for (const items of ["D:\\music\\a.flac", [], Array.from({ length: 10001 }, () => ({ path: "D:\\music\\a.flac" })), null])
    assert.deepEqual(await start(trustedEvent, items, "mp3"), { ok: false, error: "CONVERT_ITEMS" });
  assert.match((await start(trustedEvent, one("C:\\Windows\\win.ini"), "mp3")).error, /未授权/);
  assert.match((await start(trustedEvent, [{ path: "C:\\Windows\\win.ini" }, null, { path: 5 }], "mp3")).error, /未授权/);
  assert.equal(dialogs.length, 0, "no dialog before the checks pass");
  assert.deepEqual(await start(trustedEvent, one("D:\\music\\a.flac", 12), "mp3", "选择位置"), { ok: false, canceled: true });
  assert.equal(dialogs[0].defaultPath, "D:\\music");
  assert.equal(dialogs[0].title, "选择位置");
  assert.deepEqual(dialogs[0].properties, ["openDirectory", "createDirectory"]);
  const queued = [];
  instance.enqueueMany = (jobs, rejected) => queued.push({ jobs, rejected });
  dialogResult = { canceled: false, filePaths: ["E:\\converted"] };
  assert.deepEqual(await start(trustedEvent, one("D:\\music\\a.flac", 225.5), "flac"), { ok: true, queued: 1, rejected: 0 });
  assert.deepEqual(queued[0], { jobs: [{ source: "D:\\music\\a.flac", folder: "E:\\converted", format: "flac", duration: 225.5 }], rejected: [] });
  // A batch: playlist order, one dialog, the same file once, unreadable files counted as failed.
  const batch = [{ path: "D:\\music\\b.flac", duration: 1 }, { path: "C:\\Windows\\win.ini" }, { path: "D:\\music\\a.flac", duration: Number.NaN }, { path: "d:\\MUSIC\\b.flac" }];
  assert.deepEqual(await start(trustedEvent, batch, "wav"), { ok: true, queued: 2, rejected: 1 });
  assert.equal(dialogs.length, 3, "one folder for the whole batch");
  assert.equal(dialogs[2].defaultPath, "E:\\converted", "the last folder is offered next time");
  assert.deepEqual(queued[1].jobs.map(job => [job.source, job.duration]), [["D:\\music\\b.flac", 1], ["D:\\music\\a.flac", undefined]]);
  assert.equal(queued[1].rejected.length, 1);
  assert.equal(queued[1].rejected[0].source, "C:\\Windows\\win.ini");
  // A second start while the first still waits for its folder is refused.
  let pick;
  dialogResult = new Promise(resolve => { pick = resolve; });
  const first = start(trustedEvent, one("D:\\music\\a.flac"), "ogg");
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await start(trustedEvent, one("D:\\music\\b.flac"), "ogg"), { ok: false, error: "CONVERT_BUSY" });
  pick({ canceled: true, filePaths: [] });
  assert.deepEqual(await first, { ok: false, canceled: true });
  dialogResult = { canceled: true, filePaths: [] };
  assert.deepEqual(await start(trustedEvent, one("D:\\music\\b.flac"), "ogg"), { ok: false, canceled: true }, "free again afterwards");
  assert.equal(await handlers.get("convert:state")({ sender: {}, senderFrame: {} }), undefined);
  await handlers.get("convert:reveal")(trustedEvent);
  assert.deepEqual(revealed, [], "nothing to reveal before a file is written");
});

test("real ffmpeg: a 24-bit FLAC with cover and Chinese tags converts to all six formats", { skip: !fs.existsSync(ffmpeg) && "bundled ffmpeg not present" }, async () => {
  const folder = temporaryFolder();
  try {
    const wav = path.join(folder, "tone.wav"), cover = path.join(folder, "cover.jpg"), source = path.join(folder, "测试 歌.flac");
    const quiet = { windowsHide: true, stdio: "ignore" };
    execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=1000:d=2:r=96000", "-ac", "2", "-c:a", "pcm_s24le", wav], quiet);
    execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", cover], quiet);
    execFileSync(ffmpeg, ["-v", "error", "-y", "-i", wav, "-i", cover, "-map", "0:a", "-map", "1:v", "-c:a", "flac", "-c:v", "copy",
      "-disposition:v", "attached_pic", "-metadata", "title=测试歌", "-metadata", "artist=测试者", source], quiet);
    const output = path.join(folder, "out");
    fs.mkdirSync(output);
    const { spawn } = require("node:child_process");
    const states = [];
    const instance = new converter.AudioConverter({
      ffmpeg: () => ffmpeg,
      probe: input => new Promise(resolve => {
        require("node:child_process").execFile(ffmpeg, ["-hide_banner", "-nostdin", "-i", input, "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
          { windowsHide: true }, (_error, _stdout, stderr) => resolve(String(stderr)));
      }),
      run: (executable, args, onStdout) => new Promise((resolve, reject) => {
        const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let stderr = "";
        child.stdout.setEncoding("utf8").on("data", onStdout);
        child.stderr.setEncoding("utf8").on("data", text => { stderr += text; });
        child.on("close", code => code === 0 ? resolve() : reject(new Error(stderr)));
      }),
      onState: state => states.push(state),
      log: () => undefined
    });
    for (const format of converter.CONVERT_FORMATS) instance.enqueue({ source, folder: output, format });
    for (let i = 0; i < 600 && (instance.busy || !states.length); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(states.at(-1).failed, 0, states.at(-1).error);
    assert.equal(states.at(-1).done, 6);
    assert.deepEqual(fs.readdirSync(output).sort(), ["测试 歌.flac", "测试 歌.m4a", "测试 歌.mp3", "测试 歌.ogg", "测试 歌.opus", "测试 歌.wav"]);
    const probe = name => { try { execFileSync(ffmpeg, ["-hide_banner", "-i", path.join(output, name)], { windowsHide: true, stdio: "pipe" }); return ""; } catch (error) { return String(error.stderr); } };
    for (const name of fs.readdirSync(output)) {
      const report = probe(name);
      assert.match(report, /title\s*:\s*测试歌/, `${name} keeps the title`);
      assert.match(report, /Duration: 00:00:0[12]/, `${name} has the audio`);
    }
    for (const name of ["测试 歌.mp3", "测试 歌.m4a", "测试 歌.flac"]) assert.match(probe(name), /Video: mjpeg.*attached pic/, `${name} keeps the cover`);
    assert.match(probe("测试 歌.flac"), /96000 Hz, stereo, s32 \(24 bit\)/);
    assert.match(probe("测试 歌.wav"), /pcm_s24le/);
    assert.match(probe("测试 歌.mp3"), /48000 Hz/);
    assert.equal(states.at(-1).lastOutput, "测试 歌.opus");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("wiring: preload bridge, main registration, playlist menu for local audio only, toast in the stack, three languages", () => {
  const preload = read("electron/preload.ts");
  for (const channel of ["convert:start", "convert:cancel", "convert:state", "convert:reveal"]) assert.ok(preload.includes(`"${channel}"`), channel);
  const main = read("electron/main.ts");
  assert.match(main, /registerAudioConvertIpc\(\{ getMainWindow: \(\) => mainWindow, trusted: trustedCacheRequest, authorisedAudio, ffmpeg: findFfmpeg,/);
  const table = read("src/components/PlaylistTable.tsx");
  // Right-click converts the selection's local audio files; no menu when there are none.
  assert.match(table, /const convertible = picked\.filter\(canConvertTrack\);\s*if \(!convertible\.length\) return;/);
  assert.match(readAppSource(), /<ToastStack>[\s\S]*<ConvertToast \/>[\s\S]*<\/ToastStack>/);
  const feature = read("src/features/audioConvert/audioConvert.ts");
  assert.match(feature, /track\?\.sourcePath && !track\.missing && !isVideoTrack\(track\) && !isOnlineStreamTrack\(track\)/);
  const messagesSource = read("src/i18n/audioConvert.ts");
  const keys = language => [...messagesSource.split(`"${language}": {`)[1].split("\n  }")[0].matchAll(/"((?:convert|playlistSelection)\.[\w.]+)"/g)].map(match => match[1]).sort();
  assert.ok(keys("zh-CN").length >= 18);
  assert.deepEqual(keys("en-US"), keys("zh-CN"));
  assert.deepEqual(keys("ja-JP"), keys("zh-CN"));
  for (const format of converter.CONVERT_FORMATS) assert.ok(keys("zh-CN").includes(`convert.format.${format}`), format);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) assert.ok(read("src/i18n/index.ts").includes(`...audioConvertMessages["${language}"]`), language);
  assert.match(read("src/styles/appearance/chrome.css"), /\.toast-stack :is\([^)]*\.convert-toast\)/);
});
