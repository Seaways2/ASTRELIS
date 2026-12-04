// 2.18.40 appearance: the cover flow's backdrop takes a soft colour wash from
// the focused cover, read once per cover and cross-faded in two layers.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const load = (relative, modules = {}) => {
  const exports = {};
  const output = ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", output)(exports, name => modules[name] ?? {});
  return exports;
};
const atmosphere = load("src/utils/atmosphere.ts");
const corsReads = [];
const wash = load("src/utils/coverWash.ts", {
  "./atmosphere": atmosphere,
  "./faceFraming": {
    readableCoverUrl: url => url.startsWith("https://p1.music.126.net/"),
    loadCorsBitmap: async url => { corsReads.push(url); return { close() {}, url }; }
  }
});
const css = read("src/styles/appearance/library.css").replace(/\/\*[\s\S]*?\*\//g, "");

const pixels = (...colours) => {
  const data = [];
  for (const [rgb, count] of colours) for (let i = 0; i < count; i++) data.push(...rgb, 255);
  return data;
};

test("wash colours come from the cover palette; grey or black covers give none", () => {
  const colours = wash.washFromPixels(pixels([[200, 40, 40], 300], [[40, 60, 200], 200]));
  assert.ok(colours, "a colourful cover has a wash");
  assert.match(colours[0], /^rgb\(\d+, \d+, \d+\)$/);
  assert.notEqual(colours[0], colours[1]);
  const single = wash.washFromPixels(pixels([[30, 160, 90], 100]));
  assert.equal(single[0], single[1], "one colour fills both gradients");
  assert.equal(wash.washFromPixels(pixels([[128, 128, 128], 200], [[0, 0, 0], 200])), null);
});

const fakeLayers = () => {
  const layer = () => {
    const classes = new Set(), props = new Map();
    return {
      classes, props,
      classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
      style: { setProperty: (name, value) => props.set(name, value), removeProperty: name => props.delete(name) }
    };
  };
  const children = [layer(), layer()];
  return { children, dataset: {} };
};

test("each change paints the hidden layer and swaps; the same colours change nothing", () => {
  const layers = fakeLayers();
  const [first, second] = layers.children;
  wash.showCoverWash(layers, ["rgb(1, 2, 3)", "rgb(4, 5, 6)"]);
  assert.ok(second.classes.has("shown") && !first.classes.has("shown"));
  assert.equal(second.props.get("--wash-a"), "rgb(1, 2, 3)");
  wash.showCoverWash(layers, ["rgb(1, 2, 3)", "rgb(4, 5, 6)"]);
  assert.ok(second.classes.has("shown") && !first.classes.has("shown"), "no cross-fade to itself");
  wash.showCoverWash(layers, ["rgb(7, 8, 9)", "rgb(7, 8, 9)"]);
  assert.ok(first.classes.has("shown") && !second.classes.has("shown"));
  assert.equal(first.props.get("--wash-b"), "rgb(7, 8, 9)");
  // No usable colour: the accent (the variables are removed, CSS falls back to var(--accent)).
  wash.showCoverWash(layers, null);
  assert.ok(second.classes.has("shown"));
  assert.equal(second.props.has("--wash-a"), false);
});

test("covers are read once; a pending cover waits for its load; unreadable hosts get the accent", async () => {
  const OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.from(pixels([[220, 60, 30], 576])) }) }; }
  };
  globalThis.OffscreenCanvas = OffscreenCanvas;
  try {
    const pending = { currentSrc: "", getAttribute: () => null, complete: false, naturalWidth: 0 };
    assert.equal(await wash.sampleCoverWash(pending), undefined);
    const blob = { currentSrc: "blob:app/1", getAttribute: () => "blob:app/1", complete: true, naturalWidth: 256 };
    const first = await wash.sampleCoverWash(blob);
    assert.ok(first && /^rgb/.test(first[0]));
    globalThis.OffscreenCanvas = class { getContext() { throw new Error("must not read again"); } };
    assert.deepEqual(await wash.sampleCoverWash(blob), first, "cached per address");
    // A cross-origin <img> taints the canvas; a readable CDN is read from a CORS copy, others are not.
    globalThis.OffscreenCanvas = class {
      getContext() { return { drawImage(source) { this.source = source; }, getImageData() { if (!this.source.url) throw new Error("tainted"); return { data: Uint8ClampedArray.from(pixels([[30, 90, 210], 576])) }; } }; }
    };
    const netease = { currentSrc: "https://p1.music.126.net/a.jpg?param=360y360", getAttribute: () => null, complete: true, naturalWidth: 360 };
    assert.ok(await wash.sampleCoverWash(netease));
    assert.deepEqual(corsReads, ["https://p1.music.126.net/a.jpg?param=360y360"]);
    const qq = { currentSrc: "https://y.gtimg.cn/music/photo_new/x.jpg", getAttribute: () => null, complete: true, naturalWidth: 300 };
    assert.equal(await wash.sampleCoverWash(qq), null);
    assert.equal(corsReads.length, 1);
    // A broken cover (complete, no pixels) takes the accent and is not remembered.
    let reads = 0;
    globalThis.OffscreenCanvas = class { getContext() { reads++; return { drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.from(pixels([[30, 160, 90], 576])) }) }; } };
    const broken = { currentSrc: "blob:app/missing", getAttribute: () => "blob:app/missing", complete: true, naturalWidth: 0 };
    assert.equal(await wash.sampleCoverWash(broken), null);
    assert.equal(reads, 0, "no canvas read of a broken image");
    const repaired = { ...broken, naturalWidth: 256 };
    assert.ok(await wash.sampleCoverWash(repaired), "the same address is read afresh once it loads");
  } finally {
    delete globalThis.OffscreenCanvas;
  }
});

test("MediaFlow: the wash sits outside the 3D stage, follows the focused card after a pause", () => {
  const view = read("src/components/MediaFlow.tsx");
  assert.match(view, /const COVER_WASH_DELAY = 150;/);
  assert.ok(view.indexOf('<div className="media-flow-wash" ref={wash} aria-hidden="true"><i /><i /></div>') < view.indexOf('<div className="media-flow-stage">'), "a sibling before the stage, not inside it");
  assert.match(view, /if \(element\.closest\("\.low-performance-mode"\)\) return;/);
  assert.match(view, /element\.addEventListener\("load", loaded, true\);/);
  assert.match(view, /element\.addEventListener\("error", loaded, true\);/, "a failed cover reads again (placeholder or accent)");
  assert.match(view, /element\.removeEventListener\("error", loaded, true\);/);
  assert.match(view, /!target\.closest\("\.media-flow-reflection"\)/, "the reflection copy does not trigger reads");
  assert.match(view, /\}, \[selected, offset, navigationKey\]\);/);
});

test("the wash is static gradients cross-faded by opacity, in both themes, and off in low performance", () => {
  const layer = /\.media-flow-wash > i \{([^}]*)\}/.exec(css)[1];
  assert.match(layer, /transition: opacity \.45s ease;/);
  assert.match(layer, /radial-gradient/);
  assert.match(layer, /var\(--wash-a, var\(--accent\)\)/);
  assert.match(css, /\.app-shell\.theme-light \.media-flow-wash > i \{[^}]*#f4f8fa/);
  assert.match(css, /\.low-performance-mode \.media-flow-wash \{ display: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.media-flow-wash > i \{ transition: none; \} \}/);
  assert.match(css, /\.animations-off \.media-flow-wash > i \{ transition: none; \}/);
  assert.doesNotMatch(css.slice(css.indexOf(".media-flow {"), css.indexOf(".low-performance-mode .media-flow-wash")),/(^|[^-])filter\s*:|backdrop-filter|will-change|@keyframes/, "no filter, no blur, no permanent layer, no animation loop");
});
