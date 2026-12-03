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

test("the folder breadcrumb: Up one level is its only button, shown in every folder (2.18.19)", () => {
  // The user feared clicking the root by mistake: it is plain text now, and the
  // first level below the root also gets Up one level (it leads to the root).
  const library = read("src/components/MusicLibrary.tsx");
  assert.match(library, /<div className="folder-breadcrumb"><button className="folder-parent-action"[^>]*onClick=\{navigateToParentFolder\}><ArrowUp \/> \{t\("library\.parent"\)\}<\/button><i className="folder-breadcrumb-divider" aria-hidden="true" \/><em className="folder-breadcrumb-root"><Grid3X3 \/> \{t\("library\.root"\)\}<\/em><ChevronRight \/><span>\{folderPath\}<\/span><\/div>/);
  // At the first level parentFolder is "", which is the root.
  assert.match(library, /const navigateToParentFolder = \(\) => \{\s*setFacet\("文件夹"\);\s*setFolderPath\(parentFolder\);/);
  assert.doesNotMatch(library, /folder-root-action/);
  const css = read("src/styles/global.css");
  assert.match(css, /\.folder-breadcrumb \.folder-parent-action \{ min-height: 30px;[^}]*border: 1px solid/);
  assert.match(css, /\.folder-breadcrumb-divider \{[^}]*width: 1px;/);
  assert.match(css, /\.folder-breadcrumb-root \{[^}]*cursor: default;/);
});

test("the fullscreen mosaic breadcrumb follows the window's: Up one level first, the root a label (2.18.21)", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const crumb = library.slice(library.indexOf('<div className="library-preview-breadcrumb">'));
  const block = crumb.slice(0, crumb.indexOf("</div>"));
  assert.ok(block.length > 0);
  // Up one level in every folder (no `parentFolder &&` guard), before the root label.
  assert.match(block, /\{facet === "文件夹" && folderPath && <><button type="button" className="library-preview-parent" onMouseDown=\{event => onFullscreenBreadcrumbMouseDown\(event, navigateToParentFolder\)\} onClick=\{\(\) => onFullscreenBreadcrumbClick\(navigateToParentFolder\)\}><ArrowUp \/>\{t\("library\.parent"\)\}<\/button><i className="folder-breadcrumb-divider" aria-hidden="true" \/><\/>\}/);
  assert.doesNotMatch(block, /parentFolder &&/);
  assert.match(block, /<em className="library-preview-root"><Grid3X3 \/>\{t\("library\.root"\)\}<\/em>/);
  assert.doesNotMatch(block, /<button[^>]*>\s*<Grid3X3/, "the root is not a button");
  assert.ok(block.indexOf("library-preview-parent") < block.indexOf("library-preview-root"));
  const css = read("src/styles/global.css");
  assert.match(css, /\.library-preview-breadcrumb > \.library-preview-root \{[^}]*cursor: default;/);
});

test("long names wrap in dialogs and settings instead of running out of their box", () => {
  assert.match(read("src/components/FolderProtection.css"), /\.folder-protection-dialog p\{[^}]*overflow-wrap:anywhere\}/);
  const flow = read("src/components/MediaFlow.css");
  assert.match(flow, /\.film-results \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(flow, /\.library-artwork-dialog \.film-results button \{ min-width: 0; white-space: normal; \}/);
  assert.match(flow, /\.film-results button > span \{ min-width: 0; overflow-wrap: anywhere; \}/);
  assert.match(read("src/styles/workspace-modules.css"), /\.app-shell \.appearance-layout \.appearance-controls > label > span > small \{ overflow-wrap: anywhere; \}/);
});
