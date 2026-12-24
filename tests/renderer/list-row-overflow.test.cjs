// Long file names (4K video releases) must not push a row's other columns out
// of view: a bare 1fr track grows to the title's min-content width (2.18.17).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("the playlist keeps format, size and the remove button in the row however long the title", () => {
  const css = readGlobalStyles();
  assert.match(css, /\.table-head, \.table-row \{ display: grid; grid-template-columns: 45px minmax\(0, 1fr\) 75px 90px 72px;/);
  assert.match(css, /\.table-head > \*, \.table-row > \* \{ min-width: 0; padding: 0 11px; \}/);
  assert.match(css, /\.table-row > span \{ overflow: hidden; white-space: nowrap; text-overflow: ellipsis; \}/);
  // No later rule brings the bare track back.
  for (const file of ["src/styles/global.css", "src/styles/workspace-modules.css", "src/styles/surfaces.css", "src/styles/rounded.css"])
    for (const [, selector, body] of (file.endsWith("/global.css") ? readGlobalStyles() : read(file)).matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      if (!/\.table-(row|head)\b/.test(selector)) continue;
      const columns = /grid-template-columns:([^;]*)/.exec(body)?.[1];
      if (columns) assert.doesNotMatch(columns.replace(/minmax\([^)]*\)/g, ""), /\b1fr\b/, `${file}: ${selector.trim()}`);
    }
});

test("the details view's column minimums fit the 900px it reserves", () => {
  // 900 - 2 border - 20 padding - 6 gaps of 10 = 818px; the fixed columns take 395.
  const css = readGlobalStyles();
  const columns = /\.library-detail-head, \.library-view-details \.library-entry \{[^}]*grid-template-columns: ([^;]*);/.exec(css)[1];
  const minimum = columns.split(/\s+(?![^(]*\))/).reduce((sum, track) => sum + Number((/^minmax\((\d+)px/.exec(track) || /^(\d+)px$/.exec(track))[1]), 0);
  assert.ok(minimum <= 818, `minimums ${minimum}px`);
  assert.match(css, /\.library-grid\.advanced\.library-view-details \{[^}]*min-width: 900px/);
});

test("the folder breadcrumb: Up one level is its only button, shown in every folder (2.18.19)", () => {
  // The user feared clicking the root by mistake: it is plain text now, and the
  // first level below the root also gets Up one level (it leads to the root).
  const library = read("src/components/MusicLibrary.tsx");
  // 2.18.55: the fullscreen toggle follows Up one level, and the bar shows at the root and while
  // searching too. Up stays in place, disabled there, so the toggle never slides under a click on Up.
  assert.match(library, /\{facet === "文件夹" && <div className="folder-breadcrumb"><button className="folder-parent-action"[^>]*disabled=\{!folderPath \|\| Boolean\(deferredQuery\)\} onClick=\{navigateToParentFolder\}><ArrowUp \/> \{t\("library\.parent"\)\}<\/button>\{fullscreenToggle\}<i className="folder-breadcrumb-divider" aria-hidden="true" \/>\{deferredQuery \? <em className="folder-breadcrumb-root"><Search \/> \{t\("library\.searchResults"\)\}<\/em> : <><em className="folder-breadcrumb-root"><Grid3X3 \/> \{t\("library\.root"\)\}<\/em>\{folderPath && <><ChevronRight \/><span>\{folderPath\}<\/span><\/>\}<\/>\}<\/div>\}/);
  assert.match(library, /\{facet !== "文件夹" && facet !== "收藏" && <div className="folder-breadcrumb"><button[^>]*>[^]*?<\/button>\{fullscreenToggle\}/, "the category bar keeps the toggle while searching");
  // At the first level parentFolder is "", which is the root.
  assert.match(library, /const navigateToParentFolder = \(\) => \{\s*setFacet\("文件夹"\);\s*setFolderPath\(parentFolder\);/);
  assert.doesNotMatch(library, /folder-root-action/);
  const css = readGlobalStyles();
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
  assert.match(block, /\{\(facet === "文件夹" \|\| facet === "收藏"\) && <button type="button" className="library-preview-parent" disabled=\{facet !== "文件夹" \|\| !folderPath\} onMouseDown=\{event => onFullscreenBreadcrumbMouseDown\(event, navigateToParentFolder\)\} onClick=\{\(\) => onFullscreenBreadcrumbClick\(navigateToParentFolder\)\}><ArrowUp \/>\{t\("library\.parent"\)\}<\/button>\}/);
  assert.doesNotMatch(block, /parentFolder &&/);
  // 2.18.55: the same toggle, now Exit fullscreen, right after it; then the divider.
  assert.match(block, /<\/button>\}\n\s*\{fullscreenToggle\}\n\s*<i className="folder-breadcrumb-divider" aria-hidden="true" \/>\n[^\n]*\n\s*\{facet === "文件夹" && deferredQuery \? <em className="library-preview-root"><Search \/>\{t\("library\.searchResults"\)\}<\/em> : <>\n\s*<em className="library-preview-root">/);
  assert.match(block, /<em className="library-preview-root"><Grid3X3 \/>\{t\("library\.root"\)\}<\/em>/);
  assert.doesNotMatch(block, /<button[^>]*>\s*<Grid3X3/, "the root is not a button");
  assert.ok(block.indexOf("library-preview-parent") < block.indexOf("library-preview-root"));
  const css = readGlobalStyles();
  assert.match(css, /\.library-preview-breadcrumb > \.library-preview-root \{[^}]*cursor: default;/);
});

test("one fullscreen toggle in the path bar; the fullscreen toolbar is on top (2.18.55)", () => {
  const library = read("src/components/MusicLibrary.tsx");
  // Defined once, used by the folder, category and favorites bars and the fullscreen bar.
  assert.equal((library.match(/className="library-mosaic-preview-toggle"/g) || []).length, 1);
  assert.equal((library.match(/\{fullscreenToggle\}/g) || []).length, 4);
  assert.match(library, /\{previewFullscreen \? <Shrink \/> : <Expand \/>\}/);
  const toolbar = library.slice(library.indexOf('<div className="library-view-toolbar">'), library.indexOf("</section>", library.indexOf('<div className="library-view-toolbar">')));
  assert.equal((toolbar.match(/\{fullscreenToggle\}/g) || []).length, 1, "only inside the fullscreen path bar");
  assert.ok(toolbar.indexOf("{fullscreenToggle}") < toolbar.indexOf('<div className="facet-tabs">'));
  const i18n = read("src/i18n/index.ts");
  assert.match(i18n, /"library\.previewExit": "退出全屏"/);
  assert.doesNotMatch(i18n, /退出预览/);
  const css = readGlobalStyles();
  assert.match(css, /\.music-library\.library-mosaic-fullscreen:fullscreen \.library-view-toolbar \{ order: 0;/);
  assert.doesNotMatch(css, /\.library-mosaic-fullscreen:fullscreen \.library-mosaic-preview-toggle \{ order:/);
  assert.match(css, /\.folder-breadcrumb \.library-mosaic-preview-toggle \{ width: 30px; height: 30px;/);
  assert.match(css, /\.folder-breadcrumb \.library-mosaic-preview-toggle > span \{ display: none; \}/);
  assert.match(css, /\.folder-breadcrumb \.folder-parent-action:disabled \{[^}]*pointer-events: none;/);
  assert.match(css, /\.music-library\.library-mosaic-fullscreen:fullscreen \.library-preview-breadcrumb \.library-preview-parent:disabled \{[^}]*pointer-events: none;/);
  assert.equal((read("src/i18n/index.ts").match(/"library\.searchResults": /g) || []).length, 3);
  // Focus follows to the toggle that is shown after switching (the other bar's is hidden or gone).
  assert.match(library, /refocusFullscreenToggle\.current = document\.activeElement instanceof HTMLElement && document\.activeElement\.classList\.contains\("library-mosaic-preview-toggle"\);/);
  assert.match(library, /if \(document\.activeElement instanceof HTMLElement && document\.activeElement\.closest\("\.library-preview-breadcrumb"\)\) refocusFullscreenToggle\.current = true;\s*setPreviewFullscreen/, "Escape keeps focus too");
  assert.match(css, /\.library-view-toolbar \.library-preview-breadcrumb button:focus-visible \{ outline-offset: -3px; \}/);
  assert.match(library, /const bar = previewFullscreen \? "\.library-preview-breadcrumb" : "\.folder-breadcrumb";/);
  assert.match(library, /\.find\(toggle => toggle\.getClientRects\(\)\.length > 0\);\s*shown\?\.focus\(\{ preventScroll: true \}\);\s*\}, \[previewFullscreen\]\);/);
});

test("long names wrap in dialogs and settings instead of running out of their box", () => {
  assert.match(read("src/components/FolderProtection.css"), /\.folder-protection-dialog p\{[^}]*overflow-wrap:anywhere\}/);
  const flow = read("src/components/MediaFlow.css");
  assert.match(flow, /\.film-results \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(flow, /\.library-artwork-dialog \.film-results button \{ min-width: 0; white-space: normal; \}/);
  assert.match(flow, /\.film-results button > span \{ min-width: 0; overflow-wrap: anywhere; \}/);
  assert.match(read("src/styles/workspace-modules.css"), /\.app-shell \.appearance-layout \.appearance-controls > label > span > small \{ overflow-wrap: anywhere; \}/);
});
