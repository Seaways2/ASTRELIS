// A chosen background that cannot be seen says why on the appearance page
// (2.18.40): OBS mode, the global low-performance mode or glass "off" hide it;
// a low visibility or an almost opaque window hide most of it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { readAppSource } = require("./helpers/appSource.cjs");

const root = path.resolve(__dirname, "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
const transpile = relative => ts.transpileModule(read(relative), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const display = {};
Function("exports", "require", transpile("src/utils/backgroundDisplay.ts"))(display, name => { throw new Error(`unexpected import ${name}`); });

const shown = { hasBackground: true, obsMode: false, lowPerformanceMode: false, glassMaterial: "mica", backgroundOpacity: .45, windowOpacity: .6 };
const issues = extra => display.backgroundVisibilityIssues({ ...shown, ...extra });

test("each reason the background is hidden or faint is named, the hiding ones alone", () => {
  assert.deepEqual(issues({}), []);
  assert.deepEqual(issues({ hasBackground: false, glassMaterial: "none" }), [], "nothing to explain without a background");
  assert.deepEqual(issues({ glassMaterial: "none", backgroundOpacity: .06 }), ["glassOff"]);
  assert.deepEqual(issues({ lowPerformanceMode: true, glassMaterial: "none" }), ["lowPerformance"]);
  assert.deepEqual(issues({ obsMode: true, lowPerformanceMode: true }), ["obs"]);
  // The look kept from before 2.18.40 at the default window opacity: 6% behind a 94% window.
  assert.deepEqual(issues({ backgroundOpacity: 1 - .94, windowOpacity: .94 }), ["faint", "opaqueWindow"]);
  assert.deepEqual(issues({ backgroundOpacity: .15, windowOpacity: .85 }), []);
  assert.equal(display.percent(1 - .94), "6%");
  assert.equal(display.percent(.94), "94%");
});

test("the hidden conditions match when the app really hides the background", () => {
  const app = readAppSource();
  assert.match(app, /const customBackgroundActive = Boolean\(\n\s*state\.uiSettings\.customBackgroundUrl\n\s*&& !state\.obsMode\n\s*&& state\.uiSettings\.glassMaterial !== "none"\n\s*&& !lowPerformanceMode\n\s*\);/);
});

test("the notice sits under the background row and each fix changes only what it names", () => {
  const page = read("src/components/WorkspacePage.tsx");
  assert.match(page, /\{state\.uiSettings\.customBackgroundUrl && <Check \/>\}\n\s*<\/button>\n\s*\{!skinLocked && <BackgroundVisibilityNotice \/>\}/);
  const notice = read("src/components/BackgroundSettings.tsx");
  assert.match(notice, /issue === "glassOff" && <button type="button" onClick=\{\(\) => setUiSetting\("glassMaterial", "mica"\)\}>/);
  assert.match(notice, /issue === "faint" && <button type="button" onClick=\{\(\) => setUiSetting\("backgroundOpacity", \.6\)\}>/);
  assert.match(notice, /issue === "opaqueWindow" && <button type="button" onClick=\{\(\) => setUiSetting\("windowOpacity", \.6\)\}>/);
  assert.equal((notice.match(/setUiSetting\(/g) || []).length, 3 + 6, "three fixes plus the setting rows (two each on the sliders)");
  assert.match(notice, /role="status"/);

  const messages = {};
  Function("exports", transpile("src/i18n/appearance/background.ts"))(messages);
  for (const language of ["zh-CN", "en-US", "ja-JP"]) {
    const table = messages.appearanceBackgroundMessages[language];
    for (const issue of ["obs", "lowPerformance", "glassOff", "faint", "opaqueWindow", "useMica", "raise", "lowerWindow"])
      assert.ok(table[`background.notice.${issue}`], `${language} ${issue}`);
    assert.match(table["background.notice.faint"], /\{value\}/);
    assert.match(table["background.notice.opaqueWindow"], /\{value\}/);
  }
  const css = read("src/styles/appearance/background.css");
  assert.match(css, /\.app-shell\.theme-light \.appearance-layout \.background-visibility-notice p \{/, "light theme colours");
});
