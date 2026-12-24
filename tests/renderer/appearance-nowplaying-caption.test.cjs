// 2.18.40: immersive mode and fullscreen hide the player bar, so a small card
// names the track after each change (bottom left, about five seconds).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const caption = read("src/components/NowPlayingCaption.tsx");
const css = read("src/styles/appearance/nowplaying.css");
const section = css.match(/\/\* ---- Immersive "now playing" card[\s\S]*?(?=\/\* ----|$)/)[0];

test("the card shows only in immersive mode, never in OBS output or over a video", () => {
  const app = readAppSource();
  assert.match(app, /\{immersiveMode && !state\.obsMode && !videoActive && <NowPlayingCaption trackKey=\{onlineSession \? `online\|\$\{displayName\}` : current\?\.id \|\| ""\}\n\s*title=\{displayName\} artist=\{displayArtist\} cover=\{displayCover\} wake=\{immersiveControlsVisible\} \/>\}/);
});

test("it appears on a track change, holds about five seconds and also wakes with the controls", () => {
  assert.match(caption, /export const CAPTION_HOLD_MS = 5000;/);
  assert.match(caption, /setRecent\(trackKey\);\n\s*const timer = window\.setTimeout\(\(\) => setRecent\(""\), CAPTION_HOLD_MS\);/);
  assert.match(caption, /const shown = wake \|\| recent === trackKey;/);
  assert.match(caption, /export const NowPlayingCaption = memo\(/);
});

test("it fades with opacity and transform only, takes no clicks and uses no blur", () => {
  assert.match(section, /pointer-events: none;/);
  assert.match(section, /transition: opacity 1\.2s ease, transform 1\.2s ease;/);
  assert.match(section, /\.np-caption\.shown \{ opacity: 1; transform: none; transition-duration: \.5s; \}/);
  assert.doesNotMatch(section, /backdrop-filter|filter:/);
  assert.match(section, /\.app-shell\.theme-light \.np-caption \{/);
  assert.match(section, /@media \(prefers-reduced-motion: reduce\)/);
});
