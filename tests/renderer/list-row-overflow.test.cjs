// Long file names (4K video releases) must not push a row's other columns out
// of view: a bare 1fr track grows to the title's min-content width (2.18.17).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("the playlist keeps format, size and the remove button in the row however long the title", () => {
  const css = read("src/styles/global.css");
  assert.match(css, /\.table-head, \.table-row \{ display: grid; grid-template-columns: 45px minmax\(0, 1fr\) 75px 90px 72px;/);
  assert.match(css, /\.table-head > \*, \.table-row > \* \{ min-width: 0; padding: 0 11px; \}/);
  assert.match(css, /\.table-row > span \{ overflow: hidden; white-space: nowrap; text-overflow: ellipsis; \}/);
  // No later rule brings the bare track back.
  for (const file of ["src/styles/global.css", "src/styles/workspace-modules.css", "src/styles/surfaces.css", "src/styles/rounded.css"])
    for (const [, selector, body] of read(file).matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      if (!/\.table-(row|head)\b/.test(selector)) continue;
      const columns = /grid-template-columns:([^;]*)/.exec(body)?.[1];
      if (columns) assert.doesNotMatch(columns.replace(/minmax\([^)]*\)/g, ""), /\b1fr\b/, `${file}: ${selector.trim()}`);
    }
});

test("the details view's column minimums fit the 900px it reserves", () => {
  // 900 - 2 border - 20 padding - 6 gaps of 10 = 818px; the fixed columns take 395.
  const css = read("src/styles/global.css");
  const columns = /\.library-detail-head, \.library-view-details \.library-entry \{[^}]*grid-template-columns: ([^;]*);/.exec(css)[1];
  const minimum = columns.split(/\s+(?![^(]*\))/).reduce((sum, track) => sum + Number((/^minmax\((\d+)px/.exec(track) || /^(\d+)px$/.exec(track))[1]), 0);
  assert.ok(minimum <= 818, `minimums ${minimum}px`);
  assert.match(css, /\.library-grid\.advanced\.library-view-details \{[^}]*min-width: 900px/);
});

test("the folder breadcrumb: Up one level first and set apart, the root as visible as it (2.18.18)", () => {
  const library = read("src/components/MusicLibrary.tsx");
  assert.match(library, /<div className="folder-breadcrumb">\{parentFolder && <><button className="folder-parent-action"[^>]*>[\s\S]{0,80}<\/button><i className="folder-breadcrumb-divider" aria-hidden="true" \/><\/>\}<button className="folder-root-action" onClick=\{\(\) => setFolderPath\(""\)\}><Grid3X3 \/> \{t\("library\.root"\)\}<\/button><ChevronRight \/><span>\{folderPath\}<\/span><\/div>/);
  assert.match(library, /<button className="folder-root-action" onClick=\{\(\) => \{ setValue\("全部"\); setCategoryId\(""\); \}\}>/);
  const css = read("src/styles/global.css");
  assert.match(css, /\.folder-breadcrumb :is\(\.folder-parent-action, \.folder-root-action\) \{ min-height: 30px;[^}]*border: 1px solid/);
  assert.doesNotMatch(css, /\.folder-breadcrumb \.folder-parent-action/, "both buttons share every rule");
  assert.match(css, /\.folder-breadcrumb-divider \{[^}]*width: 1px;/);
});

test("long names wrap in dialogs and settings instead of running out of their box", () => {
  assert.match(read("src/components/FolderProtection.css"), /\.folder-protection-dialog p\{[^}]*overflow-wrap:anywhere\}/);
  const flow = read("src/components/MediaFlow.css");
  assert.match(flow, /\.film-results \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(flow, /\.library-artwork-dialog \.film-results button \{ min-width: 0; white-space: normal; \}/);
  assert.match(flow, /\.film-results button > span \{ min-width: 0; overflow-wrap: anywhere; \}/);
  assert.match(read("src/styles/workspace-modules.css"), /\.app-shell \.appearance-layout \.appearance-controls > label > span > small \{ overflow-wrap: anywhere; \}/);
});
