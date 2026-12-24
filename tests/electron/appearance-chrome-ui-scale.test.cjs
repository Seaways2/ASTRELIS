// 2.18.40 "界面大小": a factor on the fitted zoom, stored with the desktop
// preferences so main applies it before the first paint.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fittedUiZoom, scaledUiZoom, normalizeUiScale, UI_SCALES } = require("../../dist-electron/windowFit");
const { DesktopPreferenceService, normalizeDesktopPreferences, validateDesktopPreferencesPatch, defaultDesktopPreferences } = require("../../dist-electron/desktopPreferences.js");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");

test("100% keeps today's fitted zoom; larger sizes enlarge and still fit", () => {
  for (const [width, height] of [[1500, 940], [1822, 912], [1064, 684], [960, 540], [640, 400]])
    assert.ok(Math.abs(scaledUiZoom(width, height, 1) - fittedUiZoom(width, height)) < .001, `${width}x${height}`);
  // A 4K panel at 225% (1822x912 CSS px) at 125%: the page is laid out for about 1458x730.
  assert.equal(scaledUiZoom(1822, 912, 1.25), 1.25);
  assert.equal(scaledUiZoom(1822, 912, 1.5), 1.5);
  assert.equal(scaledUiZoom(1822, 912, .9), .9);
  // Enlarging never leaves less than a 640x400 CSS viewport.
  for (const [width, height] of [[640, 400], [800, 500], [1100, 700]]) {
    const zoom = scaledUiZoom(width, height, 1.5);
    assert.ok(width / zoom >= 639.5 && height / zoom >= 399.5, `${width}x${height} -> ${zoom}`);
    assert.ok(zoom >= fittedUiZoom(width, height), "never smaller than without the setting");
  }
});

test("the compact window keeps 1; immersive applies the size; bad input is 100%", () => {
  assert.equal(scaledUiZoom(420, 124, 1.5, "compact"), 1);
  assert.equal(scaledUiZoom(3840, 2160, 1.25, "immersive"), 1.25);
  assert.equal(scaledUiZoom(1822, 912, 7), 1);
  assert.equal(scaledUiZoom(0, 0, 1.5), 1);
  assert.deepEqual([...UI_SCALES], [.9, 1, 1.1, 1.25, 1.5]);
  assert.equal(normalizeUiScale("1.25"), 1.25);
  assert.equal(normalizeUiScale(null), 1);
});

test("the preference is validated, persisted and defaults to 100%", t => {
  assert.equal(defaultDesktopPreferences.uiScale, 1);
  assert.equal(normalizeDesktopPreferences({ uiScale: 3 }).uiScale, 1);
  assert.equal(normalizeDesktopPreferences({ uiScale: 1.1 }).uiScale, 1.1);
  assert.deepEqual(validateDesktopPreferencesPatch({ uiScale: 1.5 }), { uiScale: 1.5 });
  for (const value of [2, "1.25", null, true, .5]) assert.throws(() => validateDesktopPreferencesPatch({ uiScale: value }));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "astrelis-ui-scale-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "desktop-preferences.json");
  const runtime = { setAlwaysOnTop() {}, setMediaKeysEnabled() {} };
  const service = new DesktopPreferenceService(file, runtime);
  service.initialize();
  assert.equal(service.update({ uiScale: 1.25 }).preferences.uiScale, 1.25);
  assert.equal(new DesktopPreferenceService(file, runtime).get().preferences.uiScale, 1.25);
});

test("main applies the size to the first paint, every refit, and refits when it changes", () => {
  const main = read("electron/main.ts");
  assert.match(main, /zoomFactor: scaledUiZoom\(saved\.width, saved\.height, desktopPreferences\.get\(\)\.preferences\.uiScale\)/);
  assert.match(main, /const zoom=scaledUiZoom\(width,height,desktopPreferences\.get\(\)\.preferences\.uiScale,windowModes\.compact\?"compact":windowModes\.immersive\?"immersive":"normal"\);/);
  // The online view keeps following the main page's zoom.
  assert.match(main, /target\.webContents\.setZoomFactor\(zoom\);\s*online\.setZoomFactor\(zoom\);/);
  assert.match(read("electron/onlineView.ts"), /if\(onlineView&&!onlineView\.webContents\.isDestroyed\(\)\)onlineView\.webContents\.setZoomFactor\(zoom\);/);
  assert.match(read("electron/ipc/desktopPreferencesIpc.ts"), /if \(result\.preferences\.uiScale !== previousScale\) syncWindowFit\(\);/);
  assert.match(main, /registerDesktopPreferencesIpc\(\{ getMainWindow: \(\) => mainWindow, desktopPreferences, syncWindowFit,/);
  // The setting goes through the sender-checked preferences IPC.
  const setting = read("src/components/UiScaleSetting.tsx");
  assert.match(setting, /api\.update\(\{ uiScale: next \}\)/);
  assert.match(read("src/components/WorkspacePage.tsx"), /<UiScaleSetting \/>/);
  const messages = read("src/i18n/appearance/chrome.ts");
  for (const key of ["appearance.uiScale", "appearance.uiScaleHint", "appearance.uiScaleDefault"])
    assert.equal(messages.split(`"${key}":`).length - 1, 3, key);
});
