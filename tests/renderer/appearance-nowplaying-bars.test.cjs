// 2.18.40: one shared "now playing" mark (three soft bars) on the current entry
// in the playlist, the queue, the media centre and the online lists and tiles.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const css = read("src/styles/appearance/nowplaying.css");

test("the playlist, queue, media centre and online lists all show the shared mark", () => {
  assert.match(read("src/components/PlaylistTable.tsx"), /index === state\.currentIndex \? <NowPlayingBars state=\{state\.playing \? "playing" : "paused"\} \/> : String\(index \+ 1\)/);
  assert.match(read("src/components/QueuePanel.tsx"), /<span className="track-number">\{index === currentIndex \? <NowPlayingBars/);
  assert.match(read("src/components/MusicLibrary.tsx"), /<NowPlayingMark trackId=\{track\.id\} className="now-playing-mark" \/>/);
  assert.match(read("src/components/OnlineCoverCard.tsx"), /\{active && <NowPlayingBars state=\{playing \? "playing" : "paused"\} className="now-playing-mark" \/>\}/);
  assert.match(read("src/components/StreamSourceSurface.tsx"), /<span className="netease-index">\{active \? <NowPlayingBars/);
});

test("a media-centre card watches only its own track, so the grid does not re-render on a track change", () => {
  const source = read("src/components/NowPlayingBars.tsx");
  assert.match(source, /export const NowPlayingMark = memo\(/);
  assert.match(source, /current && current\.id === trackId \? \(store\.playing \? "playing" : "paused"\) : null/);
  // The cards' outline comes from CSS (:has), not from a class the grid would have to re-render for.
  assert.match(css, /\.library-track-entry:not\(\.online-song-tile\):has\(> \.library-entry-media \.now-playing-mark\)/);
});

test("the bars move by transform only, in whole device pixels, and stand still without motion", () => {
  assert.match(css, /--np-bar: round\(2px, var\(--device-px, 1px\)\);/);
  assert.match(css, /@keyframes now-playing-bar \{ from \{ transform: scaleY\(\.28\); \} to \{ transform: scaleY\(1\); \} \}/);
  assert.match(css, /scale: 1 calc\(\.55 \+ \.45 \* var\(--fx-reflection-gain, 1\)\);/);
  assert.match(css, /\.now-playing-bars\.paused \{ opacity: \.5; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n\s*\.now-playing-bars\.playing > i \{ animation: none;/);
  assert.doesNotMatch(css.match(/\/\* ---- Now-playing bars[\s\S]*?(?=\/\* ----|$)/)[0], /backdrop-filter|filter:/);
  // The cover pill must not be a <span>: `.library-art span` positions every span inside a card.
  assert.match(read("src/components/NowPlayingBars.tsx"), /<i className=\{`now-playing-bars \$\{state\} \$\{className\}`\}[^>]*><i \/><i \/><i \/><\/i>/);
});

test("the mark's labels exist in all three languages", () => {
  const messages = read("src/i18n/appearance/nowplaying.ts");
  for (const key of ["nowplaying.bars.playing", "nowplaying.bars.paused"])
    assert.equal((messages.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, key);
});
