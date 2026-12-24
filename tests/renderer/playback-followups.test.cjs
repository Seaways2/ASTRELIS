// Renderer follow-ups of the test report: a lost native host or output device
// (A01/A02), a video that failed to open (LV02), unplayable sources (LA06),
// .wv/.tta (LL13), scan failure reports (LL01/B03), drive and junction roots
// (B01/B03), a queue that failed to restore (P01/S03) and plug-in rack refusals (S05).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");
const { createPlayback, mountHook, settle: settleHooks } = require("./helpers/hook-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const transpile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loadModule = (file, globals = {}) => {
  const module = { exports: {} };
  vm.runInNewContext(transpile(read(file)), { exports: module.exports, module, require, ...globals });
  return module.exports;
};
const i18nCache = {};
function loadI18n(name = "index", language = "zh-CN") {
  const key = `${name}:${language}`;
  if (i18nCache[key]) return i18nCache[key];
  const module = { exports: {} };
  vm.runInNewContext(transpile(read(`src/i18n/${name}.ts`)), {
    exports: module.exports, module,
    require: id => id === "react" ? {} : loadI18n(id.replace("./", ""), language),
    localStorage: { getItem: () => language, setItem() {} }, navigator: { language }, document: { documentElement: {} }, window: { addEventListener() {} }
  });
  return i18nCache[key] = module.exports;
}
const translator = language => loadI18n("index", language);
const music = id => ({ ...makeTrack(id), sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac`, format: "FLAC" });
const prepare = async source => ({ ok: true, url: `prepared:${source}`, path: source });

test("a lost host, a missing device and a substitute device are told apart (A01/A02)", () => {
  const notice = loadModule("src/utils/nativeEngineNotice.ts");
  const t = (key, values = {}) => `${key}${Object.keys(values).length ? JSON.stringify(values) : ""}`;
  const lost = { ok: false, error: "NATIVE_ENGINE_LOST: exit 3221225477", engineLost: true, engineLossCount: 1, suspectPlugins: ["fx1"] };
  assert.equal(notice.isNativeEngineLost(lost), true);
  assert.equal(notice.isNativeEngineLost({ ok: true, deferred: true, engineLost: true }), false, "a deferred pause did not fail");
  assert.equal(notice.isNativeEngineLost({ ok: false, error: "LOAD_FAILED" }), false);
  assert.equal(notice.isNativeEngineLost(Object.assign(new Error("NATIVE_ENGINE_LOST: crash"), { nativeReply: lost })), true);
  assert.equal(notice.isNativeEngineLost(new Error("NATIVE_ENGINE_LOST: crash")), true);
  assert.equal(notice.isNativeEngineLost(new Error("原生播放失败")), false);

  const name = id => ({ fx1: "Crashy EQ", fx2: "Comp" })[id] || id;
  assert.equal(notice.nativeEngineLostNotice(t, lost, name), "native.engineLost", "one loss names no plug-in");
  assert.equal(notice.nativeEngineLostNotice(t, { ...lost, engineLossCount: 2, suspectPlugins: ["fx1", "fx2", "fx1", 7] }, name),
    'native.engineLostPlugins{"count":2,"plugins":"Crashy EQ, Comp"}');
  assert.equal(notice.nativeEngineLostNotice(t, { ...lost, engineLossCount: 3, suspectPlugins: [] }, name), "native.engineLost");
  assert.equal(notice.nativeEngineLostNotice(t, undefined, name), "native.engineLost");

  assert.equal(notice.nativeOutputNotice(t, { ok: true }), null);
  assert.equal(notice.nativeOutputNotice(t, lost), null, "only a working backend reports its output");
  assert.deepEqual({ ...notice.nativeOutputNotice(t, { ok: true, outputDegraded: true, outputState: "no-device", outputError: "NATIVE_OUTPUT_DEVICE_LOST" }) },
    { id: "device-lost", text: "native.outputDeviceLost", persistent: true });
  assert.equal(notice.nativeOutputNotice(t, { ok: true, outputDegraded: true, outputState: "stalled", outputError: "NATIVE_OUTPUT_STALLED" }).id, "stalled");
  const fallback = notice.nativeOutputNotice(t, { ok: true, outputDegraded: true, outputState: "fallback-device", outputDevice: "Realtek", expectedOutputDevice: "TV (HDMI)" });
  assert.equal(fallback.persistent, false);
  assert.equal(fallback.text, 'native.outputFallback{"expected":"TV (HDMI)","device":"Realtek"}');
  assert.notEqual(fallback.id, notice.nativeOutputNotice(t, { ok: true, outputDegraded: true, outputState: "fallback-device", outputDevice: "Speakers", expectedOutputDevice: "TV (HDMI)" }).id);
  assert.equal(notice.nativeOutputNotice(t, { ok: true, outputDegraded: true, outputState: "fallback-device", outputDevice: "Realtek" }).text,
    'native.outputFallbackUnnamed{"device":"Realtek"}');

  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    const { translate } = translator(language);
    for (const key of ["native.engineLost", "native.outputDeviceLost", "native.outputStalled", "native.outputNotice"])
      assert.ok(translate(key) !== key && translate(key).trim(), `${language} ${key}`);
    assert.match(translate("native.engineLostPlugins", { count: 2, plugins: "Crashy EQ" }), /Crashy EQ/);
    assert.match(translate("native.outputFallback", { expected: "TV", device: "Realtek" }), /TV[\s\S]*Realtek/);
  }
});

const nativeFlac = id => ({ id, name: id, format: "FLAC", url: `url:${id}`, sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac` });
const LOST = { ok: false, error: "NATIVE_ENGINE_LOST", engineLost: true };
const playsNative = async options => {
  const player = createPlayback({ tracks: [nativeFlac("A"), nativeFlac("B")], state: { playing: true }, ...options, props: { nativePlayback: true, ...options.props } });
  await player.settle();
  return player;
};
const loads = player => player.commands().filter(type => type === "load").length;

test("App stops on a lost host once, reloads on Play and never treats a missing device as a lost backend (A01/A02)", async () => {
  // Main answers every later status of a lost direct (HDMI) host the same
  // way, so a loss comes before the generic failure and the HDMI branch.
  for (const hdmiDirect of [false, true]) {
    let status = LOST;
    const player = await playsNative({ props: { hdmiDirect }, reply: command => command.type === "status" ? status : { ok: true } });
    player.window.desktop.library.prepareDirect = async () => ({ ok: true });
    assert.equal(loads(player), 1);
    player.notices.length = 0;
    for (let poll = 0; poll < 3; poll++) { await player.window.run("interval"); await player.settle(); }
    assert.deepEqual(player.notices, ["native.engineLost"], "said once, and nothing else");
    assert.equal(player.of("unavailable").length, 1);
    assert.equal(player.s().playing, false);
    assert.equal(player.commands().filter(type => type === "status").length, 1, "the poll no longer addresses the dead host");
    assert.equal(player.playback.localNativeReady.current, false);
    assert.deepEqual(player.directLabels, hdmiDirect ? [""] : []);
    // The loss seen by another command under the same request is not told again.
    const token = player.token();
    player.playback.handleNativePlayFailure(token, new Error("NATIVE_ENGINE_LOST"));
    assert.equal(player.notices.length, 1);
    // Play on the lost request loads it again, as a new request.
    status = { ok: true, position: 1, duration: 200 };
    player.s().setPlaying(true);
    await player.settle();
    assert.equal(loads(player), 2);
    assert.notEqual(player.token(), token);
    assert.equal(player.s().playing, true);
  }
});

test("a host lost while loading is not the file's fault: no skip to the next entry (A01)", async () => {
  const player = await playsNative({ state: { playing: false }, reply: command => command.type === "load" ? LOST : { ok: true },
    desktop: { library: { prepare: async source => ({ ok: true, url: `url:${source}`, path: source }) } } });
  player.notices.length = 0;
  await player.s().playTrack(0, { navigateToNowPlaying: false, skipMissing: 2 });
  await player.settle();
  assert.deepEqual([player.s().currentIndex, player.s().playing, player.notices], [0, false, ["native.engineLost"]]);
});

test("a missing output device keeps the backend and its play state, and is told once per condition (A02)", async () => {
  let status = { ok: true, position: 1, duration: 200, outputError: "NATIVE_OUTPUT_DEVICE_LOST" };
  const player = await playsNative({ reply: command => command.type === "status" ? status : { ok: true } });
  await player.window.run("interval"); await player.window.run("interval");
  assert.deepEqual(player.outputNotices.map(notice => notice.id), ["device-lost"]);
  status = { ok: true, position: 2, duration: 200 };
  await player.window.run("interval"); await player.window.run("interval");
  assert.deepEqual(player.outputNotices.slice(1), [null], "and cleared when the device is back");
  assert.deepEqual([player.of("unavailable"), player.notices, player.s().playing], [[], [], true]);
});

test("a host lost while another track is being prepared stops only once that choice settles (A01)", async () => {
  let failPrepare;
  const player = await playsNative({ reply: command => command.type === "status" ? LOST : { ok: true },
    desktop: { library: { prepare: () => new Promise(resolve => { failPrepare = () => resolve({ ok: false, error: "cannot decode" }); }) } } });
  void player.s().playTrack(1);
  await player.settle();
  await player.window.run("interval"); await player.settle();
  // Stopping now would cancel the pending choice.
  assert.deepEqual([player.s().playing, player.s().hasPendingPlay(), player.notices], [true, true, []]);
  assert.deepEqual(player.window.delays("timeout"), [250]);
  await player.window.run("timeout");
  assert.deepEqual([player.s().playing, player.window.delays("timeout")], [true, [250]], "still pending: it waits on");
  failPrepare();
  await player.settle();
  await player.window.run("timeout"); await player.settle();
  assert.deepEqual([player.s().playing, player.notices], [false, ["native.engineLost"]]);
  // The lost request stayed current: Play loads it on a new host.
  const before = loads(player);
  player.s().setPlaying(true);
  await player.settle();
  assert.equal(loads(player), before + 1);
});

test("a native start that answers {ok:false} stops with its message, or as a lost host with its reply (A01)", async () => {
  for (const [answer, notice] of [
    [{ ok: false, error: "device busy" }, "device busy"],
    [{ ...LOST, engineLossCount: 2, suspectPlugins: ["reverb"] }, "native.engineLostPlugins:2,Reverb"]
  ]) {
    let play = { ok: true };
    const player = await playsNative({ reply: command => command.type === "play" ? play : { ok: true } });
    player.rack.rack = [{ formatSpecificPluginId: "reverb", name: "Reverb" }];
    player.s().setPlaying(false);
    await player.settle();
    play = answer;
    player.s().setPlaying(true);
    await player.settle();
    assert.deepEqual([player.s().playing, player.notices], [false, [notice]]);
  }
  // 2.18.40: the text is a ToastText (clamped, full text as tooltip, click to expand).
  assert.match(readAppSource(), /<Volume2 \/><div><b>\{t\("native\.outputNotice"\)\}<\/b><ToastText text=\{outputNotice\.text\} \/>/);
});

test("a native source that cannot be loaded skips on auto-advance and is reported again on Play (LA06)", async () => {
  const reply = command => command.type === "load" && command.path !== "C:/B.flac" ? { ok: false, error: "unreadable" } : { ok: true };
  const desktop = { library: { prepare: async source => ({ ok: true, url: `url:${source}`, path: source }) } };
  // Chosen (no skip budget): it stops with the reason, and Play says so again.
  const chosen = await playsNative({ reply, desktop });
  assert.deepEqual([chosen.s().playing, chosen.notices], [false, ["unreadable"]]);
  assert.match(chosen.consoleErrors[0], /^\[playback\] native load failed for C:\/A\.flac: unreadable/);
  chosen.s().setPlaying(true);
  await chosen.settle();
  assert.deepEqual([chosen.s().playing, chosen.notices, loads(chosen)], [false, ["unreadable", "playback.failed:A"], 1]);
  // Automatic advance: on to the next entry.
  const automatic = await playsNative({ reply, desktop, state: { playing: false } });
  automatic.notices.length = 0;
  await automatic.s().playTrack(0, { navigateToNowPlaying: false, skipMissing: 2 });
  await automatic.settle();
  assert.equal(automatic.s().tracks[automatic.s().currentIndex].id, "B");
  assert.deepEqual([automatic.s().playing, automatic.notices], [true, ["playback.failedSkipped:A"]]);
  // Paused, it is no reason to move on.
  const paused = await playsNative({ reply, desktop, state: { playing: false } });
  assert.deepEqual([paused.s().currentIndex, paused.s().playing, paused.notices], [0, false, ["unreadable"]]);
});

test("a native load that fails while another track is being prepared leaves that choice alone (LA06)", async () => {
  let failLoad;
  const player = await playsNative({ reply: command => command.type === "load" ? new Promise(resolve => { failLoad = () => resolve({ ok: false, error: "unreadable" }); }) : { ok: true },
    desktop: { library: { prepare: () => new Promise(() => {}) } } });
  void player.s().playTrack(1);
  await player.settle();
  failLoad();
  await player.settle();
  assert.deepEqual([player.s().hasPendingPlay(), player.s().playing, player.notices], [true, false, []]);
});

test("Play after a video failed to open opens it again; its error text has one prefix (LV02)", async () => {
  assert.doesNotMatch(readAppSource(), /setDeviceError\(String\(error\)\)/);
  let opened = { ok: false, error: "Error: Error: no such file" };
  const player = createPlayback({ tracks: [{ id: "V", name: "V", format: "MKV", mediaKind: "video", url: "", sourcePath: "C:/V.mkv" }],
    state: { playing: true, currentTime: 30 }, props: { videoActive: true }, video: { open: () => opened } });
  await player.settle();
  assert.deepEqual([player.s().playing, player.notices], [false, ["no such file"]]);
  const token = player.token(), opens = () => player.of("video").filter(entry => entry[1] === "open").length;
  assert.equal(opens(), 1);
  // Reopened as a new request from the same position: playTrack of the
  // current entry would start from the top and drop its bookmark.
  opened = { ok: true };
  player.s().setPlaying(true);
  await player.settle();
  assert.equal(opens(), 2);
  assert.notEqual(player.token(), token);
  assert.deepEqual([player.s().playing, player.s().currentTime], [true, 30]);
  assert.deepEqual(player.of("video").filter(entry => entry[1] === "seek").map(entry => entry[2]), [30]);
});

test("reloading the current entry is a new play request from the same position", async () => {
  const { store } = loadPlayerStore({ desktop: { library: { prepare } } });
  const s = () => store.getState();
  s().reloadCurrentTrack();
  assert.equal(s().localPlayRequest, 0, "nothing to reload");
  s().addQueueTracks(["A", "B"].map(music));
  await s().playTrack(1); s().setTiming(73, 200);
  const request = s().localPlayRequest;
  s().reloadCurrentTrack();
  assert.equal(s().localPlayRequest, request + 1);
  assert.equal(s().tracks[s().currentIndex].id, "B");
  assert.equal(s().currentTime, 73);
  assert.equal(s().playing, true);
  // Choosing the current entry again starts it from the top (why LV02 and
  // a lost host reload instead).
  await s().playTrack(s().currentIndex);
  assert.equal(s().currentTime, 0);
});

test(".wv and .tta are imported and prepared like the other decoded formats (LL13)", async () => {
  const { exports } = loadPlayerStore();
  for (const name of ["a.wv", "b.TTA", "c.flac", "d.aiff", "e.eac3"]) assert.match(name, exports.AUDIO_FILE_PATTERN, name);
  for (const name of ["a.mp4", "b.txt", "c.wvx"]) assert.doesNotMatch(name, exports.AUDIO_FILE_PATTERN, name);
  for (const name of ["a.ape", "b.dsf", "c.wma", "d.dts", "e.ac3", "f.eac3", "g.wv", "h.tta", "i.aiff", "j.aif"]) assert.match(name, exports.WEB_DECODED_AUDIO_PATTERN, name);
  for (const name of ["a.flac", "b.mp3", "c.wav"]) assert.doesNotMatch(name, exports.WEB_DECODED_AUDIO_PATTERN, name);
  // The lists match the main process: what it scans, and what prepare decodes.
  const formats = read("electron/library/media/audioFormats.ts");
  const audio = formats.slice(formats.indexOf("AUDIO_EXTENSIONS"), formats.indexOf("]);"));
  for (const extension of audio.match(/\.[a-z0-9]+/g)) assert.match(`x${extension}`, exports.AUDIO_FILE_PATTERN, extension);
  const main = read("electron/audioSources.ts");
  const decoded = main.match(/const ffmpegDecodedExtensions = \[([^\]]+)\]/)[1].match(/\.[a-z0-9]+/g);
  for (const extension of decoded) assert.match(`x${extension}`, exports.WEB_DECODED_AUDIO_PATTERN, extension);
  assert.match(readAppSource(), /\.eac3,\.wv,\.tta" hidden/);

  const prepared = [];
  const harness = loadPlayerStore({ desktop: { library: { prepare: async source => { prepared.push([source, harness.store.getState().libraryError]); return { ok: true, url: `wav:${source}`, path: `${source}.wav` }; } } } });
  harness.store.getState().addQueueTracks([{ ...music("W"), sourcePath: "C:/W.wv", nativePath: undefined, format: "WV" }]);
  await harness.store.getState().playTrack(0);
  assert.deepEqual(prepared, [["C:/W.wv", "正在准备 HiFi 音源…"]]);
});

test("scan failures are reported by kind and in the selected language (LL01/B03)", () => {
  const { exports } = loadPlayerStore();
  const message = exports.libraryScanMessage;
  const complete = { rootId: "r", path: "D:\\Music", status: "complete", scannedFiles: 3, skippedFiles: 0, unreadableDirectories: [] };
  assert.equal(message({ roots: [complete], failures: [] }), "");
  const failures = [
    { stage: "stat", path: "D:\\Music\\empty.mp3", code: "EMPTY_FILE", message: "" },
    { stage: "stat", path: "D:\\Music\\zero.flac", code: "EMPTY_FILE", message: "" },
    { stage: "metadata", path: "D:\\Music\\garbage.flac", code: "NO_AUDIO_STREAM", message: "" },
    { stage: "metadata", path: "D:\\Music\\odd.mp3", code: "UNKNOWN", message: "" }
  ];
  assert.equal(message({ roots: [{ ...complete, skippedFiles: 2 }], failures }),
    "2 个文件无法读取或是空文件，已跳过；1 个文件没有可读取的音频内容，可能已损坏；1 个文件的标签未能完整读取，旧分类信息已尽量保留");
  // A root that is partial only because a junction leads out of the library.
  const link = { stage: "directory", path: "D:\\Music\\Elsewhere", code: "ELINKOUTSIDE", message: "" };
  const linked = { ...complete, status: "partial", skippedFiles: 1, unreadableDirectories: ["D:\\Music\\Elsewhere"] };
  assert.equal(message({ roots: [linked], failures: [link] }), "1 个链接指向媒体库之外，已跳过");
  // Plus an unreadable folder: that root did not finish.
  const denied = { stage: "directory", path: "D:\\Music\\Locked", code: "EPERM", message: "" };
  assert.equal(message({ roots: [{ ...linked, unreadableDirectories: ["D:\\Music\\Elsewhere", "D:\\Music\\Locked"] }], failures: [link, denied] }),
    "1 个音乐目录未完整扫描，旧曲目已安全保留；1 个链接指向媒体库之外，已跳过");
  // Plus an unreadable file (stat error, not an empty file).
  assert.match(message({ roots: [linked], failures: [link, { stage: "stat", path: "D:\\Music\\a.mp3", code: "EBUSY", message: "" }] }), /^1 个音乐目录未完整扫描/);
  assert.equal(message({ roots: [{ ...complete, status: "offline" }], failures: [{ stage: "root", path: "D:\\Music", code: "ENOENT", message: "" }] }),
    "1 个音乐目录未完整扫描，旧曲目已安全保留");

  const combined = message({ roots: [{ ...linked, unreadableDirectories: ["D:\\Music\\Elsewhere", "D:\\Music\\Locked"] }], failures: [link, denied, ...failures] });
  for (const language of ["en-US", "ja-JP"]) {
    const translated = translator(language).translateMessage(combined);
    assert.doesNotMatch(translated, /[个已旧]/, `${language}: ${translated}`);
    for (const count of ["1", "2"]) assert.ok(translated.includes(count), `${language} keeps the counts`);
  }
  assert.equal(translator("en-US").translateMessage("1 个链接指向媒体库之外，已跳过"), "1 links point outside the media library and were skipped");
  assert.equal(translator("zh-CN").translateMessage(combined), combined);
  assert.equal(translator("en-US").translateMessage("未知；文本"), "未知；文本", "unknown parts are left alone");
});

test("drive roots keep their separator and junction sub-roots are not folded away (B01/B03)", async () => {
  const { sanitizeLibraryFolders, libraryFolderPath } = loadModule("src/utils/libraryCoverMerge.ts");
  assert.equal(libraryFolderPath("E:"), "E:\\");
  assert.equal(libraryFolderPath("e:/"), "e:\\");
  assert.equal(libraryFolderPath("D:\\Music\\"), "D:\\Music");
  // The snapshot of a library with a junction kept as its own root.
  assert.deepEqual([...sanitizeLibraryFolders(["D:\\Music", "D:\\Music\\Classical", "E:\\", "d:/music/"])], ["D:\\Music", "D:\\Music\\Classical", "E:\\"]);
  // The store shows and rescans them sanitized.
  const rescanned = [];
  const folders = ["D:\\Music", "D:\\Music\\Classical", "e:/", "d:/music/"], clean = ["D:\\Music", "D:\\Music\\Classical", "e:\\"];
  const { store } = loadPlayerStore({ modules: { "src/utils/libraryCoverMerge": undefined }, desktop: { library: {
    load: async () => ({ status: "ok", tracks: [], folders, revision: 1 }), loadDerivedIndex: async () => null,
    onScanProgress: () => () => {}, rescan: async paths => { rescanned.push(paths); return null; }
  } } });
  await store.getState().hydrateLibrary();
  assert.deepEqual(store.getState().libraryFolders, clean);
  store.setState({ libraryFolders: folders });
  await store.getState().rescanLibrary();
  assert.deepEqual(rescanned, [clean]);
});

test("a saved queue that fails to load is kept until the playlist is changed on purpose (P01/S03)", async () => {
  // Reading the files (openFiles) no longer belongs to restoring: the saved
  // entries are shown as saved and refreshed afterwards (queue-restore-refresh test).
  for (const failure of ["load"]) {
    const saves = [];
    const desktop = {
      library: { prepare, openFiles: async paths => {
        if (failure === "openFiles" && paths.length > 1) throw new Error("LIBRARY_INVALID_SCHEMA");
        return { tracks: paths.map(file => music(path.basename(file, ".flac"))).map(track => ({ ...track, sourcePath: `C:/${track.id}.flac` })), errors: [] };
      } },
      queue: { load: async () => { if (failure === "load") throw new Error("queue file unreadable"); return { kind: "music", tracks: ["A", "B"].map(music), selection: {}, bookmarks: {} }; },
        save: snapshot => saves.push(snapshot) }
    };
    const h = loadPlayerStore({ desktop });
    const s = () => h.store.getState();
    h.store.setState({ libraryTracks: [music("L")] });
    const originalError = console.error;
    console.error = () => {};
    let restored;
    try {
      const restoring = s().restoreQueues();
      await s().openExternalFiles(["C:/X.flac"]);
      restored = await restoring;
    } finally { console.error = originalError; }
    assert.equal(restored, false, `${failure}: App shows the notice when restoring reports a failure`);
    assert.equal(s().tracks[s().currentIndex].id, "X", "the opened file plays");
    h.flush(); h.events.beforeunload();
    assert.equal(saves.length, 0, `${failure}: the queue file is not replaced by the opened file`);
    await s().enqueueLibraryTrack("L");
    h.flush();
    assert.deepEqual(saves.at(-1).tracks.map(track => track.id), ["X", "L"], `${failure}: a deliberate change is saved`);
  }
  for (const language of ["en-US", "ja-JP"])
    assert.doesNotMatch(translator(language).translateMessage("上次的播放队列未能恢复，原队列文件已保留；调整播放列表之后才会保存新的队列"), /[队恢]/);
  for (const restored of [false, true]) {
    const notices = [], store = { hydrateLibrary() {}, restoreQueues: async () => restored };
    mountHook({ file: "src/hooks/usePlayerStartup", globals: { window: {} }, stubs: { "src/stores/playerStore": { usePlayerStore: { getState: () => store } },
      "src/stores/vstRackStore": { useVstRackStore: { getState: () => ({ initialize() {} }) } } } },
    { state: { activePage: "nowPlaying" }, setDeviceError: message => notices.push(message), t: key => key });
    await settleHooks();
    assert.deepEqual(notices, restored ? [] : ["queue.restoreFailed"]);
  }
  // Nothing saved yet is no failure.
  const fresh = loadPlayerStore({ desktop: { library: { prepare }, queue: { load: async () => null, save() {} } } });
  assert.equal(await fresh.store.getState().restoreQueues(), true);
});

function loadVstStore(command, scan, vst = {}) {
  const storage = new Map([["auralis.vst.enabled", "false"]]);
  const module = { exports: {} };
  const calls = { scans: [], racks: 0, editors: 0 };
  vm.runInNewContext(transpile(read("src/stores/vstRackStore.ts")), {
    exports: module.exports, module, require, CustomEvent: class {},
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    window: { clearTimeout() {}, setTimeout() { return 0; }, dispatchEvent() {},
      desktop: {
        nativeAudio: { command: async request => { if (request.type === "rack") calls.racks++; return command(request, calls); } },
        vst: { scan: async retry => { calls.scans.push(retry); return scan(); },
          ...(vst.openEditor ? { openEditor: async (...args) => { calls.editors++; return vst.openEditor(calls, ...args); } } : {}) }
      } }
  });
  return { store: module.exports.useVstRackStore, calls };
}
const emptyCatalog = () => ({ modules: [], descriptors: [], directories: [], quarantines: [], session: null });

test("a rack refused as not scanned is rescanned once and applied again; refusals read as messages (S05)", async () => {
  // The module changed since its scan: one rescan brings the cache up to date.
  const healed = loadVstStore((request, calls) => calls.racks === 1 ? { ok: false, error: "PLUGIN_NOT_SCANNED" } : { ok: true }, emptyCatalog);
  await healed.store.getState().toggleNativeEngine();
  // A changed module misses the scan cache anyway; quarantined modules (that
  // crashed or hung the scanner) are retried only on the user's Rescan.
  assert.deepEqual(healed.calls.scans, [false], "one rescan that leaves quarantined modules alone");
  assert.equal(healed.calls.racks, 2, "the rack is applied again");
  assert.equal(healed.store.getState().runtimeReady, true);
  assert.equal(healed.store.getState().error, "");

  const refused = loadVstStore(() => ({ ok: false, error: "PLUGIN_NOT_SCANNED" }), emptyCatalog);
  await refused.store.getState().toggleNativeEngine();
  assert.deepEqual(refused.calls.scans, [false], "never more than one rescan");
  assert.equal(refused.calls.racks, 2);
  assert.equal(refused.store.getState().runtimeReady, false);
  assert.equal(refused.store.getState().error, "该插件尚未通过扫描，请先重新扫描插件");

  for (const [code, text] of [["PLUGIN_DISABLED", "该插件已被停用或隔离，请在插件列表中恢复后再使用"], ["INVALID_PLUGIN_RACK", "插件机架配置无效"],
    ["PLUGIN_PATH_INVALID", "插件路径无效，已拒绝加载"], ["PLUGIN_FORMAT_UNAVAILABLE", "该插件格式尚未提供可用的原生运行适配器"], ["constructor", "constructor"]]) {
    const rejected = loadVstStore(() => ({ ok: false, error: code }), emptyCatalog);
    await rejected.store.getState().toggleNativeEngine();
    assert.deepEqual(rejected.calls.scans, [], `${code}: no rescan`);
    assert.equal(rejected.store.getState().error, text, code);
  }
  // The standalone editor (Native off) and removing a plug-in read main's
  // refusals as messages too; the editor gets the same single rescan.
  const rackItem = { id: "p1", formatSpecificPluginId: "fx1", stablePluginUid: "u1", moduleFingerprint: "m1", path: "C:/fx.vst3", name: "FX", enabled: true };
  for (const [code, text] of [["PLUGIN_DISABLED", "该插件已被停用或隔离，请在插件列表中恢复后再使用"], ["PLUGIN_PATH_INVALID", "插件路径无效，已拒绝加载"]]) {
    const editor = loadVstStore(() => ({ ok: true }), emptyCatalog, { openEditor: () => ({ ok: false, error: code }) });
    await editor.store.getState().openEditor(rackItem);
    assert.equal(editor.store.getState().error, text, `editor ${code}`);
    assert.deepEqual(editor.calls.scans, [], `editor ${code}: no rescan`);

    const removal = loadVstStore(request => request.type === "state-remove" ? { ok: false, error: code } : { ok: true }, emptyCatalog);
    removal.store.setState({ rack: [rackItem] });
    await removal.store.getState().removeFromRack("p1", false);
    assert.equal(removal.store.getState().error, text, `remove ${code}`);
  }
  // Main sends PLUGIN_NOT_SCANNED for the editor as its text already.
  const unscanned = loadVstStore(() => ({ ok: true }), emptyCatalog,
    { openEditor: calls => calls.editors === 1 ? { ok: false, error: "该插件尚未通过扫描，请先重新扫描插件" } : { ok: true } });
  await unscanned.store.getState().openEditor(rackItem);
  assert.deepEqual(unscanned.calls.scans, [false]);
  assert.equal(unscanned.calls.editors, 2, "opened again after the rescan");
  assert.equal(unscanned.store.getState().error, "");
  const stillUnscanned = loadVstStore(() => ({ ok: true }), emptyCatalog, { openEditor: () => ({ ok: false, error: "PLUGIN_NOT_SCANNED" }) });
  await stillUnscanned.store.getState().openEditor(rackItem);
  assert.deepEqual(stillUnscanned.calls.scans, [false]);
  assert.equal(stillUnscanned.calls.editors, 2);
  assert.equal(stillUnscanned.store.getState().error, "该插件尚未通过扫描，请先重新扫描插件");

  // Every source text has a translation, and the views show them translated.
  for (const language of ["en-US", "ja-JP"]) {
    const { translateMessage } = translator(language);
    for (const text of ["该插件尚未加载到实时处理链", "该插件尚未通过扫描，请先重新扫描插件", "该插件已被停用或隔离，请在插件列表中恢复后再使用", "插件机架配置无效",
      "插件路径无效，已拒绝加载", "该插件格式尚未提供可用的原生运行适配器", "视频插件机架配置无效", "插件链加载失败"])
      assert.notEqual(translateMessage(text), text, `${language}: ${text}`);
  }
  assert.match(read("src/components/VstRack.tsx"), /<span>\{tm\(vst\.error\)\}<\/span>/);
  assert.match(read("src/components/ChannelStripPopover.tsx"), /<span>\{tm\(vst\.error\)\}<\/span>/);
});
