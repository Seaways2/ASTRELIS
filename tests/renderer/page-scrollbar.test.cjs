// 2.18.53: the media centre's page scrollbar was a flat, opaque pale block with arrows (Chromium drops
// every ::-webkit-scrollbar rule once scrollbar-color is set), and the play queue had no scrollbar at all.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, "");
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const menuCss = stripComments(read("src/styles/menu-theme.css"));
const modulesCss = stripComments(read("src/styles/workspace-modules.css"));
const scroller = ".app-shell .page-content:is(:has(.music-library .library-grid),:has(> .playlist-section))";
const block = selector => {
  const match = menuCss.match(new RegExp(`${escape(selector)}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `missing rule ${selector}`);
  return match[1];
};

test("the media centre and the play queue show the styled webkit scrollbar, not the flat standard one", () => {
  const base = block(scroller);
  assert.match(base, /scrollbar-width:\s*auto/);
  assert.match(base, /scrollbar-color:\s*auto/, "a scrollbar-color here makes Chromium ignore the webkit rules");
  assert.match(base, /--library-scroll-thumb:\s*color-mix\(in srgb,var\(--accent\) \d+%,transparent\)/);
  assert.doesNotMatch(menuCss, /page-content[^{]*\{[^}]*scrollbar-color:(?!\s*auto)/, "no page scroller sets a scrollbar colour");
  assert.match(block(`${scroller}::-webkit-scrollbar`), /display:block;\s*width:10px;\s*height:10px/);
  assert.match(block(`${scroller}::-webkit-scrollbar-button`), /display:none/);
  assert.match(block(`${scroller}::-webkit-scrollbar-thumb`), /background:var\(--library-scroll-thumb\);\s*background-clip:padding-box;\s*border:2px solid transparent;\s*border-radius:8px/);
  assert.match(block(`${scroller}::-webkit-scrollbar-track`), /background:var\(--library-scroll-track\)/);
  assert.match(block(`${scroller}::-webkit-scrollbar-track:vertical`), /margin:18px 0 8px/, "the bar starts level with the toolbar");
  assert.match(block(`${scroller}::-webkit-scrollbar-thumb:hover`), /var\(--library-scroll-thumb-hover\)/);
  assert.match(block(`.app-shell.theme-light ${scroller.slice(".app-shell ".length)}`), /--library-scroll-thumb:/);
});

test("the open online list shares the same scrollbar (2.18.56)", () => {
  const online = ".app-shell .netease-results";
  assert.match(menuCss, new RegExp(`${escape(online)},\\s*${escape(scroller)}\\s*\\{`));
  assert.match(menuCss, new RegExp(`\\.app-shell\\.theme-light \\.netease-results,\\s*${escape(`.app-shell.theme-light ${scroller.slice(".app-shell ".length)}`)}\\s*\\{`));
  for (const part of ["", "-button", "-corner", "-track", "-thumb", "-thumb:hover", "-thumb:active"])
    assert.match(menuCss, new RegExp(`${escape(`${online}::-webkit-scrollbar${part}, ${scroller}::-webkit-scrollbar${part}`)}\\s*\\{`), `::-webkit-scrollbar${part}`);
  assert.match(block(`${online}::-webkit-scrollbar-track:vertical`), /margin:0 0 8px/);
  assert.doesNotMatch(readGlobalStyles(), /\.netease-results[^{]*\{[^}]*scrollbar-(color|width)/, "a scrollbar-color would turn the webkit rules off");
});

test("the bar sits in the gap before the meters, clear of the meters' fold toggle, and the content keeps its width", () => {
  const pages = ".page-content:is(:has(.music-library .library-grid), :has(> .playlist-section))";
  assert.match(modulesCss, new RegExp(`\\.app-shell ${escape(pages)}\\s*\\{\\s*scrollbar-gutter:\\s*stable;\\s*\\}`));
  assert.match(modulesCss, new RegExp(`\\.app-shell \\.workspace:has\\(> \\.meter-edge-toggle\\.expanded\\) ${escape(pages)}\\s*\\{\\s*margin-right:\\s*-14px;\\s*padding-right:\\s*4px;\\s*\\}`));
  const owner = escape(".app-shell .workspace:has(.page-content .music-library .library-grid, .page-content > .playlist-section) > .meter-edge-toggle");
  assert.match(modulesCss, new RegExp(`${owner}\\.expanded\\s*\\{\\s*left:\\s*0;\\s*width:\\s*10px;\\s*\\}`));
  assert.match(modulesCss, new RegExp(`${owner}\\.collapsed\\s*\\{\\s*width:\\s*14px;\\s*padding-right:\\s*3px;\\s*\\}`));
  for (const css of [modulesCss, menuCss]) {
    assert.doesNotMatch(css, /:has\([^()]*(?:\([^()]*\)[^()]*)*:has\(/, ":has() cannot nest inside :has(); Chromium drops the whole rule");
  }
  const global = readGlobalStyles();
  assert.match(global, /\.workspace-page[^{]*\{[^}]*padding:\s*24px 14px/, "the 14px the page reaches over");
});

test("the play queue's scrollbar stays out of its fade mask", () => {
  const rule = modulesCss.match(/\.app-shell \.page-content:has\(> \.playlist-section\)\s*\{([^}]*)\}/);
  assert.ok(rule, "missing playlist page mask rule");
  assert.match(rule[1], /mask-image:\s*linear-gradient\(transparent 0, #000 22px, #000 calc\(100% - 22px\), transparent\), linear-gradient\(#000, #000\)/);
  assert.match(rule[1], /mask-size:\s*calc\(100% - var\(--scrollbar-width, 0px\)\) 100%, var\(--scrollbar-width, 0px\) 100%/);
  assert.match(rule[1], /mask-position:\s*left top, right top/);
  const table = read("src/components/PlaylistTable.tsx");
  assert.match(table, /import \{ trackScrollbarWidth \} from "\.\.\/utils\/scrollbarWidth";/);
  assert.match(table, /tableRef\.current\?\.closest<HTMLElement>\("\.page-content"\);\s*return scroller \? trackScrollbarWidth\(scroller\) : undefined;/);
  assert.match(table, /<div className="playlist-table" ref=\{tableRef\}>/);
});
