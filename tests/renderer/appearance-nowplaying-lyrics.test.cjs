// 2.18.40: synced lyrics on the now-playing page, from the online sources'
// lyrics API or a local track's .lrc / tags, re-rendered only on a line change.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const load = (relative, imports = () => { throw new Error("unexpected import"); }) => {
  const exports = {};
  Function("exports", "require", ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, imports);
  return exports;
};
const lrc = load("src/utils/lrc.ts");
const component = read("src/components/NowPlayingLyrics.tsx");
// Shared with the OBS lyrics page (live output): the lyrics' source, and the scrolling lines.
const source = read("src/features/lyrics/trackLyrics.ts");
const list = read("src/features/lyrics/LyricsLines.tsx");
const css = read("src/styles/appearance/nowplaying.css");

test("LRC lines parse with every time format, several tags per line and the file's offset", () => {
  const lines = lrc.parseLrc([
    "[ti:Title]", "[ar:Artist]", "[offset:+500]",
    "[00:12.34]first", "[00:05]zero", "[01:02.5][02:03.456]twice", "[00:20:50]colon", "no time", "[00:30.00]<00:30.10>word <00:30.50>timed"
  ].join("\r\n"));
  assert.deepEqual(lines.map(line => [Number(line.time.toFixed(3)), line.text]), [
    [4.5, "zero"], [11.84, "first"], [20, "colon"], [29.5, "word timed"], [62, "twice"], [122.956, "twice"]
  ]);
  assert.deepEqual(lrc.parseLrc("[offset:-1000]\n[00:01.00]a").map(line => line.time), [2]);
  assert.deepEqual(lrc.parseLrc("plain text only"), []);
  assert.deepEqual(lrc.parseLrc("[00:01.00]\n[00:02.00]"), [], "only blank lines");
  assert.deepEqual(lrc.parseLrc(""), []);
  assert.deepEqual(lrc.parseLrc(undefined), []);
});

test("translations come from a second LRC by time, or from a second line at the same time", () => {
  const separate = lrc.parseLrc("[00:01.00]Hello\n[00:03.00]World\n[00:05.00]", "[00:01.00]你好\n[00:03.004]世界\n[00:09.00]extra");
  assert.deepEqual(separate.map(line => [line.text, line.translation]), [["Hello", "你好"], ["World", "世界"], ["", undefined]]);
  const bilingual = lrc.parseLrc("[00:01.00]Hello\n[00:01.00]你好\n[00:02.00]Bye");
  assert.deepEqual(bilingual.map(line => [line.text, line.translation]), [["Hello", "你好"], ["Bye", undefined]]);
});

test("the current line is found by binary search", () => {
  const lines = lrc.parseLrc("[00:01.00]a\n[00:02.00]b\n[00:04.00]c\n[00:08.00]d");
  assert.equal(lrc.lyricIndexAt(lines, 0), -1);
  assert.equal(lrc.lyricIndexAt(lines, 1), 0);
  assert.equal(lrc.lyricIndexAt(lines, 3.99), 1);
  assert.equal(lrc.lyricIndexAt(lines, 4), 2);
  assert.equal(lrc.lyricIndexAt(lines, 600), 3);
  assert.equal(lrc.lyricIndexAt(lines, Number.NaN), -1);
  assert.equal(lrc.lyricIndexAt([], 3), -1);
  const many = Array.from({ length: 1000 }, (_, index) => ({ time: index * .5, text: String(index) }));
  for (const time of [0, .25, 100.1, 499.5, 1000]) assert.equal(lrc.lyricIndexAt(many, time), Math.min(999, Math.floor(time * 2)));
});

test("lyrics come from the online source or the local file; videos and the YouTube web player have none", () => {
  assert.match(component, /const key = enabled \? lyricsKeyOf\(track\) : "";\n  const lines = useTrackLyrics\(key\);/);
  assert.match(source, /if \(online\) return `online:\$\{online\.provider\}:\$\{online\.id\}`;/);
  assert.match(source, /const file = track\.sourcePath \|\| track\.nativePath;/);
  assert.match(source, /window\.desktop\?\.onlineSources\?\.lyrics\(/);
  assert.match(source, /window\.desktop\?\.library\?\.lyrics\?\.\(key\.slice\("local:"\.length\)\)/);
  assert.match(source, /if \(!track \|\| isVideoTrack\(track\) \|\| track\.missing\) return "";/);
  const app = readAppSource();
  // Not in OBS output (like the immersive card); immersive has its own switch.
  assert.match(app, /\{!videoActive && !videoLanding && !state\.obsMode && <NowPlayingLyrics track=\{onlineSession \? undefined : current\} \/>\}/);
  assert.match(app, /<LyricsToggle hidden=\{videoActive\} \/>/);
  assert.match(app, /<LyricsToggle hidden=\{videoActive \|\| state\.obsMode\} className="" \/>/);
  assert.match(read("src/types/global.d.ts"), /lyrics\?\(path: string\): Promise<\{ ok: boolean; lyrics\?: \{ lrc: string; source: "sidecar" \| "embedded" \} \| null; error\?: string \}>;/);
});

test("React renders only on a line change; between reports one timer waits for the next line", () => {
  assert.match(component, /<LyricsLines lines=\{lines\} clock=\{playbackClock\} \/>/);
  assert.match(list, /if \(next !== indexRef\.current\) \{ indexRef\.current = next; setIndex\(next\); \}/);
  assert.match(list, /if \(anchor\.playing && upcoming\) timer = window\.setTimeout\(update,/);
  assert.match(list, /const unsubscribe = clock\.subscribe\(update\);/);
  assert.match(read("src/app/usePlaybackClockFeed.ts"), /if \(next\.position === last\.position && next\.playing === last\.playing && next\.key === last\.key && next\.run === last\.run\) return;/);
  assert.doesNotMatch(component + list, /requestAnimationFrame/);
  // The list scrolls by transform, written to the element.
  assert.match(list, /const transform = `translate3d\(0, \$\{Math\.round\(offset\)\}px, 0\)`;/);
  assert.match(list, /if \(!instant\) \{ ol\.style\.transform = transform; return; \}/);
});

test("the list starts on the right line, jumps on a seek and re-centres on a resize", () => {
  // The starting line is found before the first paint, so opening the page mid-song does not sweep from line 0.
  assert.match(list, /const indexRef = useRef\(-1\);\n  useLayoutEffect\(\(\) => \{\n    indexRef\.current = -1;/);
  assert.match(list, /const instant = last\.ol !== ol \|\| last\.lines !== lines \|\| Math\.abs\(index - last\.index\) > 2;/);
  assert.match(list, /ol\.style\.transition = "none";\n  ol\.style\.transform = transform;\n  ol\.getBoundingClientRect\(\);[^\n]*\n  ol\.style\.transition = "";/);
  assert.match(list, /const observer = new ResizeObserver\(\(\) => centreLine\(box, ol, centred\.current\.index, true\)\);/);
  assert.match(list, /observer\.observe\(box\);\n    observer\.observe\(ol\);\n    return \(\) => observer\.disconnect\(\);/);
});

test("only a real 'no lyrics' answer is remembered; failed requests are asked again", async () => {
  const run = async (reply, key = "online:netease:1") => {
    const loader = source.match(/const LASTING_ONLINE_ERRORS[\s\S]*?\n\}\n/)[0];
    const js = ts.transpileModule(`${loader}\nexports.loadLyrics = loadLyrics;`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const exports = {};
    const window = { desktop: { onlineSources: { lyrics: async () => reply }, library: { lyrics: async () => reply } } };
    Function("exports", "window", js)(exports, window);
    return exports.loadLyrics(key);
  };
  assert.deepEqual(await run({ ok: true, lyrics: null }), { lyrics: null, lasting: true });
  assert.deepEqual(await run({ ok: true, lyrics: { lrc: "[00:01.00]a" } }), { lyrics: { lrc: "[00:01.00]a" }, lasting: true });
  assert.deepEqual(await run({ ok: false, error: "UNSUPPORTED" }), { lyrics: null, lasting: true });
  for (const error of ["NETWORK", "UPSTREAM", "LOGIN_REQUIRED", "DISABLED", "RATE_LIMITED", "DEVICE_VERIFY"])
    assert.deepEqual(await run({ ok: false, error }), { lyrics: null, lasting: false }, error);
  assert.deepEqual(await run(undefined), { lyrics: null, lasting: false });
  assert.deepEqual(await run({ ok: true, lyrics: null }, "local:D:\\a.flac"), { lyrics: null, lasting: false });
  assert.match(source, /if \(lines\.length \|\| lasting\) remember\(key, lines\);/);
});

test("a retry by one user of the lyrics (the page opened again) also reaches the other (the OBS feed)", async () => {
  const replies = [{ ok: false, error: "NETWORK" }, { ok: true, lyrics: { lrc: "[00:01.00]found" } }];
  let asked = 0;
  const window = { desktop: { onlineSources: { lyrics: async () => replies[asked++] } } };
  // One hook at a time, as React would run it: state, then the effect.
  let slot;
  const react = {
    useState: initial => { slot.value ??= { now: typeof initial === "function" ? initial() : initial }; const { value } = slot; return [value.now, next => { value.now = next; }]; },
    useEffect: run => { slot.effect = run; }
  };
  const imports = { react, "../../utils/lrc": lrc, "../../utils/videoTrack": { isVideoTrack: () => false } };
  const exports = {};
  Function("exports", "require", "window", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, name => imports[name], window);
  const render = user => { slot = user; return exports.useTrackLyrics("online:netease:1"); };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const feed = {}, page = {};
  render(feed); const stopFeed = feed.effect();
  render(page); const leavePage = page.effect();
  await settle();
  assert.equal(asked, 1, "asked once for both");
  assert.deepEqual([render(feed), render(page)], [[], []]);
  leavePage();
  render(page); page.effect();
  await settle();
  assert.equal(asked, 2);
  assert.deepEqual(render(page).map(line => line.text), ["found"]);
  assert.deepEqual(render(feed).map(line => line.text), ["found"]);
  stopFeed();
});
test("the switch is remembered, and the lyrics style stays cheap and readable in both themes", () => {
  const store = load("src/stores/nowPlayingStore.ts", name => name === "zustand" ? { create: () => () => ({}) } : (() => { throw new Error(name); })());
  assert.deepEqual(store.normalizeNowPlayingSettings(null), { showLyrics: true });
  assert.deepEqual(store.normalizeNowPlayingSettings({ showLyrics: false }), { showLyrics: false });
  assert.deepEqual(store.normalizeNowPlayingSettings({ showLyrics: "no" }), { showLyrics: true });
  assert.match(read("src/stores/nowPlayingStore.ts"), /const key = "astrelis\.appearance\.nowplaying\.v1";/);
  const section = css.match(/\/\* ---- Synced lyrics[\s\S]*?(?=\/\* ----|$)/)[0];
  assert.match(section, /font-family: "Microsoft YaHei UI", "Microsoft YaHei", Inter, sans-serif;/);
  assert.match(section, /pointer-events: none;/);
  assert.doesNotMatch(section, /backdrop-filter|filter:|blur\(/);
  assert.match(section, /\.app-shell\.theme-light:not\(\.obs-mode\) \.np-lyrics-lines li \{/);
  assert.match(section, /@media \(prefers-reduced-motion: reduce\)/);
  const messages = read("src/i18n/appearance/nowplaying.ts");
  for (const key of ["nowplaying.lyrics.show", "nowplaying.lyrics.hide", "nowplaying.lyrics.none"])
    assert.equal((messages.match(new RegExp(`"${key.replace(/\./g, "\\.")}"`, "g")) || []).length, 3, key);
});
