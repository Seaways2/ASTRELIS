// 2.18.40: the compact floating window shows a small cover, a faint cover-colour
// wash and a title that glides when it is too long (replaces the 2.1.7 title-only design).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("App renders the scrolling title and the cover wash only in the compact window", () => {
  const app = readAppSource();
  assert.match(app, /\{compactMode \? <ScrollingTitle text=\{displayName \|\| t\("common\.waitingAudio"\)\} \/> : <b>\{displayName \|\| t\("common\.waitingAudio"\)\}<\/b>\}/);
  assert.match(app, /<footer className="transport">\n\s*\{compactMode && !shell && <CompactCoverTint cover=\{displayCover\} accent=\{interfaceAccent\} \/>\}/);
});

test("the wash is computed once per cover, never per frame, and falls back to the accent", () => {
  const tint = read("src/components/CompactCoverTint.tsx");
  assert.match(tint, /coverPalette\(context\.getImageData\(0, 0, 32, 32\)\.data, accent\)/);
  assert.match(tint, /\}, \[accent, cover, coverColors\]\);/);
  // It follows the 封面氛围色 setting like AtmosphereLayer: off means the accent and no image load.
  assert.match(tint, /const coverColors = useAtmosphereStore\(state => state\.settings\.coverColors\);/);
  assert.match(tint, /if \(!coverColors \|\| !cover\) return \(\) => \{ cancelled = true; \};/);
  assert.doesNotMatch(tint, /requestAnimationFrame|setInterval/);
  assert.match(tint, /image\.onerror = \(\) => commit\(\[accent, accent\]\);/);
  const title = read("src/components/ScrollingTitle.tsx");
  assert.match(title, /className=\{`queue-scrolling-title \$\{className\}`\.trim\(\)\} data-overflow=\{overflow > 0\}/);
  assert.match(title, /title=\{text\}/);
});

test("compact CSS shows the cover beside the controls and respects motion settings", () => {
  const css = read("src/styles/appearance/chrome.css");
  assert.match(css, /\.app-shell\.compact-mode > \.transport \{[^}]*grid-template-columns: 58px minmax\(0, 1fr\);/);
  assert.match(css, /\.app-shell\.compact-mode \.transport-art \{ display: grid; width: 58px; height: 58px;/);
  assert.match(css, /\.compact-cover-tint \{[^}]*pointer-events: none;[^}]*color-mix\(in srgb, var\(--compact-tint-a, var\(--accent\)\) 20%, transparent\)/);
  assert.match(css, /\.app-shell:is\(\.animations-off, \.low-performance-mode\) \.now-status \.queue-scrolling-title > span \{ display: inline; animation: none; \}/);
  // The title's span is not the NOW PLAYING eyebrow: global.css hides `.compact-mode .now-status span`
  // and styles `.now-status span` as a 9px grey caption, so the title span undoes both.
  assert.match(readGlobalStyles(), /\.compact-mode \.now-status span \{ display: none; \}/);
  assert.match(css, /\.app-shell\.compact-mode \.now-status \.now-status-copy > \.queue-scrolling-title > span \{\n  display: inline-block;\n  font: inherit;\n  letter-spacing: inherit;\n  color: inherit;\n\}/);
  assert.match(css, /\.app-shell\.compact-mode:is\(\.animations-off, \.low-performance-mode\) \.now-status \.now-status-copy > \.queue-scrolling-title > span \{ display: inline; animation: none; \}/);
  // The queue's scrolling title keeps honouring reduced motion for both.
  assert.match(readGlobalStyles(), /@media \(prefers-reduced-motion: reduce\) \{ \.queue-scrolling-title > span \{ animation: none !important; \} \}/);
});
