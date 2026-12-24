// The online page's covers: the 3D cover flow for playlists and the mosaic
// for a playlist's songs, both built from the media centre's parts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const artwork = {};
Function("exports", ts.transpileModule(read("src/utils/onlineArtwork.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(artwork);

test("covers are asked for in a few fixed sizes near the shown size", () => {
  assert.equal(artwork.artworkStep(100), 120);
  assert.equal(artwork.artworkStep(241), 360);
  assert.equal(artwork.artworkStep(900), 1080);
  assert.equal(artwork.artworkStep(5000), 1080, "never past 1080");
  assert.equal(artwork.artworkStep(NaN), 360);
});

test("NetEase and Google covers name their size; other addresses are kept; only https shows", () => {
  assert.equal(artwork.sizedArtworkUrl("https://p1.music.126.net/abc/109951.jpg", 300), "https://p1.music.126.net/abc/109951.jpg?param=360y360");
  assert.equal(artwork.sizedArtworkUrl("https://p2.music.126.net/a.jpg?param=40y40", 700), "https://p2.music.126.net/a.jpg?param=720y720", "replaces a size already there");
  assert.equal(artwork.sizedArtworkUrl("https://lh3.googleusercontent.com/xyz=w544-h544-l90-rj", 200), "https://lh3.googleusercontent.com/xyz=w240-h240-l90-rj");
  assert.equal(artwork.sizedArtworkUrl("https://yt3.ggpht.com/xyz=w120-h120", 1000), "https://yt3.ggpht.com/xyz=w1080-h1080");
  assert.equal(artwork.sizedArtworkUrl("https://lh3.googleusercontent.com/xyz=w1280-h720-l90", 200), "https://lh3.googleusercontent.com/xyz=w1280-h720-l90", "a wide still keeps its shape");
  assert.equal(artwork.sizedArtworkUrl("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", 200), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(artwork.sizedArtworkUrl("https://c1.kgimg.com/stdmusic/480/20200101/x.jpg", 200), "https://c1.kgimg.com/stdmusic/480/20200101/x.jpg");
  assert.equal(artwork.sizedArtworkUrl("https://evil.music.126.net.example.com/a.jpg", 200), "https://evil.music.126.net.example.com/a.jpg", "a look-alike host is not resized");
  for (const bad of ["", undefined, "http://p1.music.126.net/a.jpg", "javascript:alert(1)", "data:image/png;base64,AA", "//p1.music.126.net/a.jpg"])
    assert.equal(artwork.sizedArtworkUrl(bad, 200), "", String(bad));
});

test("a cover without artwork keeps one colour per title", () => {
  assert.equal(artwork.placeholderHue("我喜欢的音乐"), artwork.placeholderHue("我喜欢的音乐"));
  for (const title of ["", "a", "Liked Music", "我喜欢的音乐"]) {
    const hue = artwork.placeholderHue(title);
    assert.ok(Number.isInteger(hue) && hue >= 0 && hue < 360, title);
  }
  // Titles that differ only at the end spread over the wheel instead of all landing on one colour.
  const hues = Array.from({ length: 8 }, (_, index) => artwork.placeholderHue(`歌曲 ${index + 1}`));
  assert.ok(Math.max(...hues) - Math.min(...hues) > 120, hues.join(","));
});

test("playlists are the media centre's 3D cover flow with square covers, not the old flat carousel", () => {
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /<div className="online-flow media-flow-host">\s*<MediaFlow navigationKey=\{`\$\{provider\}-playlists`\} count=\{playlists\.length\} selected=\{focus\} offset=\{offset\} aspect=\{1\}/);
  assert.match(surface, /onActivate=\{\(\) => \{ const playlist = playlists\[focus\]; if \(playlist\) void openPlaylist\(playlist\); \}\}/, "Enter opens the selected playlist");
  assert.match(surface, /const shown = playlists\.slice\(offset, focus \+ FLOW_RADIUS \+ 1\);/, "only the cards near the selected one mount");
  assert.match(surface, /reflections=\{shown\.map\(playlist => <OnlineCoverReflection /);
  const css = readGlobalStyles();
  assert.doesNotMatch(surface + css, /netease-playlist-stage|netease-carousel-controls|--playlist-brightness/, "the carousel and its animated filter are gone");
  // The glass and motion switches reach the online page through the shared host class; the media centre's selectors stay.
  const flowCss = read("src/components/MediaFlow.css");
  for (const host of [".app-shell .music-library .media-flow .media-flow-item .library-entry", ".app-shell .media-flow-host .media-flow .media-flow-item .library-entry"])
    assert.ok(flowCss.includes(`${host},`) || flowCss.includes(`${host} {`), host);
  assert.match(flowCss, /\.app-shell \.media-flow-host \.media-flow \.media-flow-item :is\(\.favorite-track-action/);
});

test("a playlist's songs: list or mosaic, remembered per source; the mosaic scrolls the result list", () => {
  const surface = read("src/components/StreamSourceSurface.tsx");
  assert.match(surface, /const trackLayoutKey = \(provider: OnlineProviderId\) => `auralis\.online\.trackLayout\.\$\{provider\}`;/);
  assert.match(surface, /localStorage\.setItem\(trackLayoutKey\(provider\), next\)/);
  assert.match(surface, /<button aria-pressed=\{trackLayout === "mosaic"\}[^>]*onClick=\{\(\) => setTrackLayout\("mosaic"\)\}>/);
  assert.match(surface, /view === "playlist" && selectedPlaylist && trackLayout === "mosaic" && songs\.length > 0 && <OnlineSongMosaic /);
  assert.match(surface, /useVirtualLibraryGrid\(songs\.length, "mosaic", resetKey, session, false, "\.netease-results"\)/);
  // 2.19.0 review: the mosaic reads the scroll memory but never writes it, so its unmount
  // cannot undo the reset a search from the playlist makes in the same commit.
  assert.match(surface, /session=\{mosaicSession\}/);
  // ... and leaving a playlist whose first page is still loading clears the spinner (its stale load never does).
  assert.match(surface, /onClick=\{\(\) => \{ playlistLoad\.current\+\+; setLoading\(false\); setLoadingMore\(false\); setPending\(null\); setView\("playlists"\); \}\}/);
  assert.match(surface, /memory\.scrollTop = 0;\s*\/\/[^\n]*\n\s*setLoading\(false\); setPending\(null\);/);
  assert.match(surface, /get scrollTop\(\) \{ return memory\.scrollTop; \},\s*set scrollTop\(_value: number\) \{ \/\* see above \*\/ \}/);
  assert.match(surface, /className=\{`library-mosaic-tile mosaic-slot-\$\{index \+ 1\}`\}/, "the media centre's tile layout");
  // Search results stay a table with "more".
  assert.match(surface, /view === "search" && searchHasMore && songs\.length > 0/);
  // The media centre still scrolls its page.
  assert.match(read("src/hooks/useVirtualLibraryGrid.ts"), /scrollerSelector = "\.page-content"/);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    const messages = require("node:vm").runInNewContext(`(${/export const onlineSourceMessages = (\{[\s\S]*?\n\}) as const;/.exec(read("src/i18n/onlineSources.ts"))[1]})`);
    for (const key of ["source.openPlaylist", "source.queueShort", "source.layout", "source.layout.list", "source.layout.mosaic"]) assert.ok(messages[language][key], `${language} ${key}`);
  }
});

test("a mosaic song's play button is a big round one in the middle, on hover", () => {
  const card = read("src/components/OnlineCoverCard.tsx");
  const tile = card.slice(card.indexOf("export function OnlineSongTile"));
  // The small triangle next to "+ Queue" (top left) is gone; the play button sits outside the actions.
  assert.doesNotMatch(tile, /library-artwork-trigger/);
  assert.match(tile, /<\/div>\s*<button type="button" className=\{`online-tile-play \$\{busy \? "busy" : ""\}`\} disabled=\{busy\}/);
  assert.match(tile, /onClick=\{event => \{ event\.stopPropagation\(\); onPlay\(\); \}\}/);
  const css = read("src/components/OnlineCovers.css");
  assert.match(css, /\.online-song-tile \.online-tile-play \{[\s\S]*?top: 50%; left: 50%;[\s\S]*?width: clamp\(46px, 28%, 72px\);[\s\S]*?border-radius: 50%;[\s\S]*?opacity: 0;/);
  assert.match(css, /\.online-song-tile:hover \.online-tile-play,[\s\S]*?\.online-song-tile \.online-tile-play\.busy \{ opacity: 1;/);
  assert.doesNotMatch(css, /online-song-tile:focus-within/, "mouse focus does not keep it up after a click");
  assert.match(css, /@media \(hover: none\) \{\s*\.online-song-tile \.online-tile-play \{ opacity: 1;/);
});

test("online covers are plain lazy images without a referrer, and fall back to a placeholder", () => {
  const card = read("src/components/OnlineCoverCard.tsx");
  assert.match(card, /<img ref=\{image\} className="online-cover-image" src=\{source\} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"/);
  // 2.18.40: a refused resized address falls back once to the original before the placeholder.
  assert.match(card, /onError=\{\(\) => setFailed\(current => current\.includes\(source\) \? current : \[\.\.\.current, source\]\)\}/);
  assert.match(card, /const source = \[sized, sized && url !== sized \? url \?\? "" : ""\]\.find\(candidate => candidate && !failed\.includes\(candidate\)\) \?\? "";/);
  assert.match(card, /if \(!source\) return <div className="online-cover-placeholder"/);
  assert.doesNotMatch(card, /LibraryThumbnail|coverFlow|fetch\(/, "no media-centre thumbnail loader and no DVD crop");
});
