// Restoring the saved queue shows it at once; the files are read afterwards,
// the current entry first (2.18.16). Waiting for every file kept a 123-entry
// queue on a network drive from showing, and froze the window, for 23 s.
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadPlayerStore, makeTrack } = require("./helpers/player-store-harness.cjs");

const prepare = async source => ({ ok: true, url: `prepared:${source}`, path: `${source}.wav` });
const music = id => ({ ...makeTrack(id), sourcePath: `C:/${id}.flac`, nativePath: `C:/${id}.flac`, format: "FLAC" });
const idsOf = tracks => tracks.map(track => track.id);

function slowOpenFiles() {
  const calls = [];
  const openFiles = paths => new Promise((resolve, reject) => calls.push({ paths, resolve, reject }));
  // What the main process returns: its own id, the tags read from the file.
  const answer = (call, title = path => `fresh ${path}`) => call.resolve({ errors: [], tracks: call.paths.map(sourcePath =>
    ({ ...music("x"), id: `main-${sourcePath}`, sourcePath, name: title(sourcePath), url: `auralis-media://local/${sourcePath}`, nativePath: undefined })) });
  return { calls, openFiles, answer };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("the saved queue shows before any file is read, and saving resumes", async () => {
  const files = slowOpenFiles();
  const saves = [];
  const saved = { kind: "music", tracks: ["A", "B", "C", "D"].map(music), selection: { music: "B" }, bookmarks: { B: 42 } };
  const h = loadPlayerStore({ desktop: { library: { prepare, openFiles: files.openFiles }, queue: { load: async () => saved, save: snapshot => saves.push(snapshot) } } });
  const s = () => h.store.getState();
  assert.equal(await s().restoreQueues(), true, "restoring does not wait for the files");
  assert.deepEqual(idsOf(s().tracks), ["A", "B", "C", "D"]);
  assert.equal(s().tracks[s().currentIndex].id, "B");
  assert.equal(s().currentTime, 42);
  assert.equal(s().tracks[0].name, "A", "entries keep their saved details until read");
  assert.equal(saves.length, 1, "the queue is saved again right after showing");
  await settle();
  assert.deepEqual(files.calls.map(call => call.paths), [["C:/B.flac"]], "the current entry is read first, on its own");
  const warn = console.warn;
  console.warn = () => {};
  try { files.calls[0].reject(new Error("test over")); await h.exports.queueRefreshSettled(); }
  finally { console.warn = warn; }
});

test("the refresh merges by id into the queue as the user left it, and keeps a prepared source", async () => {
  const files = slowOpenFiles();
  const saved = { kind: "music", tracks: ["A", "B", "C", "D"].map(music), selection: { music: "B" }, bookmarks: {} };
  const h = loadPlayerStore({ desktop: { library: { prepare, openFiles: files.openFiles }, queue: { load: async () => saved, save() {} } } });
  const s = () => h.store.getState();
  await s().restoreQueues();
  await settle();
  // Playback starts before the current entry's tags come back.
  await s().playTrack(s().currentIndex);
  assert.equal(s().tracks[s().currentIndex].url, "prepared:C:/B.flac");
  files.answer(files.calls[0]);
  await settle();
  const current = s().tracks[s().currentIndex];
  assert.equal(current.id, "B", "the entry keeps its queue id");
  assert.equal(current.name, "fresh C:/B.flac");
  assert.equal(current.url, "prepared:C:/B.flac", "a new url would reload the playing entry");
  assert.equal(current.nativePath, "C:/B.flac.wav");
  assert.equal(s().playing, true);
  // Meanwhile the user edits the queue.
  s().removeTrack("C");
  s().addQueueTracks([music("Y")]);
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.equal(files.calls.length, 2, "the rest follows after the start-up pause");
  assert.deepEqual(files.calls[1].paths, ["C:/A.flac", "C:/D.flac"], "removed entries are not read");
  files.answer(files.calls[1]);
  await h.exports.queueRefreshSettled();
  assert.deepEqual(idsOf(s().tracks), ["A", "B", "D", "Y"]);
  assert.deepEqual(s().tracks.map(track => track.name), ["fresh C:/A.flac", "fresh C:/B.flac", "fresh C:/D.flac", "Y"]);
  assert.equal(s().tracks[0].url, "auralis-media://local/C:/A.flac", "entries not prepared since take the fresh source");
  assert.equal(s().tracks[s().currentIndex].id, "B");
});

test("a refresh that fails or skips entries leaves the saved entries in place", async () => {
  for (const outcome of ["reject", "skip"]) {
    const files = slowOpenFiles();
    const saved = { kind: "music", tracks: ["A", "B"].map(music), selection: { music: "A" }, bookmarks: {} };
    const h = loadPlayerStore({ desktop: { library: { prepare, openFiles: files.openFiles }, queue: { load: async () => saved, save() {} } } });
    const s = () => h.store.getState();
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(await s().restoreQueues(), true);
      await settle();
      if (outcome === "reject") files.calls[0].reject(new Error("IPC unavailable"));
      else files.calls[0].resolve({ tracks: [], errors: [], unauthorized: ["C:/A.flac"] });
      await settle();
      if (outcome === "skip") { await new Promise(resolve => setTimeout(resolve, 1600)); files.calls[1].resolve({ tracks: [], errors: [] }); }
      await h.exports.queueRefreshSettled();
    } finally { console.warn = warn; }
    assert.deepEqual(idsOf(s().tracks), ["A", "B"], `${outcome}: the queue never shrinks`);
    assert.equal(s().tracks[0].name, "A");
    assert.equal(s().libraryError || "", "", `${outcome}: nothing to report, the saved details are shown`);
  }
});

test("the refresh tells the main process what it already knows, so unchanged files are not read again", async () => {
  // Reading tags (parseFile) scans some MP3s whole: slow on a network drive (2.18.21).
  const files = slowOpenFiles();
  const known = [];
  const withDuration = id => ({ ...music(id), duration: 200, size: 4000 });
  const saved = { kind: "music", tracks: [{ ...withDuration("A"), file: { size: 4100, mtimeMs: 7 } }, music("B"),
    { ...withDuration("C"), missing: true }, { ...withDuration("V"), sourcePath: "C:/V.mkv", mediaKind: "video" }], selection: { music: "A" }, bookmarks: {} };
  const openFiles = (paths, list) => { known.push(list); return files.openFiles(paths); };
  const h = loadPlayerStore({ desktop: { library: { prepare, openFiles }, queue: { load: async () => saved, save() {} } } });
  const s = () => h.store.getState();
  await s().restoreQueues();
  await settle();
  assert.deepEqual(known[0], [{ path: "C:/A.flac", size: 4100, mtimeMs: 7 }], "the file details win over the displayed size");
  files.calls[0].resolve({ tracks: [], errors: [], unchanged: ["C:/A.flac"] });
  await new Promise(resolve => setTimeout(resolve, 1600));
  // Without a duration, marked missing, or a video: read again.
  assert.deepEqual(known[1], []);
  files.calls[1].resolve({ tracks: [], errors: [] });
  await h.exports.queueRefreshSettled();
  assert.equal(s().tracks[0].name, "A", "an unchanged entry keeps its saved details");
});

test("a decoded entry is restored unprepared, so Play prepares it again (2.19.0 review)", async () => {
  // Its saved native path is last session's decoded cache file, which may have been cleared since;
  // an unchanged source is not read again, so nothing else would replace the stale path.
  const files = slowOpenFiles();
  const ape = { ...makeTrack("P"), sourcePath: "C:/P.ape", nativePath: "C:/cache/decoded-audio/abc.wav", url: "auralis-media://local/C:/cache/decoded-audio/abc.wav", format: "APE", duration: 200, size: 4000 };
  const saved = { kind: "music", tracks: [ape, music("F")], selection: { music: "P" }, bookmarks: {} };
  const h = loadPlayerStore({ desktop: { library: { prepare, openFiles: files.openFiles }, queue: { load: async () => saved, save() {} } } });
  const s = () => h.store.getState();
  await s().restoreQueues();
  const [restoredApe, restoredFlac] = s().tracks;
  assert.equal(restoredApe.nativePath, undefined);
  assert.equal(h.exports.awaitsDecodedSource(restoredApe), true, "Play prepares it");
  assert.equal(restoredFlac.nativePath, "C:/F.flac", "a file played as it is keeps its path");
  await settle();
  files.calls[0].resolve({ tracks: [], errors: [], unchanged: ["C:/P.ape"] });
  await settle();
  assert.equal(s().tracks[0].nativePath, undefined, "unchanged on disk: still unprepared");
  await s().playTrack(0);
  assert.equal(s().tracks[0].nativePath, "C:/P.ape.wav", "preparing gives it a cache file again");
  const warn = console.warn;
  console.warn = () => {};
  try { await new Promise(resolve => setTimeout(resolve, 1600)); files.calls[1]?.resolve({ tracks: [], errors: [] }); await h.exports.queueRefreshSettled(); }
  finally { console.warn = warn; }
});

test("the refresh gives up on a batch that does not answer instead of retrying", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warnings = [];
  t.mock.method(console, "warn", message => warnings.push(message));
  const files = slowOpenFiles();
  const ids = Array.from({ length: 40 }, (_, index) => `T${index}`);
  const saved = { kind: "music", tracks: ids.map(music), selection: { music: "T0" }, bookmarks: {} };
  const h = loadPlayerStore({ desktop: { library: { prepare, openFiles: files.openFiles }, queue: { load: async () => saved, save() {} } } });
  await h.store.getState().restoreQueues();
  let settled = false;
  void h.exports.queueRefreshSettled().then(() => { settled = true; });
  files.answer(files.calls[0]);
  await settle();
  t.mock.timers.tick(1500);
  await settle();
  assert.deepEqual(files.calls[1].paths, ids.slice(1, 17).map(id => `C:/${id}.flac`), "sixteen at a time after the current entry");
  t.mock.timers.tick(9_999);
  await settle();
  assert.equal(settled, false, "ten seconds to answer");
  t.mock.timers.tick(1);
  await settle();
  assert.equal(settled, true);
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(files.calls.length, 2, "neither the batch nor the ones after it are asked for");
  assert.equal(warnings.length, 1);
  assert.deepEqual(h.store.getState().tracks.slice(1).map(track => track.name), ids.slice(1), "the entries keep their saved details");
  // Restoring itself never reads the files.
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../src/stores/player/queuePersistence.ts"), "utf8");
  const restore = source.slice(source.indexOf("restoreQueues: () =>"));
  assert.match(restore, /^restoreQueues[\s\S]*queueRestoreFailed\)/);
  assert.doesNotMatch(restore, /openFiles/);
});
