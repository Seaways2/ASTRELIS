// 2.18.40 appearance: media-centre covers fade in when they arrive; online
// list rows ask for thumbnail-sized, lazy covers like the mosaic tiles do.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const css = read("src/styles/appearance/library.css").replace(/\/\*[\s\S]*?\*\//g, "");

test("only covers missing at mount fade in, flagged on the element without a re-render", () => {
  const thumbnail = read("src/components/LibraryThumbnail.tsx");
  assert.match(thumbnail, /const \[fadeIn\] = useState\(\(\) => !readyThumbnailFor\(source, lastTierBySource\.get\(source\) \?\? \(highResolution \? 512 : 256\)\)\);/);
  assert.match(thumbnail, /library-thumbnail-fade/);
  assert.match(thumbnail, /if \(fadeIn\) event\.currentTarget\.dataset\.ready = "";/);
  // The cover-flow classes are kept for the flow's object-fit rules.
  assert.match(thumbnail, /library-thumbnail-flow\$\{currentFraming\.crop \? " library-thumbnail-flow-cropped" : ""\}/);
});

test("the fade is a short opacity transition, off with reduced motion, animations off and low performance", () => {
  assert.match(css, /\.library-thumbnail-fade \{ opacity: 0; transition: opacity \.2s ease-out; \}/);
  assert.match(css, /\.library-thumbnail-fade\[data-ready\] \{ opacity: 1; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.library-thumbnail-fade \{ opacity: 1; transition: none; \} \}/);
  assert.match(css, /\.animations-off \.library-thumbnail-fade,\s*\.low-performance-mode \.library-thumbnail-fade \{ opacity: 1; transition: none; \}/);
  assert.doesNotMatch(css, /library-thumbnail-fade[^{]*\{[^}]*(filter|will-change)/, "no filter and no permanent layer per cover");
});

test("the mosaic view keeps the fade next to its own object-position transition", () => {
  const global = readGlobalStyles();
  // global.css gives mosaic covers a more specific transition that would replace the fade.
  assert.match(global, /\.library-view-mosaic \.library-entry-media img \{ transition: object-position \.35s ease; \}/);
  const mosaic = "\\.library-view-mosaic \\.library-entry-media img\\.library-thumbnail-fade";
  assert.match(css, new RegExp(`${mosaic} \\{ transition: object-position \\.35s ease, opacity \\.2s ease-out; \\}`));
  assert.match(css, new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{ ${mosaic} \\{ opacity: 1; transition: none; \\} \\}`));
  assert.match(css, new RegExp(`\\.animations-off ${mosaic},\\s*\\.low-performance-mode ${mosaic} \\{ opacity: 1; transition: none; \\}`));
});

test("online list rows use the lazy, resized, no-referrer cover instead of the original artwork", () => {
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.doesNotMatch(surface, /<img src=\{song\.coverUrl\}/, "no full-size cover per row");
  assert.match(surface, /<div className="netease-cover">\{song\.coverUrl \? <OnlineCover url=\{song\.coverUrl\} devicePixels=\{listArtPixels\}/);
  assert.match(surface, /const rowArtPixels = \(\) => Math\.round\(46 \* \(window\.devicePixelRatio \|\| 1\)\);/);
  assert.match(css, /\.netease-cover \{ position: relative; \}/, "the absolute cover image fills the row's box");
  const card = read("src/components/OnlineCoverCard.tsx");
  assert.match(card, /loading="lazy" decoding="async" referrerPolicy="no-referrer"/);
});
