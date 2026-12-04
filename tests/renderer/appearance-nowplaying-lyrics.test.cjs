// 2.18.40: synced lyrics on the now-playing page, from the online sources'
// lyrics API or a local track's .lrc / tags, re-rendered only on a line change.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const load = (relative, imports = () => { throw new Error("unexpected import"); }) => {
  const exports = {};
  Function("exports", "require", ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports, imports);
  return exports;
};
const lrc = load("src/utils/lrc.ts");
const component = read("src/components/NowPlayingLyrics.tsx");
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
  assert.match(component, /if \(online\) return `online:\$\{online\.provider\}:\$\{online\.id\}`;/);
  assert.match(component, /const file = track\.sourcePath \|\| track\.nativePath;/);
  assert.match(component, /window\.desktop\?\.onlineSources\?\.lyrics\(/);
  assert.match(component, /window\.desktop\?\.library\?\.lyrics\?\.\(key\.slice\("local:"\.length\)\)/);
  assert.match(component, /if \(!track \|\| isVideoTrack\(track\) \|\| track\.missing\) return "";/);
  const app = read("src/App.tsx");
  // Not in OBS output (like the immersive card); immersive has its own switch.
  assert.match(app, /\{!videoActive && !videoLanding && !state\.obsMode && <NowPlayingLyrics track=\{onlineSession \? undefined : current\} \/>\}/);
  assert.match(app, /<LyricsToggle hidden=\{videoActive\} \/>/);
  assert.match(app, /<LyricsToggle hidden=\{videoActive \|\| state\.obsMode\} className="" \/>/);
  assert.match(read("src/types/global.d.ts"), /lyrics\?\(path: string\): Promise<\{ ok: boolean; lyrics\?: \{ lrc: string; source: "sidecar" \| "embedded" \} \| null; error\?: string \}>;/);
});

test("React renders only on a line change; between reports one timer waits for the next line", () => {
  assert.match(component, /if \(next !== indexRef\.current\) \{ indexRef\.current = next; setIndex\(next\); \}/);
  assert.match(component, /if \(anchor\.playing && upcoming\) timer = window\.setTimeout\(update,/);
  assert.match(component, /if \(state\.currentTime === previous\.currentTime && state\.playing === previous\.playing\) return;/);
  assert.doesNotMatch(component, /requestAnimationFrame/);
  // The list scrolls by transform, written to the element.
  assert.match(component, /const transform = `translate3d\(0, \$\{Math\.round\(offset\)\}px, 0\)`;/);
  assert.match(component, /if \(!instant\) \{ ol\.style\.transform = transform; return; \}/);
});

test("the list starts on the right line, jumps on a seek and re-centres on a resize", () => {
  // The starting line is found before the first paint, so opening the page mid-song does not sweep from line 0.
  assert.match(component, /const indexRef = useRef\(-1\);\n  useLayoutEffect\(\(\) => \{\n    indexRef\.current = -1;/);
  assert.match(component, /const instant = last\.ol !== ol \|\| last\.lines !== lines \|\| Math\.abs\(index - last\.index\) > 2;/);
  assert.match(component, /ol\.style\.transition = "none";\n  ol\.style\.transform = transform;\n  ol\.getBoundingClientRect\(\);[^\n]*\n  ol\.style\.transition = "";/);
  assert.match(component, /const observer = new ResizeObserver\(\(\) => centreLine\(box, ol, centred\.current\.index, true\)\);/);
  assert.match(component, /observer\.observe\(box\);\n    observer\.observe\(ol\);\n    return \(\) => observer\.disconnect\(\);/);
});

test("only a real 'no lyrics' answer is remembered; failed requests are asked again", async () => {
  const run = async (reply, key = "online:netease:1") => {
    const source = component.match(/const LASTING_ONLINE_ERRORS[\s\S]*?\n\}\n/)[0];
    const js = ts.transpileModule(`${source}\nexports.loadLyrics = loadLyrics;`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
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
  assert.match(component, /if \(lines\.length \|\| lasting\) remember\(key, lines\);/);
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
