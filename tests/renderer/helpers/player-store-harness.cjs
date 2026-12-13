const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../../..");
function loadPlayerStore({ desktop, parseBlob = async () => ({ common: {} }), initialStorage = [] } = {}) {
  const persisted = new Map(initialStorage);
  const revoked = [];
  let savedCallback = () => {};
  const events = {};
  let objectId = 0;
  const localStorage = {
    getItem: key => persisted.get(key) ?? null,
    setItem: (key, value) => persisted.set(key, value),
    removeItem: key => persisted.delete(key)
  };
  const URL = { createObjectURL: () => `blob:test-${++objectId}`, revokeObjectURL: value => revoked.push(value) };
  const source = fs.readFileSync(path.join(root, "src/stores/playerStore.ts"), "utf8");
  const javascript = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const module = { exports: {} };
  const helper = { exports: {} };
  Function("exports", "module", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/videoTrack.ts"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }
  }).outputText)(helper.exports, helper);
  if (desktop?.library && !desktop.library.visibility) desktop.library.visibility = async () => ({ok:true,configured:false,unlocked:false,roots:[]});
  const visibilityUtils = { exports: {} }, visibility = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root,"src/utils/folderVisibility.ts"),"utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(visibilityUtils.exports);
  Function("exports","require","window",ts.transpileModule(fs.readFileSync(path.join(root,"src/stores/folderVisibilityStore.ts"),"utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(visibility.exports, name => name === "../utils/folderVisibility" ? visibilityUtils.exports : require(name), {desktop});
  visibility.exports.applyVisibility({});
  // The thumbnail refresh helper dispatches a DOM event; record the calls instead.
  const thumbnailRefreshes = [];
  const thumbnailRefresh = {
    LIBRARY_THUMBNAILS_REFRESH_EVENT: "astrelis:library-thumbnails-refresh",
    refreshLibraryThumbnails: sources => thumbnailRefreshes.push(sources)
  };
  const relocateTrack = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/relocateTrack.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(relocateTrack.exports);
  const onlineTrack = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/onlineTrack.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(onlineTrack.exports);
  const onlineTabs = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/onlineTabs.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(onlineTabs.exports);
  // ONLINE-RACK-DEMO: the online-rack module playerStore imports,
  // also handed to tests as exports.onlineRackDemo (its session state belongs to this store).
  const onlineRackDemo = { exports: {} };
  module.exports.onlineRackDemo = onlineRackDemo.exports;
  Function("exports", "require", ts.transpileModule(fs.readFileSync(path.join(root, "src/features/onlineRackDemo/onlineRackDemo.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(onlineRackDemo.exports, name => name === "../../utils/onlineTrack" ? onlineTrack.exports : require(name));
  const backgroundDisplay = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/backgroundDisplay.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(backgroundDisplay.exports);
  const visualizerMode = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/utils/visualizerMode.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(visualizerMode.exports);
  // Studio VU's reference level (default and validation).
  const vuBallistics = { exports: {} };
  Function("exports", ts.transpileModule(fs.readFileSync(path.join(root, "src/visualizers/vuBallistics.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(vuBallistics.exports);
  const requireModule = name => name === "./folderVisibilityStore" ? visibility.exports : name === "../utils/videoTrack" ? helper.exports : name === "music-metadata" ? { parseBlob }
    : name.includes("libraryCoverMerge") ? { mergeScannedLibrary: tracks => tracks, sanitizeLibraryFolders: folders => folders }
    : name === "../utils/libraryThumbnailRefresh" ? thumbnailRefresh
    : name === "../utils/visualizerMode" ? visualizerMode.exports
    : name === "../visualizers/vuBallistics" ? vuBallistics.exports
    : name === "../utils/relocateTrack" ? relocateTrack.exports
    : name === "../utils/onlineTrack" ? onlineTrack.exports
    : name === "../utils/onlineTabs" ? onlineTabs.exports
    : name === "../utils/backgroundDisplay" ? backgroundDisplay.exports
    : name === "../features/onlineRackDemo/onlineRackDemo" ? onlineRackDemo.exports
    : require(name);
  Function("exports", "module", "require", "localStorage", "window", "URL", javascript)(
    module.exports, module, requireModule, localStorage, { desktop, clearTimeout() {}, setTimeout(fn) { savedCallback = fn; return 1; }, addEventListener(name, fn) { events[name] = fn; } }, URL);
  return { store: module.exports.usePlayerStore, exports: module.exports, persisted, revoked, flush: () => savedCallback(), events, thumbnailRefreshes };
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
