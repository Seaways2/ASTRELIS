// Immersive view: one column at any width, and a film-like fullscreen whose
// cursor and controls hide while the pointer rests (2.18.15).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");
const { fakeWindow, mountHook } = require("./helpers/hook-harness.cjs");
const { readGlobalStyles } = require("../helpers/globalStyles.cjs");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("the immersive view keeps one column when narrow windows fold the meters", () => {
  // On a 4K TV at high scaling a restored window is under 1250 CSS px: the meters
  // fold, the workspace gets .workspace-focus, and the media rule's 184px sidebar
  // column used to outrank `.immersive-mode .workspace`, squeezing the visualizer.
  const css = readGlobalStyles();
  const rule = css.match(/\.app-shell\.immersive-mode > \.workspace,\s*\.app-shell\.immersive-mode > \.workspace\.workspace-focus \{([^}]*)\}/);
  assert.ok(rule, "immersive workspace rule covers .workspace-focus");
  assert.match(rule[1], /grid-template-columns: minmax\(0, 1fr\);/);
  // It must outrank `.workspace.workspace-focus` (two classes) in the 1250px / 1000px media rules.
  const narrow = css.match(/@media \(max-width: 1250px\) \{[\s\S]*?\.workspace\.workspace-focus \{ grid-template-columns: 184px/);
  assert.ok(narrow, "the narrow-window rule still exists, so the guard is needed");
});

test("fullscreen hides the cursor and the controls while the pointer rests", () => {
  const hook = read("src/app/useImmersiveMode.ts");
  assert.match(hook, /export const IMMERSIVE_IDLE_MS = 2500;/);
  assert.match(hook, /const documentFullscreen = \(\) => document\.fullscreenElement === document\.documentElement;/);
  assert.match(hook, /const hidesWhenIdle = immersiveMode && \(clickThrough \|\| immersiveFullscreen\) && !holdControls;/);
  assert.match(hook, /if \(fullscreenIdle\) setImmersiveCursorHidden\(true\);/);
  // Keys wake it too; keyboard focus in the controls keeps them.
  assert.match(hook, /const events = \["pointermove", "pointerdown", "wheel", "keydown"\] as const;/);
  // Only keyboard focus: the fullscreen button keeps focus after a click, which
  // kept the controls and the cursor up for good (2.18.20). It lets go instead.
  assert.match(hook, /if \(focused instanceof HTMLElement && focused\.closest\("\.immersive-actions"\)\) \{[\s\S]{0,300}if \(focused\.matches\(":focus-visible"\)\) return;\s*focused\.blur\(\);\s*\}/);
  assert.doesNotMatch(hook, /if \(document\.activeElement\?\.closest\("\.immersive-actions"\)\) return;/);
  // A move at the same spot is not movement.
  assert.match(hook, /const still = Math\.abs\(event\.screenX - lastX\) \+ Math\.abs\(event\.screenY - lastY\) < 2;/);
  // Resting on the controls hides them in fullscreen (the pointer is there after clicking the button).
  assert.match(hook, /if \(!hidesWhenIdle \|\| \(immersiveSensorHovered\.current && !fullscreenIdle\)\) return;/);
  // Leaving the mode by any path leaves fullscreen first.
  assert.match(hook, /if \(documentFullscreen\(\)\) await document\.exitFullscreen\(\)\.catch\(\(\) => undefined\);\s*setImmersiveMode\(false\);/);
  assert.match(hook, /if \(!immersiveMode && documentFullscreen\(\)\) void document\.exitFullscreen\(\)/);
  // The sensor unmounts under the pointer; a stale hover kept the next session's controls up.
  // Its mouseleave never comes, so the lock's bypass is given back here too (2.18.43).
  assert.match(hook, /immersiveSensorHovered\.current = false;\s*\/\/[^\n]*\n\s*window\.desktop\?\.setClickThroughBypass\(false\);\s*window\.desktop\?\.setImmersive\(immersiveMode\);/);
  const css = readGlobalStyles();
  assert.match(css, /\.app-shell\.immersive-mode\.immersive-cursor-hidden,\s*\.app-shell\.immersive-mode\.immersive-cursor-hidden \* \{ cursor: none !important; \}/);
});

test("Escape leaves fullscreen before it leaves the immersive view", () => {
  const hook = read("src/app/useImmersiveMode.ts");
  assert.match(hook, /const FULLSCREEN_ESCAPE_GRACE_MS = 400;/);
  assert.match(hook, /if \(documentFullscreen\(\)\) \{ void document\.exitFullscreen\(\)\.catch\(\(\) => undefined\); return true; \}\s*return performance\.now\(\) - fullscreenExitedAt\.current < FULLSCREEN_ESCAPE_GRACE_MS;/);
  const window = fakeWindow(), calls = [];
  let fullscreen = true;
  mountHook({ file: "src/hooks/useWindowModeKeys", globals: { window } }, {
    state: { obsMode: false }, videoActiveRef: { current: false }, detachVideo: async () => calls.push("detach"), setVisualSettingsOpen() {},
    immersive: { immersiveMode: true, setImmersiveMode() {}, exitImmersiveMode: async () => calls.push("exit"), consumeFullscreenEscape: () => { const held = fullscreen; fullscreen = false; return held; } }
  });
  const escape = () => window.listeners.get("keydown")({ key: "Escape", preventDefault() {} });
  escape();
  assert.deepEqual(calls, [], "the first Escape only leaves fullscreen");
  escape();
  assert.deepEqual(calls, ["exit"]);
});

test("the immersive toolbar has a fullscreen button; the tuning panel keeps everything shown", () => {
  const app = readAppSource();
  // The panel renders only without a video, so only then does it hold the controls.
  assert.match(app, /useImmersiveMode\(\{ clickThrough, holdControls: visualSettingsOpen && !videoActive,/);
  const main = read("electron/main.ts");
  // Main remembers fullscreen of any kind, so quitting there keeps the maximized state (windowStateMachine).
  assert.match(main, /htmlFullscreen: windowInFullscreen/);
  for (const [target, event, value] of [["mainWindow", "enter-full-screen", true], ["mainWindow", "leave-full-screen", false], ["mainWindow.webContents", "enter-html-full-screen", true], ["mainWindow.webContents", "leave-html-full-screen", false]])
    assert.match(main, new RegExp(`${target.replace(".", "\\.")}\\.on\\("${event}", \\(\\) => \\{ windowInFullscreen = ${value}; \\}\\);`), event);
  // 2.18.43: the lock stays in fullscreen (a transparent fullscreen window, locked,
  // is a desktop background; 2.18.15 had turned click-through off there). Locked,
  // fullscreen behaves as a locked window: no hidden cursor, only the sensor wakes the controls.
  assert.doesNotMatch(app, /if \(!immersiveFullscreen \|\| !clickThrough\) return;/);
  assert.doesNotMatch(app, /\{!immersiveFullscreen && <button\s*className=\{clickThrough \? "active locked" : ""\}/);
  assert.match(app, /\{\/\* Locks in fullscreen too[^}]*\*\/\}\s*<button\s*className=\{clickThrough \? "active locked" : ""\}/);
  assert.match(app, /if \(immersiveFullscreen && !clickThrough\) scheduleImmersiveHide\(\); else cancelImmersiveHide\(\);/);
  assert.match(read("src/app/useImmersiveMode.ts"), /const fullscreenIdle = immersiveMode && immersiveFullscreen && !clickThrough;/);
  // Locked with the pointer already on the sensor: the buttons take clicks at once.
  assert.match(app, /if \(clickThrough && immersiveMode && immersiveSensorHovered\.current\) window\.desktop\?\.setClickThroughBypass\(true\);/);
  // Esc / F11 cannot reach a window the desktop took focus from: the lock names its global shortcut.
  assert.match(app, /title=\{`\$\{t\(clickThrough \? "visual\.unlockClickThrough" : "visual\.lockClickThrough"\)\}（Ctrl\+Shift\+L）`\}/);
  assert.match(app, /onClick=\{\(\) => void toggleImmersiveFullscreen\(\)\}>\{immersiveFullscreen \? <Minimize \/> : <Maximize \/>\}<\/button>/);
  // In fullscreen the window cannot be dragged, resized or maximized.
  assert.match(app, /\{immersiveMode && !immersiveFullscreen && <div\s*className="immersive-drag-zone"/);
  assert.match(app, /\{!maximized && !immersiveFullscreen && \(immersiveMode\s*\? \["n", "ne"/);
  assert.match(app, /\{!immersiveFullscreen && <button title=\{t\(maximized \? "visual\.restore" : "visual\.maximize"\)\}/);
  assert.match(app, /\$\{immersiveMode && immersiveFullscreen \? "immersive-fullscreen" : ""\} \$\{immersiveCursorHidden \? "immersive-cursor-hidden" : ""\}/);
  const dictionary = read("src/i18n/index.ts");
  for (const key of ["visual.fullscreen", "visual.exitFullscreen"])
    assert.equal((dictionary.match(new RegExp(`"${key.replace(".", "\\.")}"`, "g")) || []).length, 3, key);
});
