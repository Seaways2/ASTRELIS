// 2.19.3: playlist multi-select (click, Ctrl, Shift, Ctrl+A, Esc) and "Convert to"
// for the selected rows, from a right-click or the toolbar's selection bar.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const selection = {};
Function("exports", "require", ts.transpileModule(read("src/features/playlistSelection/selection.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(selection, name => {
  throw new Error(`unexpected import ${name}`);
});

const order = ["a", "b", "c", "d", "e"];
const ids = state => [...state.ids].sort();
const plain = { ctrl: false, shift: false }, ctrl = { ctrl: true, shift: false }, shift = { ctrl: false, shift: true }, both = { ctrl: true, shift: true };

test("click picks one row, Ctrl toggles, Shift draws a range from the anchor, Ctrl+Shift adds it", () => {
  let state = selection.clickSelection(selection.EMPTY_SELECTION, order, "b", plain);
  assert.deepEqual(ids(state), ["b"]);
  assert.equal(state.anchor, "b");
  state = selection.clickSelection(state, order, "d", shift);
  assert.deepEqual(ids(state), ["b", "c", "d"]);
  // Shift again redraws from the same anchor, upwards too.
  state = selection.clickSelection(state, order, "a", shift);
  assert.deepEqual(ids(state), ["a", "b"]);
  assert.equal(state.anchor, "b");
  state = selection.clickSelection(state, order, "e", ctrl);
  assert.deepEqual(ids(state), ["a", "b", "e"]);
  assert.equal(state.anchor, "e");
  state = selection.clickSelection(state, order, "a", ctrl);
  assert.deepEqual(ids(state), ["b", "e"]);
  assert.equal(state.anchor, "a", "Ctrl-clicking a row off still moves the anchor there");
  state = selection.clickSelection(state, order, "c", both);
  assert.deepEqual(ids(state), ["a", "b", "c", "e"]);
  assert.deepEqual(ids(selection.clickSelection(state, order, "c", plain)), ["c"]);
  // Shift with no anchor acts as a plain click; an unknown row changes nothing.
  assert.deepEqual(ids(selection.clickSelection(selection.EMPTY_SELECTION, order, "c", shift)), ["c"]);
  assert.equal(selection.clickSelection(state, order, "zz", plain), state);
});

test("Ctrl+Shift keeps the earlier picks and adds the whole range", () => {
  let state = selection.clickSelection(selection.EMPTY_SELECTION, order, "a", plain);
  state = selection.clickSelection(state, order, "c", ctrl);
  state = selection.clickSelection(state, order, "e", both);
  assert.deepEqual(ids(state), ["a", "c", "d", "e"]);
});

test("right-click keeps a selection it lands in and replaces one it misses; select all and prune", () => {
  const state = { ids: new Set(["b", "c"]), anchor: "b" };
  assert.equal(selection.contextSelection(state, "c"), state);
  assert.deepEqual(ids(selection.contextSelection(state, "e")), ["e"]);
  assert.deepEqual(ids(selection.selectAll(order)), order);
  assert.equal(selection.pruneSelection(state, order), state, "nothing removed: same object, no re-render");
  const pruned = selection.pruneSelection(state, ["a", "c", "d"]);
  assert.deepEqual(ids(pruned), ["c"]);
  assert.equal(pruned.anchor, undefined);
  // Ctrl-clicking the last row away keeps its anchor for a later Shift-click.
  const empty = { ids: new Set(), anchor: "c" };
  assert.equal(selection.pruneSelection(empty, order), empty);
  assert.equal(selection.pruneSelection(selection.EMPTY_SELECTION, []), selection.EMPTY_SELECTION);
  const items = order.map(id => ({ id }));
  assert.deepEqual(selection.selectedInOrder(items, { ids: new Set(["d", "a"]) }).map(item => item.id), ["a", "d"], "playlist order, not click order");
});

test("the table selects on click, converts the selection on right-click and keeps Space for playback", () => {
  const table = read("src/components/PlaylistTable.tsx");
  assert.match(table, /setSelection\(clickSelection\(usePlaylistSelection\.getState\(\)\.selection, order, track\.id, \{ ctrl, shift: event\.shiftKey \}\)\)/);
  assert.match(table, /const next = contextSelection\(usePlaylistSelection\.getState\(\)\.selection, track\.id\);/);
  assert.match(table, /openConvertMenu\(convertMenuAnchor\(event\.clientX, event\.clientY, convertible, picked\.length - convertible\.length\)\)/);
  assert.match(table, /\$\{selected \? "selected" : ""\}/);
  // Ctrl+A / Esc on the window: focusing the table would turn off Space and the arrows
  // (usePlaybackShortcuts skips .playlist-table), so the table never takes focus.
  assert.doesNotMatch(table, /tabIndex|\.focus\(/);
  assert.match(read("src/hooks/usePlaybackShortcuts.ts"), /\.playlist-table'\)/);
  assert.match(table, /window\.addEventListener\("keydown", key\)/);
  assert.match(table, /closest\('input,textarea,select,\[contenteditable="true"\],\[role="dialog"\],\[role="menu"\],\[role="listbox"\],/);
  // The other queue and removed rows.
  assert.match(table, /usePlaylistSelection\.getState\(\)\.clear\(\); closeConvertMenu\(\); \}, \[state\.viewedQueueKind\]\)/);
  assert.match(table, /pruneSelection\(live\.selection, order\)/);
  // Row buttons (favourite, remove) do not change the selection.
  assert.equal((table.match(/onClick=\{event => \{ event\.stopPropagation\(\);/g) || []).length, 2);
});

test("the selection bar takes the table head's place, so selecting never moves a row", () => {
  const table = read("src/components/PlaylistTable.tsx");
  assert.match(table, /<div className=\{`table-head \$\{selection\.ids\.size \? "selecting" : ""\}`\}>\{selection\.ids\.size \? <PlaylistSelectionBar \/>/);
  // Not in the toolbar: that row wraps at narrow widths and would push the rows down.
  assert.doesNotMatch(read("src/components/WorkspacePage.tsx"), /PlaylistSelectionBar/);
  const bar = read("src/features/playlistSelection/PlaylistSelectionBar.tsx");
  assert.match(bar, /if \(!count\) return null;/);
  assert.match(bar, /event\.stopPropagation\(\);/, "the opening click must not reach the menu's window listener");
  assert.match(bar, /disabled=\{!convertible\.length \|\| starting\}/);
  const css = read("src/features/playlistSelection/PlaylistSelection.css");
  assert.match(css, /\.playlist-table \.table-head\.selecting \{ display: flex; align-items: stretch; \}/);
  assert.match(css, /\.playlist-selection-bar button \{\n  flex: none;\n  height: 23px;/, "fits the 31 px head");
});

test("the menu works on the selection; formats are skipped per track; one start at a time", () => {
  const table = read("src/components/PlaylistTable.tsx");
  // A right-click that lands on nothing convertible closes a menu left open for earlier rows.
  assert.match(table, /onContextMenu=\{event => \{\s*\/\/[^\n]*\n\s*closeConvertMenu\(\);/);
  assert.match(table, /\[role="listbox"\],\[role="slider"\]'\)\) return;/, "the timeline's Esc (seek cancel) keeps the selection");
  const feature = read("src/features/audioConvert/audioConvert.ts");
  assert.match(feature, /const convert = tracks\.filter\(track => !sameFormat\(track, format\)\);/);
  assert.match(feature, /if \(!desktop \|\| !convert\.length \|\| useConvertStore\.getState\(\)\.starting\) return;/);
  assert.match(feature, /if \(convert\.length > CONVERT_MAX_TRACKS\) \{\s*useConvertStore\.setState\(\{ startError: translate\("convert\.tooMany"/);
  assert.match(feature, /finally \{\s*useConvertStore\.setState\(\{ starting: undefined \}\);/);
  assert.match(feature, /const items = convert\.map\(track => \(\{ path: track\.sourcePath, duration: track\.duration \}\)\);/);
  assert.match(read("electron/ipc/audioConvertIpc.ts"), /export const CONVERT_MAX_ITEMS = 10000;/);
  assert.match(feature, /export const CONVERT_MAX_TRACKS = 10000;/);
  assert.match(read("src/features/audioConvert/ConvertToast.tsx"), /if \(starting && !state\?\.running\) return <div className="convert-toast"/);
  const menu = read("src/features/audioConvert/ConvertMenu.tsx");
  assert.match(menu, /const none = convert\.length === 0;/);
  assert.match(menu, /disabled=\{none \|\| starting\}/);
  assert.match(menu, /window\.addEventListener\("keydown", key, true\);/, "Esc closes the menu before it can clear the selection");
});

test("selected rows outrank the surface and light-theme row rules", () => {
  const css = read("src/features/playlistSelection/PlaylistSelection.css");
  // surfaces.css resets row backgrounds with this prefix; the selected rule must outrank it.
  assert.match(css, /\.app-shell:not\(\.obs-mode\):not\(\.immersive-mode\) \.playlist-table \.table-row\.selected,/);
  assert.match(css, /\.playlist-table \.table-row \{ cursor: default; user-select: none; \}/);
  // global.css's light hover rule is !important behind .workspace-page (0,8,0).
  assert.match(readGlobalStyles(), /\.workspace-page :is\(\n[^)]*\.playlist-table \.table-row:hover\n\) \{\n  background: var\(--light-control-active-fill\) !important;/);
  assert.match(css, /\.app-shell\.theme-light:not\(\.obs-mode\):not\(\.immersive-mode\) \.workspace-page \.playlist-section \.playlist-table \.table-row\.selected:hover \{\n  background: [^;]+ !important;/);
  assert.match(css, /\.workspace-page \.playlist-selection-bar button\.playlist-selection-convert \{\n  color: #061013 !important;\n  background: var\(--accent, #3f97a5\) !important;/);
  const convertCss = read("src/features/audioConvert/AudioConvert.css");
  assert.match(convertCss, /\.convert-menu button \.convert-menu-skip \{ margin-left: auto;/);
  assert.match(convertCss, /\.app-shell\.theme-light \.folder-protection-menu\.convert-menu small\.convert-menu-skipped \{ color: #8a6210 !important; \}/);
});
