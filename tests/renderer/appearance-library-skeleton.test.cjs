// 2.18.40 appearance: skeletons while lists load, and no false "empty library"
// at startup before the index has been read.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const css = read("src/styles/appearance/library.css").replace(/\/\*[\s\S]*?\*\//g, "");

test("the store marks the library hydrated on every way out of hydrateLibrary", async () => {
  const loadDerivedIndex = async () => null;
  const ways = {
    "loaded": [{ load: async () => ({ status: "ok", tracks: [], folders: [], revision: 3 }), loadDerivedIndex }, ""],
    "error status": [{ load: async () => ({ status: "error", error: { code: "E_INDEX", message: "broken" } }) }, "E_INDEX: broken"],
    "load failed": [{ load: async () => { throw new Error("no answer"); } }, "no answer"]
  };
  for (const [way, [library, error]] of Object.entries(ways)) {
    let hydratedWhileLoading;
    const h = loadPlayerStore({ desktop: { library: { ...library, load: () => { hydratedWhileLoading = h.store.getState().libraryHydrated; return library.load(); } } } });
    assert.equal(h.store.getState().libraryHydrated, false, way);
    await h.store.getState().hydrateLibrary();
    assert.equal(hydratedWhileLoading, false, `${way}: skeletons while loading`);
    assert.equal(h.store.getState().libraryHydrated, true, way);
    assert.equal(h.store.getState().libraryError, error, way);
  }
  // The plain renderer without the desktop bridge; a second call changes nothing.
  const { store } = loadPlayerStore();
  assert.equal(store.getState().libraryHydrated, false);
  await store.getState().hydrateLibrary();
  const settled = store.getState();
  assert.equal(settled.libraryHydrated, true);
  await store.getState().hydrateLibrary();
  assert.equal(store.getState(), settled);
});

test("the media centre shows skeleton cards until hydrated, then the real empty state", () => {
  const library = read("src/components/MusicLibrary.tsx");
  assert.match(library, /libraryHydrated: store\.libraryHydrated,/);
  assert.match(library, /\{!totalListItems && !state\.libraryHydrated && <LoadingSkeleton layout=\{libraryView === "details" \? "rows" : libraryView === "flow" \? "flow" : "cards"\}/);
  assert.match(library, /\{!totalListItems && state\.libraryHydrated && <div className="library-empty">/);
  assert.match(library, /t\(state\.libraryHydrated \? "library\.create" : "media\.libraryLoading"\)/);
});

test("the online page shows skeletons while results load and an empty state for no playlists", () => {
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /const skeleton = pending === "playlist" \|\| pending === "playlists" \|\| \(pending === "search" && view === "search" && !songs\.length\);/);
  assert.match(surface, /setPending\(more \? null : "search"\);/, "loading more keeps the list and the button spinner");
  assert.match(surface, /setPending\("playlists"\);/);
  assert.match(surface, /setPending\("playlist"\);/);
  // Every way a load is abandoned clears the skeleton.
  // (and the search button's spinner: a load cut off this way never clears `loading` itself, 2.19.0 review).
  assert.match(surface, /playlistLoad\.current\+\+; setLoading\(false\); setLoadingMore\(false\); setPending\(null\); setView\("playlists"\);/);
  assert.match(surface, /memory\.scrollTop = 0;\s*\/\/[^\n]*\n\s*setLoading\(false\); setPending\(null\);\s*setPlaylists\(\[\]\)/);
  assert.match(surface, /\{!skeleton && view === "playlists" && playlists\.length > 0 && /);
  assert.ok(surface.indexOf('className={`netease-playlist-toolbar') < surface.indexOf("{skeleton ? <LoadingSkeleton"), "the open playlist's bar stays above the skeleton");
  assert.match(surface, /view === "playlists" && !playlists\.length && !error && <div className="netease-empty"><ListMusic \/><b>\{t\("appearanceLibrary\.playlistsEmpty"\)\}/);
});

test("the skeleton component is static shapes with a status role", () => {
  const component = read("src/components/LoadingSkeleton.tsx");
  assert.match(component, /role="status" aria-busy="true" aria-label=\{label\}/);
  const exports = {};
  Function("exports", "require", ts.transpileModule(component, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText)(exports, () => ({ jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) }));
  const tree = exports.LoadingSkeleton({ layout: "rows", count: 3, label: "Loading" });
  assert.equal(tree.props.className, "loading-skeleton loading-skeleton-rows");
  assert.equal(tree.props.children.length, 3);
});

test("the light band moves by transform only and stops with reduced motion, animations off and low performance", () => {
  assert.match(css, /\.loading-skeleton::after \{[^}]*transform: translateX\(-100%\); animation: loading-skeleton-sweep 2\.4s ease-in-out infinite;/);
  assert.match(css, /@keyframes loading-skeleton-sweep \{ to \{ transform: translateX\(100%\); \} \}/);
  assert.doesNotMatch(css, /@keyframes loading-skeleton-sweep \{[^}]*background-position/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.loading-skeleton::after \{ display: none; animation: none; \} \}/);
  assert.match(css, /\.animations-off \.loading-skeleton::after,\s*\.low-performance-mode \.loading-skeleton::after \{ display: none; animation: none; \}/);
  assert.match(css, /\.app-shell\.theme-light \.loading-skeleton-item \{/);
});

test("new strings exist in all three languages", () => {
  const source = read("src/i18n/appearance/library.ts");
  const exports = {};
  Function("exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports);
  const messages = exports.appearanceLibraryMessages;
  const keys = Object.keys(messages["zh-CN"]);
  for (const key of ["appearanceLibrary.onlineLoading", "appearanceLibrary.playlistsEmpty", "appearanceLibrary.playlistsEmptyHint"]) assert.ok(keys.includes(key), key);
  for (const language of ["en-US", "ja-JP"]) assert.deepEqual(Object.keys(messages[language]).sort(), [...keys].sort(), language);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) assert.match(messages[language]["appearanceLibrary.playlistsEmptyHint"], /\{name\}/);
});
