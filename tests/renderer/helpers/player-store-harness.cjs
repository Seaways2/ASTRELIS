const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../../..");
const compiled = new Map();
const compile = file => {
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(fs.readFileSync(path.join(root, `${file}.ts`), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText);
  return compiled.get(file);
};
/**
 * A fresh player store with its own copy of every module it imports, so the
 * module-level state (pending plays, the saved queue…) is not shared between
 * tests. `modules` replaces modules by path ("src/utils/libraryCoverMerge");
 * undefined there loads the real module instead of the stub below.
 * `load` returns the instance this store uses; `reload` runs one module again,
 * as Vite's hot reload does, and keeps the others.
 */
function loadPlayerStore({ desktop, parseBlob = async () => ({ common: {} }), initialStorage = [], modules = {} } = {}) {
  const persisted = new Map(initialStorage);
  const revoked = [];
  let savedCallback = () => {};
  const events = {}, listeners = {};
  let objectId = 0;
  const localStorage = {
    getItem: key => persisted.get(key) ?? null,
    setItem: (key, value) => persisted.set(key, value),
    removeItem: key => persisted.delete(key)
  };
  const URL = { createObjectURL: () => `blob:test-${++objectId}`, revokeObjectURL: value => revoked.push(value) };
  if (desktop?.library && !desktop.library.visibility) desktop.library.visibility = async () => ({ok:true,configured:false,unlocked:false,roots:[]});
  const window = { desktop, clearTimeout() {}, setTimeout(fn) { savedCallback = fn; return 1; }, addEventListener(name, fn) {
    (listeners[name] ||= []).push(fn);
    events[name] = () => listeners[name].forEach(listener => listener());
  } };
  // The thumbnail refresh helper dispatches a DOM event; record the calls instead.
  const thumbnailRefreshes = [];
  const replaced = {
    "src/utils/libraryThumbnailRefresh": {
      LIBRARY_THUMBNAILS_REFRESH_EVENT: "astrelis:library-thumbnails-refresh",
      refreshLibraryThumbnails: sources => thumbnailRefreshes.push(sources)
    },
    "src/utils/libraryCoverMerge": { mergeScannedLibrary: tracks => tracks, sanitizeLibraryFolders: folders => folders },
    ...modules
  };
  const loaded = new Map();
  const load = file => {
    if (replaced[file]) return replaced[file];
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    const requireModule = name => name === "music-metadata" ? { parseBlob }
      : name.startsWith(".") ? load(path.posix.join(path.posix.dirname(file), name)) : require(name);
    Function("exports", "module", "require", "localStorage", "window", "URL", compile(file))(
      module.exports, module, requireModule, localStorage, window, URL);
    return module.exports;
  };
  load("src/stores/folderVisibilityStore").applyVisibility({});
  const exports = load("src/stores/playerStore");
  // ONLINE-RACK-DEMO: the online-rack module of this store, handed to tests as
  // exports.onlineRackDemo (its session state belongs to this store).
  exports.onlineRackDemo = load("src/features/onlineRackDemo/onlineRackDemo");
  const reload = file => { loaded.delete(file); return load(file); };
  return { store: exports.usePlayerStore, exports, load, reload, persisted, revoked, flush: () => savedCallback(), events, thumbnailRefreshes };
}
const makeTrack = id => ({
  id, name: id, artist: "Artist", album: "Album", format: "APE", size: 100,
  sourcePath: `${id}.ape`, nativePath: `${id}.ape`, url: `auralis-media://local/${id}`
});
function pendingPlayback() {
  const pending = new Map();
  const { store } = loadPlayerStore({ desktop: { library: {
    prepare: source => new Promise((resolve, reject) => pending.set(source, { resolve, reject }))
  } } });
  const finish = id => pending.get(`${id}.ape`).resolve({ ok: true, url: `prepared-${id}`, path: `${id}.wav` });
  return { store, pending, finish };
}
module.exports = { loadPlayerStore, makeTrack, pendingPlayback };
