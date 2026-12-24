// Custom background display (2.18.40): its own visibility apart from the window
// opacity, a blur prepared once per picture, framing (centre / top / bottom /
// faces), random rotation, and a right-click menu in the theme's colours.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");
const { fakeWindow, mountHook } = require("./helpers/hook-harness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const display = {};
Function("exports", "require", ts.transpileModule(read("src/utils/backgroundDisplay.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(display, name => {
  throw new Error(`unexpected import ${name}`);
});

test("settings from before 2.18.40 keep the background's look and start unblurred", () => {
  // A chosen background showed 1 - windowOpacity; blurStrength was an unused 18.
  assert.deepEqual(display.storedBackgroundSettings({ windowOpacity: .94, blurStrength: 18, customBackgroundUrl: "auralis-media://local/a.jpg" }),
    { backgroundOpacity: 1 - .94, blurStrength: 0, backgroundFraming: "center", backgroundOrder: "sequential" });
  assert.equal(display.storedBackgroundSettings({ panelOpacity: .6, customBackgroundUrl: "auralis-media://local/a.jpg" }).backgroundOpacity, .4);
  // No background yet: a new one shows about half.
  assert.equal(display.storedBackgroundSettings({ windowOpacity: .94 }).backgroundOpacity, display.DEFAULT_BACKGROUND_OPACITY);
  assert.equal(display.storedBackgroundSettings({}).backgroundOpacity, .45);
  // Saved by 2.18.40: taken as stored, within range.
  assert.deepEqual(display.storedBackgroundSettings({ backgroundOpacity: .7, blurStrength: 12, backgroundFraming: "face", backgroundOrder: "random", windowOpacity: .94 }),
    { backgroundOpacity: .7, blurStrength: 12, backgroundFraming: "face", backgroundOrder: "random" });
  assert.deepEqual(display.storedBackgroundSettings({ backgroundOpacity: 3, blurStrength: 99, backgroundFraming: "left", backgroundOrder: "shuffle" }),
    { backgroundOpacity: 1, blurStrength: 30, backgroundFraming: "center", backgroundOrder: "sequential" });
  assert.equal(display.storedBackgroundSettings({ backgroundOpacity: .5, blurStrength: "x" }).blurStrength, 0);

  // The store: these defaults on a first start, and the migrated values win over the stored ones.
  const backgroundOf = stored => {
    const { backgroundOpacity, blurStrength, backgroundFraming, backgroundOrder } = loadPlayerStore({
      initialStorage: stored ? [["auralis.ui.settings", JSON.stringify(stored)]] : [] }).store.getState().uiSettings;
    return { backgroundOpacity, blurStrength, backgroundFraming, backgroundOrder };
  };
  assert.deepEqual(backgroundOf(null), { backgroundOpacity: display.DEFAULT_BACKGROUND_OPACITY, blurStrength: 0, backgroundFraming: "center", backgroundOrder: "sequential" });
  assert.deepEqual(backgroundOf({ windowOpacity: .94, blurStrength: 18, backgroundFraming: "left", backgroundOrder: "shuffle", customBackgroundUrl: "auralis-media://local/a.jpg" }),
    { backgroundOpacity: 1 - .94, blurStrength: 0, backgroundFraming: "center", backgroundOrder: "sequential" });
});

test("random rotation never repeats the current picture; sequential wraps", () => {
  assert.equal(display.nextBackgroundIndex(5, 4, "sequential"), 0);
  assert.equal(display.nextBackgroundIndex(5, 1, "sequential"), 2);
  assert.equal(display.nextBackgroundIndex(5, -1, "random", () => .9), 0, "unknown current: start at the first");
  assert.equal(display.nextBackgroundIndex(1, 0, "random"), 0);
  for (let current = 0; current < 4; current++) {
    const seen = new Set();
    for (const r of [0, .2, .4, .6, .8, .999999, 1]) {
      const next = display.nextBackgroundIndex(4, current, "random", () => r);
      assert.notEqual(next, current);
      assert.ok(next >= 0 && next < 4);
      seen.add(next);
    }
    assert.equal(seen.size, 3, "every other picture can come next");
  }
});

test("pictures are prepared at the screen's cover size, half when blurred, never enlarged", () => {
  assert.deepEqual(display.backgroundPrepareSize(7680, 4320, 3840, 2160, false), { width: 3840, height: 2160, scale: .5 });
  assert.deepEqual(display.backgroundPrepareSize(7680, 4320, 3840, 2160, true), { width: 1920, height: 1080, scale: .25 });
  assert.deepEqual(display.backgroundPrepareSize(1600, 900, 3840, 2160, false), { width: 1600, height: 900, scale: 1 });
  assert.equal(display.backgroundPrepareSize(0, 900, 3840, 2160, false), null);
  // 12 CSS px on a 1707-wide screen, picture prepared 1920 wide: about 13.5 picture pixels.
  const radius = display.preparedBlurRadius(12, { width: 1920, height: 1080 }, 1707, 960);
  assert.ok(Math.abs(radius - 12 * 1920 / 1707) < .01);
  assert.equal(display.preparedBlurRadius(0, { width: 1920, height: 1080 }, 1707, 960), 0);
  assert.equal(display.blurPadding(0), 0);
  assert.equal(display.blurPadding(10.2), 31);
});

test("framing positions; faces fall back to the centre", () => {
  assert.deepEqual(display.backgroundPosition("center", { x: 10, y: 10 }), { x: 50, y: 50 });
  assert.deepEqual(display.backgroundPosition("top", null), { x: 50, y: 0 });
  assert.deepEqual(display.backgroundPosition("bottom", null), { x: 50, y: 100 });
  assert.deepEqual(display.backgroundPosition("face", { x: 30, y: 12 }), { x: 30, y: 12 });
  assert.deepEqual(display.backgroundPosition("face", null), { x: 50, y: 50 });
  const hook = read("src/app/useCustomBackground.ts");
  assert.match(hook, /requestFaceFraming\(`background:\$\{url\}`/);
  assert.match(hook, /faceObjectPosition\(faces, entry\.ratio, viewportRatio\)/);
});

test("the blur is prepared once per picture in a worker, not as a live window filter", () => {
  const worker = read("src/workers/backgroundImage.worker.ts");
  assert.match(worker, /new OffscreenCanvas/);
  assert.match(worker, /context\.filter = `blur\(/);
  assert.match(worker, /convertToBlob\(\{ type: "image\/webp"/);
  assert.match(worker, /!blurred && \(request\.animated \|\| size\.scale > \.8\)/, "an unblurred GIF keeps its animation");
  const hook = read("src/app/useCustomBackground.ts");
  assert.match(hook, /new Worker\(new URL\("\.\.\/workers\/backgroundImage\.worker\.ts", import\.meta\.url\), \{ type: "module" \}\)/);
  assert.match(hook, /URL\.revokeObjectURL/);
  assert.match(hook, /const MAX_PREPARED = 4;/);
  const css = read("src/styles/appearance/background.css");
  assert.doesNotMatch(css, /filter:\s*blur/);
  assert.match(css, /\.custom-background-layer \{ opacity: var\(--custom-background-opacity, calc\(1 - var\(--window-opacity\)\)\); \}/);
  // The window's backdrop blur no longer reads blurStrength.
  const app = readAppSource();
  assert.match(app, /"--window-blur": fixedShell \|\| lowPerformanceMode \|\| state\.uiSettings\.glassMaterial === "none" \? "0px" : "18px",/);
  assert.match(app, /"--custom-background-opacity": state\.uiSettings\.backgroundOpacity,/);
});

test("the wallpaper changes by its timer, in the chosen order, and only while it is shown", async () => {
  const images = ["a", "b", "c"].map(name => ({ path: `C:/${name}.jpg`, url: `url:${name}` }));
  const rotation = (settings = {}, wallpaperShown = true) => {
    const state = { uiSettings: { backgroundImages: images, backgroundInterval: 30, backgroundOrder: "sequential", customBackgroundUrl: "url:c", ...settings } };
    const written = [], orders = [], window = fakeWindow();
    state.setUiSetting = (key, value) => { written.push([key, value]); };
    const mounted = mountHook({ file: "src/hooks/useBackgroundMenu", globals: { window, clearInterval: window.clearInterval }, stubs: {
      "src/stores/playerStore": { usePlayerStore: { getState: () => state } },
      "src/utils/backgroundDisplay": { nextBackgroundIndex: (count, current, order) => { orders.push(order); return display.nextBackgroundIndex(count, current, order, () => 0); } }
    } }, state, wallpaperShown);
    return { mounted, written, orders, window };
  };
  const shown = rotation();
  assert.deepEqual(shown.window.delays("interval"), [30000]);
  shown.mounted.result.setBackgroundMenu({ x: 1, y: 2 });
  await shown.window.run("interval");
  assert.deepEqual(shown.written, [["customBackgroundPath", "C:/a.jpg"], ["customBackgroundUrl", "url:a"]], "after the last comes the first");
  assert.equal(shown.mounted.update().backgroundMenu, null, "the menu closes with the change");
  shown.mounted.unmount();
  assert.equal(shown.window.timers.size, 0);
  const random = rotation({ backgroundOrder: "random" });
  random.mounted.result.nextBackground();
  assert.deepEqual(random.orders, ["random"]);
  // A hidden wallpaper (a fixed theme's, say), one picture or no interval: no timer.
  for (const [settings, visible] of [[{}, false], [{ backgroundImages: images.slice(0, 1) }, true], [{ backgroundInterval: 0 }, true]])
    assert.equal(rotation(settings, visible).window.timers.size, 0);
  const single = rotation({ backgroundImages: images.slice(0, 1) });
  single.mounted.result.nextBackground();
  assert.deepEqual(single.written, []);
});

test("the slideshow and the black-hole lens show the same prepared picture and crop", () => {
  const app = readAppSource();
  assert.match(app, /useCustomBackground\(customBackgroundActive \? state\.uiSettings\.customBackgroundUrl : "",state\.uiSettings\.blurStrength,state\.uiSettings\.backgroundFraming\)/);
  assert.match(app, /<BackgroundSlideshow url=\{customBackground\.url\} position=\{customBackground\.position\} \/>/);
  assert.match(app, /backgroundUrl=\{wallpaperShown && customBackground\.url \? customBackground\.url : undefined\} backgroundFocusX=\{customBackground\.position\.x\} backgroundFocusY=\{customBackground\.position\.y\} backgroundBrightness=\{1\} backgroundOpacity=\{state\.uiSettings\.backgroundOpacity\}/);
  const scene = read("src/visualizers/visualizerScene.ts");
  assert.match(scene, /\(viewportWidth - imageCssWidth\) \* lensFocus\.x \/ 100 - bounds\.left/);
  assert.match(scene, /\(viewportHeight - imageCssHeight\) \* lensFocus\.y \/ 100 - bounds\.top/);
  // The crop moves with faces and window resizes: it only updates the lens and
  // never rebuilds the scene (which would re-randomise the stars).
  assert.doesNotMatch(scene, /backgroundFocus/);
  const canvas = read("src/visualizers/VisualizerCanvas.tsx");
  const configure = canvas.slice(canvas.indexOf("current.configure({"), canvas.indexOf("return () => current.stop();"));
  assert.doesNotMatch(configure, /backgroundFocus/);
  assert.match(canvas, /host\.current\?\.setBackgroundFocus\(backgroundFocusX, backgroundFocusY\);\n\s*\}, \[backgroundFocusX, backgroundFocusY, canvasGeneration\]\);/);
  const host = read("src/visualizers/visualizerHost.ts");
  assert.match(host, /this\.post\(\{ type: "lensFocus", id: this\.id, x, y \}\)/);
  assert.match(host, /this\.scene\.setLensFocus\(this\.lensFocus\.x, this\.lensFocus\.y\);/, "a page-side scene rebuilt by configure keeps the crop");
  const visualizerWorker = read("src/workers/visualizer.worker.ts");
  assert.match(visualizerWorker, /if \(surface\.lensFocus\) surface\.scene\.setLensFocus\(surface\.lensFocus\.x, surface\.lensFocus\.y\);/);
  assert.match(visualizerWorker, /case "lensFocus":\n\s*surface\.lensFocus = \{ x: data\.x, y: data\.y \};\n\s*surface\.scene\?\.setLensFocus\(data\.x, data\.y\);/);
  const slideshow = read("src/components/BackgroundSlideshow.tsx");
  assert.match(slideshow, /const CROSSFADE_MS = 1300;/);
  assert.match(slideshow, /setLayers\(previous => previous\.slice\(-1\)\)/, "the faded-out layer is dropped");
  assert.match(slideshow, /backgroundPosition: layer\.position/);
});

test("failed preparations are not cached, a dead worker is dropped, and the screen size is part of the key", () => {
  const hook = read("src/app/useCustomBackground.ts");
  // A fetch error, worker error, timeout or superseded job shows the original and is tried again next time.
  assert.match(hook, /return \{ url, ratio: 0, failed: true \};/);
  assert.match(hook, /else if \(entry\.failed\) prepared\.delete\(key\);\n\s*else settled\.set\(key, entry\);/);
  // Only the newest picture is wanted: older jobs are cancelled, queued ones dropped in the worker.
  assert.match(hook, /for \(const pendingJob of running\.values\(\)\) cancelJob\(pendingJob\);/);
  assert.match(hook, /post\(\{ cancel: job\.id \}\);/);
  const worker = read("src/workers/backgroundImage.worker.ts");
  assert.match(worker, /if \("cancel" in data\) \{/);
  assert.match(worker, /queue\.push\(data\);\n\s*pump\(\);/);
  assert.match(worker, /\.finally\(\(\) => \{\n\s*busy = false;\n\s*pump\(\);/, "one picture at a time");
  // A worker that failed to load is terminated and forgotten, so later pictures do not wait for the timeout.
  assert.match(hook, /created\.onerror = event => \{[\s\S]*?created\.terminate\(\);\n\s*worker = null;/);
  // Prepared per screen size: a larger or denser screen prepares again.
  assert.match(hook, /const pictureKey = \(url: string, blur: number, target: ScreenPixels\) => `\$\{url\}\|\$\{blur\}\|\$\{screenKey\(target\)\}`;/);
  assert.match(hook, /window\.matchMedia\(`\(resolution: \$\{devicePixelRatio\}dppx\)`\)/);
  assert.match(hook, /screenWidth: target\.width, screenHeight: target\.height,/);
});

test("the right-click menu uses the theme's menu colours, and every new string has three languages", () => {
  const app = readAppSource();
  assert.doesNotMatch(app, /#16262e/);
  assert.match(app, /className="background-menu-item" role="menuitem"/);
  const css = read("src/styles/appearance/background.css");
  assert.match(css, /\.app-shell \.background-menu-item \{[\s\S]*?background: var\(--menu-surface\);\s*color: var\(--menu-text\);/);
  const messages = {};
  Function("exports", ts.transpileModule(read("src/i18n/appearance/background.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(messages);
  const tables = messages.appearanceBackgroundMessages;
  const keys = Object.keys(tables["zh-CN"]).sort();
  assert.deepEqual(Object.keys(tables["en-US"]).sort(), keys);
  assert.deepEqual(Object.keys(tables["ja-JP"]).sort(), keys);
  const rows = read("src/components/BackgroundSettings.tsx");
  for (const key of rows.match(/t\("background\.[A-Za-z.]+"\)/g).map(call => call.slice(3, -2))) assert.ok(keys.includes(key), key);
  for (const framing of display.BACKGROUND_FRAMINGS) assert.ok(keys.includes(`background.framing.${framing}`));
  assert.match(read("src/components/WorkspacePage.tsx"), /<BackgroundSettingsRows \/>/);
});
