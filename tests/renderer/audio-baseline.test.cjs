const { readAppSource } = require("./helpers/appSource.cjs");
const { createPlayback, fakeWindow, moduleLoader, mountHook, settle } = require("./helpers/hook-harness.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");
const { readPlayerStoreSource } = require("./helpers/playerStoreSource.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const flac = id => ({ id, name: id, format: "FLAC", url: `url:${id}`, sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac` });
const desktop = { library: { prepare: async source => ({ ok: true, url: `url:${source.slice(3, 4)}`, path: source }) } };
// useOutputDevice with the given saved choice; `fail` makes the engine refuse a device.
async function outputDevice({ saved = {}, devices, listed = devices, fail = () => false }) {
  const storage = new Map(Object.entries(saved)), calls = [], errors = [], window = fakeWindow();
  window.desktop = { browser: { setOutput: async (label, isDefault) => { calls.push(["page", label, isDefault]); return { ok: true }; } } };
  const props = { devices, setDevices() {}, setDeviceError: message => errors.push(message) };
  const mounted = mountHook({ file: "src/hooks/useOutputDevice",
    globals: { window, localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) } },
    stubs: { "src/audio/AudioEngine": { audioEngine: { listOutputs: async () => listed, setOutput: async id => { calls.push(["web", id]); if (fail(id)) throw new Error("no sink"); } } } }
  }, props);
  await settle();
  return { mounted, storage, calls, errors, window, props };
}

test("other output selection updates Web Audio and YouTube together", async () => {
  const engine = read("src/audio/AudioEngine.ts");
  assert.match(engine, /enumerateDevices\(\)/);
  assert.match(engine, /setSinkId/);
  const output = await outputDevice({ devices: [{ id: "default", label: "" }, { id: "dac", label: "USB DAC" }] });
  output.calls.length = 0;
  await output.mounted.result.selectDevice("dac");
  assert.deepEqual(output.calls, [["web", "dac"], ["page", "USB DAC", false]]);
  assert.equal(output.mounted.update().deviceId, "dac");
  assert.equal(output.storage.get("auralis.output"), "dac");
});

test("Web fallback maps the logical default output to Chromium's default sink", () => {
  const engine = read("src/audio/AudioEngine.ts");
  assert.match(engine, /deviceId === "default" \? "" : deviceId/);
  assert.match(engine, /setSinkId\(sinkId\)/);
});

test("stable online routes cannot enter Native capture while local guards remain", async () => {
  const app = readAppSource();
  assert.doesNotMatch(app, /onlineRecoveryPending|neteaseRecoveryPending|onlineNativeGeneration/);
  assert.doesNotMatch(app, /neteaseCaptureDesired|type: "online-start"|type: "stream-start"/);
  // A load that was overtaken by the next one sends nothing further, and
  // what addresses a source names the local route and its session.
  const enables = [];
  const player = createPlayback({ tracks: [flac("A"), flac("B")], state: { playing: true }, props: { nativePlayback: true },
    reply: command => command.type === "enable" ? new Promise(resolve => enables.push(resolve)) : { ok: true } });
  await player.settle();
  player.s().setCurrentIndex(1);
  await player.settle();
  for (const enable of enables) enable({ ok: true });
  await player.settle();
  const routed = player.of("native").map(entry => entry[2]).filter(command => ["load", "play"].includes(command.type));
  assert.deepEqual(routed.map(command => [command.type, command.routeSource, command.routeSessionId]),
    [["load", "local", "local:2"], ["play", "local", "local:2"]]);
  assert.equal(routed[0].path, "C:/B.flac");
});

test("stable renderer does not subscribe to or start the experimental online Native path", () => {
  const app = readAppSource();
  const store = readPlayerStoreSource();
  const dictionary = read("src/i18n/index.ts");

  assert.doesNotMatch(app, /nativeAudio\.onSafetyFallback|type: "online-start"|type: "stream-start"/);
  // 2.18.57: the YouTube VST lab and its process loopback backend are gone; values older
  // builds saved are dropped on load, and none of their settings, texts or guides remain.
  const upgraded = loadPlayerStore({ initialStorage: [["auralis.ui.settings", JSON.stringify({ youtubeVstLabEnabled: true, youtubeProcessLoopbackEnabled: true, glowStrength: 2 })]] });
  upgraded.store.getState().setUiSetting("animations", false);
  assert.equal(upgraded.store.getState().uiSettings.glowStrength, 2, "the profile itself was read");
  assert.doesNotMatch(JSON.stringify(upgraded.store.getState().uiSettings) + upgraded.persisted.get("auralis.ui.settings"), /youtubeVstLab|youtubeProcessLoopback/);
  const code = store.replace(/delete stored\.youtube\w+;/g, "");
  assert.doesNotMatch(code, /youtubeVstLab|youtubeProcessLoopback/);
  assert.doesNotMatch(dictionary, /youtubeVstLab|youtubeProcessLoopback|youtubeDirectNative|"vst\.lab|"vst\.youtube(En|Dis)able|backgroundFallbackNotice|"settings\.knownLimit"/);
  assert.equal((dictionary.match(/"settings\.onlineStableMode"/g) || []).length, 3);
  assert.equal((dictionary.match(/"vst\.onlineWebDirect"/g) || []).length, 3);
});

test("a stale Native status reply cannot reclaim visualization after a backend handoff", async () => {
  const track = { id: "A", name: "A", format: "FLAC", url: "a", sourcePath: "C:/a.flac", nativePath: "C:/a.flac" };
  let finish;
  const player = createPlayback({ tracks: [track], state: { playing: true }, props: { nativePlayback: true, analysisNeeded: true },
    reply: command => command.type === "status" ? new Promise(resolve => { finish = resolve; }) : { ok: true } });
  await player.settle();
  void player.window.run("interval");
  // The route changes while the status is on its way.
  player.props = { ...player.props, nativePlayback: false };
  player.stale = true;
  await player.settle();
  finish({ ok: true, position: 90, duration: 200 });
  await player.settle();
  assert.deepEqual(player.analysis, [], "the late reply does not bring the native spectrum back");
  assert.equal(player.s().currentTime, 0, "nor its position");
  assert.deepEqual(player.window.delays("interval"), [], "and the poll is gone");
  // While a source is still being loaded nothing is asked at all.
  player.props = { ...player.props, nativePlayback: true };
  player.stale = true;
  await player.settle();
  const asked = player.commands().filter(type => type === "status").length;
  player.playback.localNativeReady.current = false;
  await player.window.run("interval");
  assert.equal(player.commands().filter(type => type === "status").length, asked);
});

test("device page separates requested Native intent from actual state", () => {
  const page = read("src/components/WorkspacePage.tsx");
  assert.match(page, /t\("device\.guideTitle"\)/);
  assert.match(page, /native-output-overview/);
  assert.match(page, /nativeSelectedKey/);
  assert.match(page, /selectedNativeDevice/);
  assert.match(page, /device-apply/);
  assert.match(page, /result\.actual/);
  assert.match(page, /result\.degraded/);
});

test("Native playback never inherits the Web fallback output selection", async () => {
  const app = readAppSource();
  const page = read("src/components/WorkspacePage.tsx");
  const saved = { "auralis.output": "dac", "auralis.output.label": "USB DAC" }, speakers = { id: "speakers", label: "Speakers" };
  // A missing endpoint is confirmed by a delayed fresh enumeration; one
  // transient device list does not overwrite the selected output.
  const gap = await outputDevice({ saved, devices: [speakers], listed: [speakers, { id: "dac", label: "USB DAC" }] });
  assert.deepEqual([gap.calls, gap.storage.get("auralis.output")], [[], "dac"]);
  assert.deepEqual(gap.window.delays("timeout"), [2500]);
  await gap.window.run("timeout");
  // The chosen endpoint's label survives the gap: the page is given it although `devices` lacks it.
  assert.deepEqual(gap.calls, [["web", "dac"], ["page", "USB DAC", false]]);
  const renamed = await outputDevice({ saved, devices: [speakers], listed: [speakers, { id: "dac-2", label: "Default - USB DAC" }] });
  await renamed.window.run("timeout");
  assert.equal(renamed.storage.get("auralis.output"), "dac-2", "the same device under a new id");
  const gone = await outputDevice({ saved, devices: [speakers] });
  await gone.window.run("timeout");
  assert.equal(gone.storage.get("auralis.output"), "default");
  assert.match(gone.errors.at(-1), /回退到系统默认输出/);
  assert.match(page, /\{nativeOutputOn \? <div className="native-device-picker">[\s\S]*: <div className="native-device-picker web-output-picker">/,
    "the Web output selector remains available in the shared output row while native output is off");
  assert.doesNotMatch(app, /nativeAudio\.command\(\{ type: "output"/,
    "Web fallback selection must not issue Native output commands during selection or track changes");
  assert.doesNotMatch(app, /else if \(!available\)[\s\S]{0,120}selectDevice\("default"\)/,
    "one transient device list must not immediately overwrite the selected output");
});

test("built-in audio path is dry except for Fade", () => {
  const engine = read("src/audio/AudioEngine.ts");
  const store = readPlayerStoreSource();
  for (const removed of ["createBiquadFilter", "createDynamicsCompressor", "createStereoPanner", "setCrossfade", "setEqualizer"]) {
    assert.doesNotMatch(engine, new RegExp(removed));
  }
  for (const removed of ["eqGains", "preampDb", "balance", "loudness", "limiter", "crossfadeMs"]) {
    assert.doesNotMatch(store, new RegExp(removed));
  }
  assert.match(engine, /setFade\(durationMs/);
  assert.match(engine, /source\.connect\(this\.deckGains\[index\]\)\.connect\(this\.transitionGain/);
});

test("manual local track changes fade out before replacing the source", async () => {
  const engine = read("src/audio/AudioEngine.ts");
  assert.match(engine, /async pause\(\)[\s\S]*linearRampToValueAtTime\(0[\s\S]*await new Promise<void>/,
    "Web fallback pause must be awaitable through the configured fade-out");
  const start = async props => {
    const player = createPlayback({ tracks: [flac("A"), flac("B")], state: { playing: true, fadeMs: 300 }, props, desktop });
    await player.settle();
    player.log.length = 0;
    return player;
  };
  const isB = entry => entry[1] === "url:B" || (entry[1] === "load" && entry[2].path === "C:/B.flac");
  // Web fallback must finish the old-track fade before loading the new source.
  const web = await start({});
  let faded;
  web.audioEngine.pause = () => new Promise(resolve => { faded = resolve; });
  web.s().setCurrentIndex(1);
  await web.settle();
  assert.ok(faded && !web.log.some(isB));
  faded();
  await web.settle();
  assert.ok(web.log.some(isB));
  // Native playback must be allowed to finish its existing pause ramp before load.
  const native = await start({ nativePlayback: true });
  native.s().setCurrentIndex(1);
  await native.settle();
  assert.deepEqual(native.of("native").map(entry => [entry[1], entry[2].routeSessionId, entry[2].routeAction]), [["pause", "local:1", "release"]]);
  assert.deepEqual(native.window.delays("timeout"), [300]);
  await native.window.run("timeout");
  await native.settle();
  assert.ok(native.log.some(isB));
  // Natural completion must not add a redundant fade delay before the next track.
  for (const nativePlayback of [false, true]) {
    const ended = await start({ nativePlayback });
    ended.playback.handleLocalEnded(ended.token());
    await ended.settle();
    assert.ok(ended.log.some(isB));
    assert.deepEqual(ended.window.delays("timeout"), []);
  }
});

test("VST processing switch does not disable the Native output route", () => {
  const app = readAppSource();
  const vstStore = read("src/stores/vstRackStore.ts");
  assert.match(app, /uiSettings\.nativeOutputEnabled && nativeReadable/);
  assert.match(vstStore, /type: "rack", plugins: \[\]/);
  assert.doesNotMatch(vstStore, /type: "enable"/);
});

test("device page groups native configuration and status before the unified other output", () => {
  const page = read("src/components/WorkspacePage.tsx");
  assert.match(page, /WASAPI Shared/);
  assert.match(page, /Shared Low Latency/);
  assert.match(page, /WASAPI Exclusive/);
  assert.match(page, /device\.outputDevice/);
  // Sample rate and buffer are ordinary rows of the output form, with no "other settings" group.
  assert.match(page, /<label className="unified-output-section"><span>\{t\("device\.sampleRate"\)\}<\/span>/);
  assert.match(page, /<label className="unified-output-section"><span>\{t\("device\.buffer"\)\}<\/span>/);
  assert.doesNotMatch(page, /device\.otherSettings/);
  // The form comes first, the live status beside it.
  assert.ok(page.indexOf('className="output-config-form"') < page.indexOf('className="native-overview-status"'));
  assert.match(page, /device\.applyConfiguration/);
  const outputConfigIndex = page.indexOf("unified-output-config");
  // One output device row: native device when native output is on, Web output otherwise.
  const webOutputIndex = page.indexOf("web-output-picker");
  assert.ok(outputConfigIndex < webOutputIndex && page.indexOf("native-output-overview") < webOutputIndex);
  assert.doesNotMatch(page, /chromium-device-setting/, "the separate 其他输出 card is merged into the output device row");
  assert.doesNotMatch(page, /youtube-output-device/);
  assert.match(page, /web-output-device/);
  assert.doesNotMatch(page, /nativeDevices\.filter\(device => device\.backend !== "directsound-legacy"\)\.map/);
});

test("new output and appearance controls have complete zh-CN, en-US and ja-JP copy", () => {
  const page = read("src/components/WorkspacePage.tsx");
  const dictionary = read("src/i18n/index.ts") + read("src/i18n/currentFeatures.ts") + read("src/i18n/directOutput.ts");
  const keys = [...new Set([...page.matchAll(/"((?:device|appearance)\.[A-Za-z0-9]+)"/g)].map(match => match[1]))];
  for (const key of keys) {
    assert.equal((dictionary.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, `${key} must exist in all three dictionaries`);
  }
});

test("local favorites persist by stable file path and stay independent from the queue", () => {
  const { store, exports, persisted } = loadPlayerStore({ initialStorage: [["auralis.library.favorites.v1", JSON.stringify(["path:c:\\old.flac"])]] });
  const s = () => store.getState();
  assert.deepEqual(s().favoriteTrackKeys, ["path:c:\\old.flac"], "favorites saved by older builds are read");
  const track = { ...makeTrack("A"), sourcePath: "C:/Music/A.flac", nativePath: "C:/cache/A.wav" };
  assert.equal(exports.favoriteTrackKey(track), "path:c:\\music\\a.flac", "the file itself, not its decoded copy");
  s().addQueueTracks([track]);
  s().toggleFavoriteTrack(track);
  s().clearTracks();
  assert.deepEqual(s().tracks, []);
  assert.deepEqual(s().favoriteTrackKeys, ["path:c:\\old.flac", "path:c:\\music\\a.flac"], "clearing the queue keeps the favorites");
  assert.deepEqual(loadPlayerStore({ initialStorage: [...persisted] }).store.getState().favoriteTrackKeys, s().favoriteTrackKeys);
  s().toggleFavoriteTrack(track);
  assert.deepEqual(s().favoriteTrackKeys, ["path:c:\\old.flac"]);
});

test("favorites are available from both the music library and playlist with complete translations", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const playlist = read("src/components/PlaylistTable.tsx");
  const dictionary = read("src/i18n/index.ts");
  assert.match(library, /"收藏"/);
  assert.match(library, /library\.favorites/);
  assert.match(library, /state\.toggleFavoriteTrack\(track\)/);
  assert.match(playlist, /state\.toggleFavoriteTrack\(track\)/);
  for (const key of ["library.favorites", "library.favorite", "library.unfavorite", "library.removeTrack", "library.noFavorites", "library.noFavoritesHint"]) {
    assert.equal((dictionary.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, `${key} must exist in all three dictionaries`);
  }
});

test("favorite view supports per-track selection, select all and duplicate-safe queue insertion", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const dictionary = read("src/i18n/index.ts");
  assert.match(library, /selectedFavoriteIds/);
  assert.match(library, /toggleAllFilteredFavorites/);
  assert.match(library, /allFilteredFavoritesSelected/);
  assert.match(library, /enqueueSelectedFavorites/);
  assert.match(library, /enqueueTracksWithFeedback\(ids\)/);
  assert.match(library, /queuedTrackIds\.has\(id\)/);
  for (const key of ["library.selectTrack", "library.selectAll", "library.selectedCount", "library.addSelected"]) {
    assert.equal((dictionary.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, `${key} must exist in all three dictionaries`);
  }
});

test("music library offers persistent flow, card and details views with sorting", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const styles = readGlobalStyles();
  const dictionary = read("src/i18n/index.ts");
  for (const view of ["flow", "cards", "details"]) {
    assert.match(library, new RegExp(`id: "${view}"`));
  }
  for (const styledView of ["large", "cards", "details"]) assert.match(styles, new RegExp(`library-view-${styledView}`));
  assert.doesNotMatch(library, /id: "list"/);
  assert.doesNotMatch(styles, /library-view-list/);
  assert.match(dictionary, /library\.viewList/);
  assert.match(library, /auralis\.library\.view/);
  assert.match(library, /stored === "list"/);
  assert.match(library, /auralis\.library\.sort/);
  assert.match(library, /auralis\.library\.sortAscending/);
  assert.match(library, /viewModel\.trackPage\(pageOffset, remaining\)/);
  assert.match(library, /entriesAt\(pageOffset, pageRemaining\)/);
  assert.match(library, /useVirtualLibraryGrid\(totalListItems/);
  assert.match(styles, /\.library-virtual-row/);
  assert.match(library, /library-detail-head/);
  for (const key of ["library.viewMode", "library.viewLarge", "library.viewCards", "library.viewDetails", "library.sortBy", "library.sortTitle", "library.sortArtist", "library.sortAlbum", "library.sortFormat", "library.sortSize", "library.sortAscending", "library.sortDescending", "library.cover", "library.item", "library.info", "library.summary", "library.type", "library.countSize", "library.actions", "library.open"]) {
    assert.equal((dictionary.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, `${key} must exist in all three dictionaries`);
  }
});

test("folders, categories and tracks share the same structure in every library view", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const styles = readGlobalStyles();
  for (const entry of ["library-folder-entry", "library-category-entry", "library-track-entry"]) assert.match(library, new RegExp(entry));
  for (const field of ["library-entry-media", "library-entry-title", "library-entry-primary", "library-entry-secondary", "library-entry-type", "library-entry-size", "library-entry-actions"]) assert.ok((library.match(new RegExp(field, "g")) || []).length >= 3, `${field} must be shared by all entry types`);
  assert.match(styles, /\.library-view-cards \.library-entry \{ height: 132px/);
  assert.match(styles, /\.library-view-large \.library-entry \{ height: 350px/);
  assert.match(styles, /\.library-detail-head, \.library-view-details \.library-entry/);
});

test("VST entry points require Native output and share one non-automatic guide guard", () => {
  const app = readAppSource();
  const channel = read("src/components/ChannelStripPopover.tsx");
  const page = read("src/components/WorkspacePage.tsx");
  const styles = readGlobalStyles();
  const dictionary = read("src/i18n/index.ts");

  const { store, persisted } = loadPlayerStore();
  const { uiSettings } = store.getState();
  assert.equal(store.getState().requestNativeOutputForVst(), false);
  assert.equal(store.getState().activePage, "devices");
  assert.equal(store.getState().nativeOutputGuideRequest, 1);
  assert.equal(store.getState().uiSettings, uiSettings, "the guard must never silently enable Native output");
  assert.equal(persisted.has("auralis.ui.settings"), false);
  store.getState().setUiSetting("nativeOutputEnabled", true);
  store.getState().setActivePage("library");
  assert.equal(store.getState().requestNativeOutputForVst(), true);
  assert.deepEqual([store.getState().activePage, store.getState().nativeOutputGuideRequest], ["library", 1], "no guide once it is on");
  assert.match(app, /id === "plugins" && !state\.requestNativeOutputForVst\(\)/);
  assert.match(app, /vstAccessAvailable=\{!videoActive && !onlineDirectSource && state\.uiSettings\.nativeOutputEnabled\}/);
  assert.match(channel, /channel-inserts.*native-output-required/);
  assert.match(channel, /onClickCapture/);
  assert.match(channel, /onRequestVstAccess/);
  assert.match(page, /nativeOutputGuideRef/);
  assert.match(page, /if \(state\.uiSettings\.nativeOutputEnabled\)[\s\S]*setNativeOutputGuideVisible\(false\)[\s\S]*return;/,
    "an already-enabled Native output must not auto-scroll the device page");
  assert.doesNotMatch(page, /page !== "devices" \|\| state\.nativeOutputGuideRequest < 1/,
    "ordinary device-page entry must be able to guide users when Native output is off");
  assert.doesNotMatch(page, /scrollIntoView/,
    "Native output guidance must never scroll the application root viewport");
  assert.match(page, /closest<HTMLElement>\("\.page-content"\)[\s\S]*pageScroller\.scrollTo/,
    "Native output guidance must stay inside the device-page scroller");
  assert.match(page, /window\.scrollTo\(\{ left: 0, top: 0, behavior: "auto" \}\)/,
    "the custom titlebar must be restored if an older build scrolled the root viewport");
  assert.match(page, /native-output-vst-guide/);
  assert.match(styles, /native-output-overview\.vst-guide-active/);
  assert.match(styles, /channel-native-output-guide/);
  for (const key of ["vst.nativeOutputRequiredTitle", "vst.nativeOutputRequiredChannelHint", "vst.nativeOutputRequiredGuideHint"]) {
    assert.equal((dictionary.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, `${key} must exist in all three dictionaries`);
  }
});

test("startup silently restores the unified Web Audio and YouTube output", async () => {
  const saved = { "auralis.output": "dac" }, devices = [{ id: "dac", label: "USB DAC" }];
  const restored = await outputDevice({ saved, devices });
  assert.deepEqual(restored.calls, [["web", "dac"], ["page", "USB DAC", false]]);
  restored.mounted.update({ ...restored.props, devices: [...devices] });
  await settle();
  assert.equal(restored.calls.length, 2, "once, not for every device list");
  const refused = await outputDevice({ saved, devices, fail: () => true });
  assert.deepEqual(refused.errors, [], "automatic startup restoration must not surface a transient routing toast");
  await refused.mounted.result.selectDevice("dac");
  assert.deepEqual(refused.errors, ["", "no sink"], "a choice of the user does");
});

test("native output controls reject rapid repeated switching", () => {
  const page = read("src/components/WorkspacePage.tsx");
  const dictionary = read("src/i18n/index.ts");
  assert.match(page, /nativeApplyBusyRef/);
  assert.match(page, /nativeSelectionBusyRef/);
  assert.match(page, /nativeToggleBusyRef/);
  assert.match(page, /nativeControlsBusy/);
  assert.match(page, /handleNativeOutputToggle/);
  assert.match(page, /disabled=\{nativeControlsBusy\}/);
  assert.equal((dictionary.match(/"device\.switching"/g) || []).length, 3);
});

test("a completed track can advance the playlist only once per playback generation", async () => {
  const source = read("src/utils/playbackEndLatch.ts");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = { exports: {} };
  Function("exports", "module", output)(loaded.exports, loaded);
  const { PlaybackEndLatch, nativeStatusCompletesTrack, nextQueueIndex } = loaded.exports;
  const latch = new PlaybackEndLatch();
  assert.equal(Array.from({ length: 100 }, () => latch.claim("track-a:7")).filter(Boolean).length, 1);
  assert.equal(latch.claim("track-b:8"), true);
  latch.release("track-a:7");
  assert.equal(latch.claim("track-b:8"), false, "a stale release must not unlock the current track");
  latch.release("track-b:8");
  assert.equal(latch.claim("track-b:8"), true);
  assert.equal(nextQueueIndex(5, 2, false), 3);
  for (const random of [0, .2, .5, .999999]) assert.notEqual(nextQueueIndex(5, 2, true, () => random), 2);
  assert.equal(nativeStatusCompletesTrack({ position: 200, duration: 200, playbackToken: "track-a:7" }, "track-b:8", true), false,
    "the outgoing native status must not finish the incoming track");
  assert.equal(nativeStatusCompletesTrack({ position: 200, duration: 200, playbackToken: "track-b:8" }, "track-b:8", false), false,
    "the incoming backend must finish loading before completion is accepted");
  assert.equal(nativeStatusCompletesTrack({ position: 200, duration: 200, playbackToken: "track-b:8" }, "track-b:8", true), true);
  assert.equal(nativeStatusCompletesTrack({ position: 200, duration: 200 }, "track-b:8", true), true,
    "older matching hosts remain compatible after the backend-ready barrier");

  // The status poll, on the running shell.
  let status = { ok: true, position: 200, duration: 200, playbackToken: "earlier:0" };
  const player = createPlayback({ tracks: ["A", "B", "C"].map(flac), desktop, state: { playing: true }, props: { nativePlayback: true },
    reply: command => command.type === "status" ? status : { ok: true } });
  await player.settle();
  const poll = async () => { await player.window.run("interval"); await player.settle(); };
  const index = () => player.s().currentIndex;
  await poll();
  assert.equal(index(), 0, "the end of another request's source");
  const first = player.token();
  status = { ...status, playbackToken: first };
  await poll();
  assert.equal(index(), 1);
  await poll();
  assert.equal(index(), 1, "the late status of the track that ended");
  player.playback.handleLocalEnded(first);
  await player.settle();
  assert.equal(index(), 1, "a completion names its request");
  // Repeat one goes back to the start of the reader and plays again.
  player.s().setPlaying(true);
  player.store.setState({ repeat: "one" });
  await player.settle();
  player.log.length = 0;
  status = { ...status, playbackToken: player.token() };
  await player.window.run("interval");
  await player.settle();
  assert.deepEqual(player.of("native").filter(entry => entry[1] !== "status").map(entry => [entry[1], entry[2].position]), [["seek", 0], ["play", undefined]]);
  assert.equal(index(), 1);
});

test("rescanning the library never erases previously known artwork", async () => {
  const source = read("src/utils/libraryCoverMerge.ts");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = { exports: {} };
  Function("exports", "module", output)(loaded.exports, loaded);
  const { preserveScannedArtwork } = loaded.exports;
  const previous = [
    { id: "one", sourcePath: "K:\\Music\\One.flac", coverUrl: "cached-one" },
    { id: "old-id", sourcePath: "K:\\Music\\Two.flac", coverUrl: "cached-two" }
  ];
  const scanned = [
    { id: "one", sourcePath: "K:\\Music\\One.flac" },
    { id: "new-id", sourcePath: "k:\\music\\two.flac" },
    { id: "three", sourcePath: "K:\\Music\\Three.flac", coverUrl: "fresh-three" }
  ];
  assert.deepEqual(preserveScannedArtwork(scanned, previous).map(track => track.coverUrl), [
    "cached-one", "cached-two", "fresh-three"
  ]);

  // Adding a folder and rescanning both merge what came back into the library they had.
  const result = { mutation: { status: "committed" }, scan: { roots: [], failures: [], tracks: [] }, folders: ["K:\\Music"], revision: 2, tracks: scanned };
  const { store } = loadPlayerStore({ modules: { "src/utils/libraryCoverMerge": undefined },
    desktop: { library: { onScanProgress: () => () => {}, chooseFolder: async () => result, rescan: async () => result } } });
  for (const command of ["importLibraryFolder", "rescanLibrary"]) {
    store.setState({ libraryTracks: previous, libraryFolders: ["K:\\Music"] });
    await store.getState()[command]();
    assert.deepEqual(store.getState().libraryTracks.map(track => track.coverUrl), ["cached-one", "cached-two", "fresh-three"], command);
  }
  const reconciler = read("electron/library/reconcile/LibraryReconciler.ts");
  assert.match(reconciler, /coverUrl: previous\.coverUrl \|\| clean\.coverUrl/);
  assert.match(reconciler, /!clean\.coverUrl && previous\.coverUrl/);
});

test("library rescans keep the registered roots and preserve metadata on read failure", () => {
  const source = read("src/utils/libraryCoverMerge.ts");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = { exports: {} };
  Function("exports", "module", output)(loaded.exports, loaded);
  const { mergeScannedLibrary, sanitizeLibraryFolders } = loaded.exports;
  // Duplicates go; nested roots stay (the main process keeps only junction or
  // symbolic-link sub-roots, which its parent's scan never enters); a drive
  // root keeps its separator ("E:" alone would be drive-relative).
  assert.deepEqual(sanitizeLibraryFolders(["K:\\music\\HIFI", "K:\\music", "k:/music/"]), ["K:\\music\\HIFI", "K:\\music"]);
  assert.deepEqual(sanitizeLibraryFolders(["E:\\", "e:/", "E:", " D:\\Music\\ "]), ["E:\\", "D:\\Music"]);

  const previous = [{
    id: "one", sourcePath: "K:\\music\\one.flac", name: "Known title", artist: "Known artist",
    album: "Known album", genre: "Known genre", year: 2024, duration: 180, coverUrl: "cached-cover",
    url: "old", format: "FLAC", size: 10
  }];
  const failedScan = {
    id: "one", sourcePath: "K:\\music\\one.flac", name: "one", artist: "未知艺术家",
    album: "未分类专辑", metadataRead: false, url: "new", format: "FLAC", size: 11
  };
  const result = mergeScannedLibrary([failedScan, { ...failedScan }], previous);
  assert.equal(result.length, 1, "the same path from overlapping roots must be deduplicated");
  assert.deepEqual({ name: result[0].name, artist: result[0].artist, album: result[0].album, coverUrl: result[0].coverUrl }, {
    name: "Known title", artist: "Known artist", album: "Known album", coverUrl: "cached-cover"
  });
  assert.equal("metadataRead" in result[0], false, "scan-only state must not leak into the persisted library");

  // (That the store rescans the sanitized folders: playback-followups, B01/B03.)
  const reconciler = read("electron/library/reconcile/LibraryReconciler.ts");
  assert.match(reconciler, /sanitizeLibraryRoots\(requestedRoots\)/);
  assert.match(reconciler, /metadataRead === false/);
});

test("category search cannot expose an unrelated artist for bulk queue insertion", () => {
  const source = read("src/utils/libraryCategorySearch.ts");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const loaded = { exports: {} };
  Function("exports", "module", output)(loaded.exports, loaded);
  const { categoryMatchesSearch } = loaded.exports;
  assert.equal(categoryMatchesSearch("周杰伦", "周杰伦"), true);
  assert.equal(categoryMatchesSearch("周杰伦 & 陈建州", "周杰伦"), true);
  assert.equal(categoryMatchesSearch("林俊杰", "周杰伦"), false,
    "a track title or album match must not expose an unrelated artist bulk action");

  const library = read("src/components/MusicLibrary.tsx");
  const queryService = read("src/library/LibraryQueryService.ts");
  assert.match(library, /viewModel\.categoryPage\(pageOffset, remaining\)/);
  assert.match(queryService, /group\.searchText = normalize\(\[group\.name, \.\.\.group\.artists\]\.join\(" "\)\)/,
    "album search text may include its artists when the derived index is built");
  assert.match(queryService, /this\.artistGroups\.values\(\)\) group\.searchText = normalize\(group\.name\)/,
    "artist search must remain limited to the artist category name");
  assert.doesNotMatch(library, /group\.matches = `\$\{category\} \$\{track\.name\}/);
  assert.match(library, /enqueueTracksWithFeedback\(group\.ids\)/);
});

test("VST status cannot report ON while Native output is disabled", () => {
  const app = readAppSource();
  const styles = readGlobalStyles();
  const { vstControlState } = moduleLoader({})("src/utils/vstControl");
  const status = (nativeOutputEnabled, route = {}) => {
    const vst = vstControlState({ state: { uiSettings: { nativeOutputEnabled } }, videoActive: false, videoRackEnabled: false, videoDirect: false, hdmiDirect: false,
      onlineDirectSource: false, lowPerformanceMode: false, nativeVstEnabled: true, t: key => key, ...route });
    return [vst.vstControlActive, vst.vstControlNativeRequired, vst.vstControlLabel, vst.vstControlDetail];
  };
  assert.deepEqual(status(false), [false, true, "VST · NATIVE OFF", "vst.nativeOutputRequiredChannelHint"]);
  assert.deepEqual(status(true), [true, false, "VST · LOCAL ON", "vst.localPlayback · vst.processingOn"]);
  for (const nativeOutputEnabled of [false, true])
    assert.deepEqual(status(nativeOutputEnabled, { nativeVstEnabled: false }), [false, false, "VST · LOCAL OFF", "vst.localPlayback · vst.processingOff"]);
  // Other routes never report the local rack as processing.
  for (const nativeOutputEnabled of [false, true]) {
    assert.deepEqual(status(nativeOutputEnabled, { onlineDirectSource: true }), [false, false, "ONLINE · WEB DIRECT", "vst.onlineWebDirect"]);
    assert.equal(status(nativeOutputEnabled, { hdmiDirect: true })[0], false);
    assert.equal(status(nativeOutputEnabled, { videoActive: true })[0], false);
  }
  assert.match(app, /vstControlNativeRequired \? "native-required"/);
  assert.match(styles, /titlebar-vst-mode\.native-required/);
});

test("YouTube and NetEase always use unfaded Web Direct without changing the local Native preference", async () => {
  const app = readAppSource();
  const page = read("src/components/WorkspacePage.tsx");
  // Every online stream track (NetEase included) is recognised by one shared check.
  // ONLINE-RACK-DEMO: only an entry the (default-off) demo decoded to a WAV leaves web direct;
  // tests/renderer/online-rack-demo.test.cjs checks the helper is false whenever the demo is off.
  assert.match(app, /const streamOnlineSource = isOnlineStreamTrack\(current\) && !onlineRackDemoReady\(current, state\.uiSettings\);/);
  assert.match(app, /const onlineDirectSource = onlinePlaybackSession \|\| streamOnlineSource/);
  assert.match(app, /hdmiDirect = state\.uiSettings\.hdmiDirectEnabled && !onlineDirectSource/);
  assert.match(app, /state\.uiSettings\.nativeOutputEnabled && nativeReadable && !onlineDirectSource/);
  assert.doesNotMatch(app, /setUiSetting\("nativeOutputEnabled", false\)/,
    "online playback must not overwrite the saved local Native preference");
  assert.doesNotMatch(app, /type: "online-start"|type: "stream-start"/);
  assert.doesNotMatch(app, /browser\.fade/);
  // Playing something local pauses the page first.
  const order = [];
  const paused = createPlayback({ tracks: [flac("A")], state: { onlineMedia: { playing: true } }, desktop: {
    browser: { mediaAction: async action => { order.push(action); return { ok: true }; } }, library: { prepare: async source => { order.push("prepare"); return { ok: true, url: "a", path: source }; } } } });
  await paused.settle();
  await paused.s().playTrack(0);
  assert.deepEqual(order, ["pause", "prepare"]);
  assert.match(app, /browser\.mediaAction\("pause"\)/);
  for (const [route, fade] of [[{}, 300], [{ streamOnlineSource: true }, 0], [{ lowPerformanceMode: true }, 0]]) {
    const fades = [];
    mountHook({ file: "src/hooks/useAnalysisRouting",
      stubs: { "src/audio/AudioEngine": { audioEngine: { setFade: value => fades.push(value), setAnalysisDemand() {}, setAnalysisConfig() {} } } },
      globals: { window: { desktop: { nativeAudio: { command: command => fades.push(command.durationMs) }, browser: { setAnalysisConfig() {}, onAnalysis() {}, onAnalysisReset() {} } } } }
    }, { state: { fadeMs: 300, visualSettings: {} }, lowPerformanceMode: false, streamOnlineSource: false, nativePlayback: true, analysisNeeded: false, ...route });
    assert.deepEqual(fades, [fade, fade], JSON.stringify(route));
  }
  // A web-direct online track on either side switches without a fade (a demo entry plays natively).
  const netease = { id: "N", name: "N", format: "NETEASE", url: "auralis-online://netease/1", onlineSource: { provider: "netease", id: "1" } };
  for (const [from, to, native, fades] of [[flac("A"), flac("B"), false, true], [flac("A"), netease, false, false], [netease, flac("A"), false, false], [netease, flac("A"), true, true]]) {
    const player = createPlayback({ tracks: [from, to], state: { playing: true, fadeMs: 300 }, props: (state, current) => ({ nativePlayback: native, streamOnlineSource: current === netease && !native }) });
    await player.settle();
    player.log.length = 0;
    player.s().setCurrentIndex(1);
    await player.settle();
    assert.equal(native ? player.window.delays("timeout").includes(300) : player.log.findIndex(entry => entry[0] === "pause") >= 0, fades, `${from.id} → ${to.id}`);
  }
  assert.doesNotMatch(app, /format === "NETEASE"/, "NetEase is recognised through isOnlineStreamTrack only");
  // The outgoing local Native session must survive readiness being cleared by render effects.
  const outgoing = createPlayback({ tracks: [flac("A")], state: { playing: true }, props: { nativePlayback: true } });
  await outgoing.settle();
  outgoing.playback.localNativeReady.current = false;
  outgoing.log.length = 0;
  await outgoing.playback.stopLocalSourceForOnline();
  assert.deepEqual(outgoing.of("native").filter(entry => entry[1] === "pause").map(entry => entry[2]).at(-1),
    { type: "pause", routeSource: "local", routeSessionId: "local:1", routeAction: "release" });
  assert.doesNotMatch(app, /if \(!nativeWasReady\) return;/,
    "cleared readiness must not skip pausing an audible native session");
  assert.doesNotMatch(page, /youtubeDirectNativeLocked|youtubeVstLabGuideRef|settings\.youtubeVstLab/);
  assert.match(page, /disabled=\{nativeControlsBusy\}/,
    "the local Native preference remains independently configurable");
});

test("stable online mode keeps all local Native and VST entry points", () => {
  const page = read("src/components/WorkspacePage.tsx");
  const dictionary = read("src/i18n/index.ts");
  const nativeOutputOf = (stored, ...more) => loadPlayerStore({ initialStorage: [["auralis.ui.settings", JSON.stringify(stored)], ...more] }).store.getState().uiSettings.nativeOutputEnabled;
  assert.equal(nativeOutputOf({ nativeOutputEnabled: true }), true);
  for (const stored of [{}, { nativeOutputEnabled: false }, { nativeOutputEnabled: "true" }]) assert.equal(nativeOutputOf(stored), false, JSON.stringify(stored));
  assert.equal(nativeOutputOf({}, ["auralis.vst.enabled", "true"]), true, "profiles from before the setting follow the VST switch");
  assert.match(page, /if \(page === "plugins"\)[\s\S]{0,180}<VstRack/);
  assert.match(page, /t\("device\.guideTitle"\)/);
  assert.match(page, /checked=\{state\.uiSettings\.nativeOutputEnabled \|\| state\.uiSettings\.hdmiDirectEnabled\}/);
  assert.match(page, /<SystemSettings \/>/);
  assert.match(read("src/components/SystemSettings.tsx"), /state\.setFadeMs/,
    "local playback fade remains available");
  assert.equal((dictionary.match(/"settings\.onlineStableModeHint"/g) || []).length, 3);
});
