// With a popover open the titlebar is no drag region (so the press that closes
// the popover reaches the page). A double-click starting there then reached
// Windows only as one caption click and did not maximize. Checked in headless
// Chrome: with the tuning panel open, a double-click on the bare titlebar
// closes it and maximizes once; a single press only closes it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readAppSource } = require("./helpers/appSource.cjs");
const { fakeWindow, mountHook } = require("./helpers/hook-harness.cjs");

const app = readAppSource();

test("the titlebar is held for a double-click's span, from the last press", async () => {
  const window = fakeWindow();
  const titlebar = mountHook({ file: "src/hooks/useTitlebarGrace", globals: { window } });
  assert.equal(titlebar.result.titlebarGrace, false);
  titlebar.result.holdTitlebarForDoubleClick();
  assert.equal(titlebar.update().titlebarGrace, true);
  titlebar.result.holdTitlebarForDoubleClick();
  assert.deepEqual(window.delays("timeout"), [550], "a second press starts the span again");
  await window.run("timeout");
  assert.equal(titlebar.update().titlebarGrace, false);
  titlebar.result.holdTitlebarForDoubleClick();
  titlebar.result.releaseTitlebar();
  assert.equal(titlebar.update().titlebarGrace, false);
  assert.equal(window.timers.size, 0);
  titlebar.result.holdTitlebarForDoubleClick();
  titlebar.unmount();
  assert.equal(window.timers.size, 0);
});

test("the press that closes a popover holds the titlebar for a double-click", () => {
  // The click-outside handler runs first (capture pointerdown) and starts the hold.
  assert.match(app, /if \(event\.button === 0 && target\.closest\("\.titlebar"\) && !target\.closest\(TITLEBAR_CONTROLS\)\) holdTitlebarForDoubleClick\(\);/);
  // While held the titlebar stays a page element, and its double-click maximizes.
  assert.match(app, /const titlebarHoldsForDoubleClick = titlebarGrace \|\| transientPopoverOpen;/);
  assert.match(app, /\$\{titlebarHoldsForDoubleClick \? "popover-open" : ""\}/);
  assert.match(app, /onDoubleClick=\{event => \{ if \(titlebarGrace && !\(event\.target as Element\)\.closest\(TITLEBAR_CONTROLS\)\) \{ releaseTitlebar\(\); toggleMaximize\(\); \} \}\}/);
  // Buttons in the titlebar keep their own clicks.
  assert.match(app, /const TITLEBAR_CONTROLS = "button, a, input, select, \[role='button'\]";/);
});
