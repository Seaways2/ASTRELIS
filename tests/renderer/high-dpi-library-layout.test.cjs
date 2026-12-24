// 2.18.5 field archive item 3: at 225-300% Windows scaling a 4K panel leaves
// 1822x912 CSS px or less, so the cover flow dropped into compact cards with a
// one-line title. Short windows now merge the library rows into the title row,
// use a tighter transport and let cards grow past 660 CSS px above 200%.
// Ordinary sizes (>= 950 CSS px tall, <= 200% scaling) must stay exactly as before.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, "");

const flowSource = read("src/components/MediaFlow.tsx");
const compiled = ts.transpileModule(flowSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
}).outputText;
const flowModule = { exports: {} };
vm.runInNewContext(compiled, { module: flowModule, exports: flowModule.exports, require: () => ({}) });
const { flowCardHeight, FLOW_COMPACT_CARD_HEIGHT } = flowModule.exports;
const previousCardHeight = (height, zoom) => Math.max(150, Math.round(Math.max(180, Math.min(660, height - 68)) * zoom));

/** Top-level @media blocks of a stylesheet, with their prelude and body. */
const mediaBlocks = css => {
  const blocks = [];
  let depth = 0, start = -1, prelude = "";
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") {
      if (depth === 0) {
        const head = css.slice(css.lastIndexOf("}", i) + 1, i).trim();
        if (head.startsWith("@media")) { start = i + 1; prelude = head; }
      }
      depth++;
    } else if (css[i] === "}") {
      depth--;
      if (depth === 0 && start >= 0) { blocks.push({ prelude, start, end: i, body: css.slice(start, i) }); start = -1; }
    }
  }
  return blocks;
};
const normalise = text => text.replace(/\s+/g, "");

test("cover flow cards keep the old size at 200% scaling or less", () => {
  assert.equal(FLOW_COMPACT_CARD_HEIGHT, 340);
  for (const dpr of [1, 1.25, 1.5, 1.75, 2])
    for (let height = 150; height <= 1600; height += 7)
      for (const zoom of [1, .5])
        assert.equal(flowCardHeight(height, zoom, dpr), previousCardHeight(height, zoom), `${height} px at ${dpr}x, zoom ${zoom}`);
  // A missing or broken ratio falls back to 1.
  for (const dpr of [0, -1, NaN, Infinity]) assert.equal(flowCardHeight(1400, 1, dpr), 660);
});

test("above 200% the field cases leave compact mode and the cap stays inside the panel", () => {
  // 1822x912 at 225%, with the merged title row: a 662 px flow.
  assert.equal(flowCardHeight(662, 1, 2.25), 594);
  // 300% on 4K leaves a 672 DIP tall work area; windowFit's fitted UI zoom
  // (height / 720) keeps the page 720 CSS px tall, so devicePixelRatio is
  // 3 * 672 / 720 = 2.8, not 3. Either way it is a 470 px flow and the cap does not bind.
  assert.equal(flowCardHeight(470, 1, 2.8), 402);
  assert.equal(flowCardHeight(470, 1, 3), 402);
  for (const [height, dpr] of [[662, 2.25], [470, 2.8], [470, 3]]) assert.ok(flowCardHeight(height, 1, dpr) >= FLOW_COMPACT_CARD_HEIGHT);
  assert.equal(flowCardHeight(1400, 1, 2.25), 825);
  // Never past a 4K panel's 2160 device px where the cap grew, never below today's 660.
  for (let dpr = 2; dpr <= 4.001; dpr += .05) {
    const card = flowCardHeight(5000, 1, dpr);
    assert.ok(card >= 660, `${dpr}x`);
    assert.ok(card === 660 || card <= Math.round(2160 / dpr), `${dpr}x: ${card} px`);
  }
  for (let dpr = 2; dpr <= 3.001; dpr += .05) assert.ok(flowCardHeight(5000, 1, dpr) <= Math.round(2160 / dpr), `${dpr}x`);
});

test("cards never overflow the stage or the navigation, and zoom still scales them", () => {
  for (let dpr = 1; dpr <= 4.001; dpr += .25)
    for (let height = 248; height <= 2400; height += 13) {
      const base = flowCardHeight(height, 1, dpr);
      assert.ok(base <= height - 68, `${height} px at ${dpr}x`);
      // Zoom scales the unrounded size, so allow the rounding step.
      assert.ok(Math.abs(flowCardHeight(height, .5, dpr) - Math.max(150, Math.round(base * .5))) <= 1, `zoom at ${height} px, ${dpr}x`);
    }
});

test("the card cap is continuous where its rule changes", () => {
  for (const dpr of [2, 2160 / 660]) {
    const below = flowCardHeight(5000, 1, dpr - 1e-6), above = flowCardHeight(5000, 1, dpr + 1e-6);
    assert.ok(Math.abs(below - above) <= 1, `${dpr}x: ${below} vs ${above}`);
  }
});

test("MediaFlow sizes cards through flowCardHeight and follows display scale changes", () => {
  assert.match(flowSource, /const cardHeight = flowCardHeight\(element\.clientHeight, zoom, devicePixelRatio, fill, artAspect\);/);
  assert.match(flowSource, /const compact = cardHeight < FLOW_COMPACT_CARD_HEIGHT;/);
  assert.match(flowSource, /matchMedia\(`\(resolution: \$\{devicePixelRatio\}dppx\)`\)/);
  assert.match(flowSource, /scale\?\.removeEventListener\("change", rescale\)/);
  assert.match(flowSource, /\}, \[navigationKey, zoom, artAspect, fill\]\);/);
});

test("MediaFlow keeps 2:3 posters by default; other hosts may ask for another artwork shape", () => {
  assert.match(flowSource, /export const FLOW_POSTER_ASPECT = 2 \/ 3;/);
  assert.match(flowSource, /aspect = FLOW_POSTER_ASPECT/);
  assert.match(flowSource, /const cardWidth = \(cardHeight - \(compact \? 88 : 126\)\) \* artAspect \+ 18;/);
  // The media centre passes no aspect, so its posters are unchanged.
  assert.doesNotMatch(read("src/components/MusicLibrary.tsx"), /<MediaFlow[^>]*\baspect=/);
});

const flowCss = stripComments(read("src/components/MediaFlow.css"));
const modulesCss = stripComments(read("src/styles/workspace-modules.css"));
const popoverGate = "@media(max-height:949px),(max-width:1180px)";

test("both copies of the filter popover gate fold at 949 px tall", () => {
  for (const [name, css] of [["MediaFlow.css", flowCss], ["workspace-modules.css", modulesCss]]) {
    assert.ok(mediaBlocks(css).some(block => normalise(block.prelude) === popoverGate), name);
    assert.doesNotMatch(css, /max-height:\s*850px/, name);
  }
  const popover = mediaBlocks(flowCss).find(block => normalise(block.prelude) === popoverGate);
  assert.match(popover.body, /\.library-flow-layout > \.library-tools-toggle \{ display:flex;/);
});

test("the title row gate in MusicLibrary matches the CSS height bound", () => {
  const library = read("src/components/MusicLibrary.tsx");
  const query = /export const FLOW_TITLE_ROW_QUERY = "\(max-height: (\d+)px\)";/.exec(library);
  assert.ok(query, "FLOW_TITLE_ROW_QUERY");
  assert.equal(Number(query[1]), Number(/max-height:(\d+)px/.exec(popoverGate)[1]));
  assert.match(library, /matchMedia\(FLOW_TITLE_ROW_QUERY\)/);
  assert.match(library, /const flowTitleRow = shortWindow && libraryView === "flow" && totalListItems > 0 && !previewFullscreen && Boolean\(statsSlot\);/);
  // Ordinary windows render the toggle and breadcrumbs where they always were.
  assert.match(library, /\{protection\.error && [^\n]*\n\s*\{!flowTitleRow && toolsToggle\}\n\s*<div className="library-header library-header-simple panel">/);
  assert.match(library, /<\/section>\n\s*<\/div>\n\s*\{!flowTitleRow && breadcrumbs\}\n\s*\{!favoritesInTitleRow && favoritesBreadcrumb\}\n/);
  // One portal: toggle, breadcrumbs, the favorites bar where it fits, then the stats.
  assert.match(library, /createPortal\(<>\{flowTitleRow && toolsToggle\}\{flowTitleRow && breadcrumbs\}\{favoritesInTitleRow && favoritesBreadcrumb\}\{stats\}<\/>, statsSlot\)/);
  // The favorites bar (bulk actions) needs a wide header; narrower short windows keep it in the body.
  assert.match(library, /export const FLOW_TITLE_ROW_FAVORITES_QUERY = "\(min-width: 1680px\)";/);
  assert.match(library, /matchMedia\(FLOW_TITLE_ROW_FAVORITES_QUERY\)/);
  assert.match(library, /const favoritesInTitleRow = flowTitleRow && wideWindow;/);
  assert.match(library, /const favoritesBreadcrumb = facet === "收藏" && <div className="folder-breadcrumb favorites-breadcrumb">/);
  assert.doesNotMatch(library.slice(library.indexOf("const breadcrumbs = <>"), library.indexOf("const favoritesBreadcrumb")), /favorites-breadcrumb/);
  assert.match(library, /\$\{flowTitleRow \? "library-flow-title-row" : ""\}/);
  assert.equal((library.match(/className="folder-breadcrumb[" ]/g) || []).length, 3, "each breadcrumb is defined once");
  assert.equal(library.split('className="library-tools-toggle"').length - 1, 1, "the toggle is defined once");
});

test("every title-row rule is scoped to the short-window class", () => {
  const rules = [...flowCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const titleRow = rules.filter(rule => /page-header-aside|\.eyebrow|\.page-icon/.test(rule.selector)
    || (/\.workspace-page/.test(rule.selector) && /padding|grid-template-rows:\s*40px/.test(rule.body)));
  assert.ok(titleRow.length >= 6, "title row rules found");
  for (const rule of titleRow) assert.match(rule.selector, /library-flow-title-row/, rule.selector);
  // The merged toggle shows only where the filters are folded into the popover.
  const toggle = mediaBlocks(flowCss).find(block => normalise(block.prelude) === "@media(max-height:949px)");
  assert.ok(toggle, "title-row toggle gate");
  assert.match(toggle.body, /> \.page-header-aside > \.library-tools-toggle \{ display:flex;/);
  assert.match(toggle.body, /\.app-shell \.library-flow-layout\.library-flow-title-row > \.library-header \{ top:0;/);
  // In the title row the favorites bar keeps its size so "add selected" is never clipped.
  assert.match(flowCss, /> \.page-header-aside > \.favorites-breadcrumb \{ flex:0 0 auto;/);
  // No backdrop blur sneaks in with the new rules.
  for (const rule of titleRow) assert.doesNotMatch(rule.body, /backdrop-filter/);
});

test("the compact transport applies below 950 px tall only", () => {
  const css = stripComments(readGlobalStyles());
  assert.match(css, /\.app-shell \{\n  --meter-peak: #ff6478;[\s\S]*?  grid-template-rows: 72px minmax\(0, 1fr\) clamp\(126px, 13vh, 142px\);\n\}/);
  assert.match(css, /\n\.transport-console \{ grid-template-rows: 64px 42px; \}\n/);
  const blocks = mediaBlocks(css);
  const short = blocks.find(block => normalise(block.prelude) === "@media(max-height:949px)");
  assert.ok(short, "949 px transport block");
  assert.match(short.body, /\.app-shell:not\(\.compact-mode\):not\(\.immersive-mode\) \{ grid-template-rows: 72px minmax\(0, 1fr\) 110px; \}/);
  assert.match(short.body, /\.app-shell:not\(\.compact-mode\):not\(\.immersive-mode\) \.transport-console \{ grid-template-rows: 56px 38px; \}/);
  // The queue drawer follows the 110 px transport with the same 2 px gap as 128 over 126.
  assert.match(css, /\n\.queue-drawer \{ bottom: 128px; \}\n/);
  assert.match(short.body, /\.app-shell:not\(\.compact-mode\):not\(\.immersive-mode\):not\(\.video-layout\) \.queue-drawer \{ bottom: 112px; \}/);
  // The video layout's drawers (queue and volume) keep the same gap.
  const video = read("src/components/VideoView.css");
  assert.match(video, /\.app-shell\.video-layout \.queue-drawer\{top:68px;bottom:128px;/);
  assert.match(video, /@media \(max-height:949px\)\{\.app-shell\.video-layout \.queue-drawer\{bottom:112px\}\}/);
  const tiny = blocks.find(block => normalise(block.prelude) === "@media(max-height:700px)" && block.body.includes("68px minmax(0, 1fr)"));
  assert.match(tiny.body, /\.app-shell:not\(\.compact-mode\):not\(\.immersive-mode\) \{ grid-template-rows: 68px minmax\(0, 1fr\) 110px; \}/);
  assert.ok(short.start < tiny.start, "the 700 px block still overrides the titlebar row");
  for (const pattern of [/minmax\(0, 1fr\) 110px/g, /grid-template-rows: 56px 38px/g])
    for (const match of css.matchAll(pattern)) {
      const block = blocks.find(item => item.start <= match.index && match.index < item.end);
      assert.ok(block === short || block === tiny, `${match[0]} at ${match.index} is outside the short-window blocks`);
    }
});

test("fullscreen cards grow until the tilted neighbours reach the margin, centred (2.18.58-59)", () => {
  // The user: the 660 px cap and the old +48px offset left a wide empty band under the toolbar
  // (2.18.58); then the neighbours' near edges, enlarged by the perspective, were cut off at
  // the top, and the card should be moderate with some air above (2.18.59).
  const { FLOW_FILL_REFLECTION, FLOW_FILL_MARGIN, FLOW_PERSPECTIVE, FLOW_TILT_DEG, FLOW_DEPTH_STEP } = flowModule.exports;
  assert.equal(FLOW_FILL_REFLECTION, .12);
  assert.equal(FLOW_FILL_MARGIN, 36);
  assert.match(flowCss, /\.music-library\.library-mosaic-fullscreen:fullscreen \.media-flow-item \{ top:max\(8px, min\(calc\(\(100% - var\(--flow-card-height, 316px\) \* 1\.12\) \/ 2\), calc\(100% - var\(--flow-card-height, 316px\) - 18px\)\)\); \}/);
  // The geometry the formula assumes is the one drawn.
  assert.match(flowCss, new RegExp(String.raw`\.media-flow-stage \{[^}]*perspective: ${FLOW_PERSPECTIVE}px;`));
  assert.ok(!/perspective-origin/.test(flowCss), "the perspective is about the stage's centre");
  assert.match(flowSource, /translateZ\(\$\{-Math\.abs\(distance\) \* FLOW_DEPTH_STEP\}px\) rotateY\(\$\{distance === 0 \? 0 : distance > 0 \? -FLOW_TILT_DEG : FLOW_TILT_DEG\}deg\)/);
  assert.match(flowSource, /flowCardHeight\(element\.clientHeight, zoom, devicePixelRatio, fill, artAspect\)/);
  assert.match(read("src/components/MusicLibrary.tsx"), /zoom=\{previewFullscreen \? previewZoom : 1\} fill=\{previewFullscreen\}/);
  // Where the nearest neighbour's top edge lands, as the browser projects it (stage = flow - 42).
  const nearTop = (height, card, aspect) => {
    const stage = height - 42, top = Math.max(8, Math.min((stage - card * 1.12) / 2, stage - card - 18));
    const width = (card - 126) * aspect + 18;
    const z = width / 2 * Math.sin(FLOW_TILT_DEG * Math.PI / 180) - FLOW_DEPTH_STEP;
    return stage / 2 - (stage / 2 - top) * FLOW_PERSPECTIVE / (FLOW_PERSPECTIVE - z);
  };
  // A 1080p screen (a 998 px flow), also at 150% and 200%, and 1440p: bigger than the old 660, the edge on the margin.
  for (const [height, dpr] of [[998, 1], [998, 1.5], [998, 2], [1358, 1]]) {
    const card = flowCardHeight(height, 1, dpr, true);
    assert.ok(card > 660, `${height} px at ${dpr}x: ${card}`);
    assert.ok(Math.abs(nearTop(height, card, 2 / 3) - FLOW_FILL_MARGIN) <= 1, `${height} px at ${dpr}x: ${nearTop(height, card, 2 / 3)}`);
  }
  for (const aspect of [2 / 3, 1, 2])
    for (let dpr = 1; dpr <= 4.001; dpr += .25)
      for (let height = 400; height <= 2400; height += 13) {
        const card = flowCardHeight(height, 1, dpr, true, aspect);
        if (card > 340) assert.ok(nearTop(height, card, aspect) >= FLOW_FILL_MARGIN - 1, `${height} px at ${dpr}x, aspect ${aspect}: ${nearTop(height, card, aspect)}`);
      }
  for (let dpr = 1; dpr <= 4.001; dpr += .25)
    for (let height = 248; height <= 2400; height += 13) {
      const card = flowCardHeight(height, 1, dpr, true);
      assert.ok(card <= Math.max(180, height - 68), `${height} px at ${dpr}x fits above the slider`);
      assert.ok(card <= Math.max(660, Math.round(2160 / dpr)), `${height} px at ${dpr}x: ${card} px`);
      assert.ok(Math.abs(flowCardHeight(height, .5, dpr, true) - Math.max(150, Math.round(card * .5))) <= 1, `zoom at ${height} px, ${dpr}x`);
    }
});

// The bars that share the stuck-bar glass (see "a stuck bar is frosted glass ...").
const stuckBars = String.raw`:is\(\.music-library > \.folder-breadcrumb\.is-stuck, \.netease-results\[data-scrolled\] > \.netease-playlist-toolbar\)`;

// 2.18.43: scrolled down a folder, the back button and the path went off the top (user).
// They stick to the top of .page-content (the page scrolls, not .music-library).
test("the folder breadcrumb stays at the top while the library scrolls", () => {
  const css = stripComments(read("src/styles/workspace-modules.css"));
  assert.match(css, /\.music-library > \.folder-breadcrumb \{ position: sticky; top: 0; z-index: 7;/);
  // 2.18.47: not stuck it stays transparent; a filled bar under the toolbar read as a seam (user).
  assert.doesNotMatch(css, /\.music-library > \.folder-breadcrumb \{ position: sticky;[^}]*background:/);
  // Stuck, the glass reaches 20px up over the page's 18px top padding (2.18.45); 2.18.48: that made the
  // band taller than the bar, so its content sat low (user): the padding moves 4px from top to bottom, same height.
  assert.match(css, /\.music-library > \.folder-breadcrumb\.is-stuck \{ --crumb-glass-above: 20px; overflow: visible; padding-top: 0; padding-bottom: 8px; \}/);
  assert.match(css, /transition: background-color \.18s ease, box-shadow \.18s ease, padding \.18s ease;/);
  // The glass itself is shared with the online playlist's bar (2.18.50): see the next test.
  assert.match(css, new RegExp(`${stuckBars}::before \\{`));
  const library = read("src/components/MusicLibrary.tsx");
  assert.match(library, /bar\.classList\.toggle\("is-stuck", scroller\.scrollTop > 0 && bar\.getBoundingClientRect\(\)\.top <= stickAt \+ \.5\)/);
  assert.match(library, /scroller\.addEventListener\("scroll", update, \{ passive: true \}\);/);
  // Nothing between it and the scroller may clip or scroll on its own, or sticky stops working.
  assert.doesNotMatch(stripComments(readGlobalStyles()), /\.music-library \{[^}]*overflow(-y)?: (hidden|auto|scroll)/);
});

// The stuck-bar glass (2.18.49, user: "why is it black once scrolled?"), shared since 2.18.50 by the media
// centre's path bar and an open online playlist's bar (user: carry the media centre's design over).
test("a stuck bar is frosted glass that follows the window opacity, in the media centre and online", () => {
  const css = stripComments(read("src/styles/workspace-modules.css"));
  assert.doesNotMatch(css, /rgb\(7,14,17\)/);
  assert.match(css, new RegExp(`${stuckBars} \\{ --crumb-glass: color-mix\\(in srgb, #0a1114 calc\\(var\\(--window-opacity\\) \\* 58%\\), transparent\\); background: transparent; border-left-color: transparent; \\}`));
  assert.match(css, new RegExp(`\\.theme-light ${stuckBars} \\{ --crumb-glass: color-mix\\(in srgb, var\\(--light-surface, #eef6f7\\) calc\\(20% \\+ var\\(--window-opacity\\) \\* 50%\\), transparent\\); \\}`));
  // ::before is the glass, reaching up by --crumb-glass-above (0 online) and 32px below the bar, where a mask
  // fades the whole layer (blur and tint together) so it ends without a line (2.18.50, user; before: 2.18.47's
  // separate 6px-blur fade under an 18px glass met in a visible line).
  const fade = String.raw`linear-gradient\(#000 calc\(100% - 32px\), rgba\(0,0,0,\.82\) calc\(100% - 26px\), rgba\(0,0,0,\.5\) calc\(100% - 17px\), rgba\(0,0,0,\.2\) calc\(100% - 8px\), transparent\)`;
  assert.match(css, new RegExp(`${stuckBars}::before \\{ content: ""; position: absolute; z-index: -1; left: -2px; right: 0; top: calc\\(-1 \\* var\\(--crumb-glass-above, 0px\\)\\); bottom: -32px; pointer-events: none; background: var\\(--crumb-glass\\); backdrop-filter: blur\\(18px\\) saturate\\(1\\.15\\); -webkit-mask-image: ${fade}; mask-image: ${fade}; \\}`));
  // ::after redraws the accent line the glass covers, for the bar's height only; no second blurred layer
  // (with its own blur it would meet the glass in a line again).
  assert.match(css, new RegExp(`${stuckBars}::after \\{ content: ""; position: absolute; left: -2px; top: 0; bottom: 0; width: 2px; pointer-events: none; background: color-mix\\(in srgb, var\\(--accent\\) 45%, transparent\\); \\}`));
  // A bar's own backdrop-filter would make it a backdrop root and blind both blurs.
  const global = stripComments(readGlobalStyles());
  assert.doesNotMatch(css, /\.music-library > \.folder-breadcrumb(\.is-stuck)? \{[^}]*backdrop-filter/);
  assert.doesNotMatch(css, new RegExp(`${stuckBars} \\{[^}]*backdrop-filter`));
  assert.doesNotMatch(global, /\.netease-playlist-toolbar \{[^}]*backdrop-filter/);

  // Online, the playlist's bar is drawn like the path bar: transparent with the accent line, no near-black box.
  assert.match(global, /\.netease-playlist-toolbar \{ position: sticky; z-index: 8; top: 0;[^}]*border: 0; border-left: 2px solid color-mix\(in srgb, var\(--accent\) 45%, transparent\); background: transparent; \}/);
  assert.doesNotMatch(global, /rgba\(7,14,17,\.96\)/);
  // No light-theme fill or full outline paints over it again.
  assert.doesNotMatch(global, /\.theme-light \.netease-playlist-toolbar\s*[,{]/);
  assert.doesNotMatch(global, /\.netease-user-toolbar, \.netease-playlist-toolbar/);
  assert.doesNotMatch(css, /\.netease-user-toolbar, \.netease-playlist-toolbar/);
  // The list says when it is scrolled: on every scroll and when a position is restored (an attribute React does not own).
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /const markScrolled = \(list: HTMLElement\) => list\.toggleAttribute\("data-scrolled", list\.scrollTop > 0\);/);
  assert.match(surface, /onScroll=\{event => \{ memory\.scrollTop = event\.currentTarget\.scrollTop; markScrolled\(event\.currentTarget\); \}\}/);
  assert.match(surface, /element\.scrollTop = memory\.scrollTop;\s*markScrolled\(element\);/);
  // Low-performance mode drops every backdrop-filter: the tint goes almost opaque there instead.
  assert.match(css, new RegExp(`\\.app-shell\\.low-performance-mode ${stuckBars} \\{ --crumb-glass: color-mix\\(in srgb, #0a1114 95%, transparent\\); \\}`));
  assert.match(css, new RegExp(`\\.app-shell\\.theme-light\\.low-performance-mode ${stuckBars} \\{ --crumb-glass: color-mix\\(in srgb, var\\(--light-surface, #eef6f7\\) 95%, transparent\\); \\}`));
  // The bar is the list's first child, so it is stuck exactly when the list is scrolled.
  assert.match(surface, /<div className="netease-results" ref=\{resultsRef\} onScroll=\{[^\n]*?\}\}>\s*\{!skeleton && view === "playlists"[\s\S]*?\}\)\(\)\}\s*\{view === "playlist" && selectedPlaylist && <div className=\{`netease-playlist-toolbar/);
});

// 2.18.50: the media centre's bottom showed two edges, the end of its 22px fade and, 24px lower, the
// transport (user: "widen it"). The page now reaches the transport and fades out over 72px; the online
// list does the same over 56px. The scrollbar keeps out of the mask.
test("scrolling lists fade out at the bottom without a second edge, the scrollbar left whole", () => {
  const css = stripComments(read("src/styles/workspace-modules.css"));
  const onlineFrame = String.raw`\.netease-provider:not\(\.netease-login-gate\) \.netease-results-frame:not\(:has\(> \.netease-results > \.online-flow\)\)`;
  const lists = String.raw`:is\(\.page-content:has\(> \.music-library:not\(\.library-flow-layout\)\), ${onlineFrame}\)`;
  // The media centre's page loses the workspace's bottom padding, so it ends at the transport.
  assert.match(css, /\.app-shell \.workspace-page:has\(> \.page-content > \.music-library:not\(\.library-flow-layout\)\) \{ padding-bottom: 0; \}/);
  const rule = css.match(new RegExp(`${lists} \\{([^}]*)\\}`));
  assert.ok(rule, "the shared bottom-fade rule");
  const body = rule[1];
  assert.match(body, /--fade-bottom: 56px;/);
  // The list's end clears the fade.
  assert.match(body, /padding-bottom: var\(--fade-bottom\);/);
  // An eased fade over --fade-bottom (the top fade only where --fade-top is set) ...
  const fade = String.raw`linear-gradient\(transparent 0, #000 var\(--fade-top, 0px\), #000 calc\(100% - var\(--fade-bottom\)\), rgba\(0,0,0,\.86\) calc\(100% - var\(--fade-bottom\) \* \.83\), rgba\(0,0,0,\.6\) calc\(100% - var\(--fade-bottom\) \* \.61\), rgba\(0,0,0,\.3\) calc\(100% - var\(--fade-bottom\) \* \.36\), rgba\(0,0,0,\.1\) calc\(100% - var\(--fade-bottom\) \* \.14\), transparent\), linear-gradient\(#000, #000\), linear-gradient\(#000, #000\)`;
  assert.match(body, new RegExp(`-webkit-mask-image: ${fade};`));
  assert.match(body, new RegExp(`(^|[^-])mask-image: ${fade};`));
  // ... with the vertical scrollbar's column and the horizontal one's row (the details view scrolls
  // sideways on a narrow page) left solid, and the fade ending above that row (review).
  const size = String.raw`calc\(100% - var\(--scrollbar-width, 0px\)\) calc\(100% - var\(--scrollbar-height, 0px\)\), var\(--scrollbar-width, 0px\) 100%, 100% var\(--scrollbar-height, 0px\);`;
  assert.match(body, new RegExp(`-webkit-mask-size: ${size}`));
  assert.match(body, new RegExp(`(^|[^-])mask-size: ${size}`));
  assert.match(body, /(^|[^-])mask-position: left top, right top, left bottom;/);
  assert.match(body, /(^|[^-])mask-repeat: no-repeat;/);
  // 2.20.35: the online list's mask is on a frame around it, never on the list that scrolls (Electron 33
  // drew a long masked playlist as a black block with only the fade showing). The frame takes no padding;
  // the list inside it clears the fade.
  assert.match(css, new RegExp(`${onlineFrame} \\{ padding-bottom: 0; \\}`));
  assert.match(css, new RegExp(`${onlineFrame} > \\.netease-results \\{ padding-bottom: var\\(--fade-bottom\\); \\}`));
  assert.doesNotMatch(css, /\.netease-results:not\(:has\(> \.online-flow\)\)/, "the old rule masked the scrolling list itself");
  assert.match(readGlobalStyles(), /\.netease-results-frame \{ flex: 1; min-height: 0; display: flex; flex-direction: column; \}/);
  // The media centre keeps its 22px top fade under the heading (the stuck bar's glass relies on it) and fades over 72px.
  assert.match(css, /\.app-shell \.page-content:has\(> \.music-library:not\(\.library-flow-layout\)\) \{ --fade-top: 22px; --fade-bottom: 72px; \}/);
  // The cover flows fill the page and keep no fade.
  assert.match(read("src/components/MediaFlow.css"), /\.page-content:has\(\.library-flow-layout\) \{ overflow:hidden; padding-top:0; mask-image:none; -webkit-mask-image:none; \}/);

  // --scrollbar-width follows the scrollbar: set at once and whenever the content box changes.
  const util = read("src/utils/scrollbarWidth.ts");
  assert.match(util, /scroller\.offsetWidth - scroller\.clientWidth - across/);
  assert.match(util, /scroller\.offsetHeight - scroller\.clientHeight - down/);
  // On the scroller, or on the frame that holds the mask (the online list).
  assert.match(util, /export function trackScrollbarWidth\(scroller: HTMLElement, holder: HTMLElement = scroller\)/);
  assert.match(util, /holder\.style\.setProperty\("--scrollbar-width", `\$\{width\}px`\)/);
  assert.match(util, /holder\.style\.setProperty\("--scrollbar-height", `\$\{height\}px`\)/);
  // The masked lists have no fill or outline of their own for the fade to dissolve: in the light theme the
  // online list is rows on the online panel's glass, as in the dark theme (review).
  const global = stripComments(readGlobalStyles());
  assert.doesNotMatch(global, /\.theme-light \.netease-results\s*[,{]/);
  assert.doesNotMatch(global, /\.netease-results, \.netease-user-toolbar/);
  assert.doesNotMatch(css, /\.netease-results, \.netease-user-toolbar/);
  assert.doesNotMatch(global, /\.netease-results \{[^}]*(border|background)/);
  assert.match(util, /new ResizeObserver\(update\)/);
  assert.match(util, /return \(\) => observer\.disconnect\(\);/);
  const library = read("src/components/MusicLibrary.tsx");
  assert.match(library, /const scroller = libraryRootRef\.current\?\.closest<HTMLElement>\("\.page-content"\);\s*return scroller \? trackScrollbarWidth\(scroller\) : undefined;\s*\}, \[protection\.state\.ready\]\);/);
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /const list = resultsRef\.current;\s*const frame = list\?\.parentElement;\s*return list && frame \? trackScrollbarWidth\(list, frame\) : undefined;\s*\}, \[accountLoading, account\.loggedIn, ownLogin\]\);/);
  // The frame is the list's parent (the mask's scrollbar strips sit at its right and bottom edges).
  assert.match(surface, /<div className="netease-results-frame">\s*<div className="netease-results" ref=\{resultsRef\}/);
});