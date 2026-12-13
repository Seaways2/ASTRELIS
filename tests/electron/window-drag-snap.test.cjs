// The decisions behind drag-to-top maximize and drag-down restore
// (electron/windowDragSnap.ts); the window wiring is in window-startup.test.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { CaptionDrag, restoredUnderCursor, snapPreviewBounds, snapEnabledFromRegQuery, touchesTopEdge } = require("../../dist-electron/windowDragSnap");

const screenBounds = { x: 0, y: 0, width: 1920, height: 1080 };

test("the top edge is the display's own, also on a second monitor above or beside", () => {
  assert.equal(touchesTopEdge({ x: 500, y: 0 }, screenBounds), true);
  assert.equal(touchesTopEdge({ x: 500, y: 2 }, screenBounds), true);
  assert.equal(touchesTopEdge({ x: 500, y: 3 }, screenBounds), false);
  assert.equal(touchesTopEdge({ x: 2500, y: -1200 }, { x: 1920, y: -1200, width: 2560, height: 1440 }), true);
});

test("the restored window keeps the cursor on the same spot of a smaller titlebar", () => {
  const start = { cursor: { x: 1800, y: 30 }, bounds: { x: 0, y: 0, width: 2000, height: 1300 } };
  assert.deepEqual(restoredUnderCursor(start, { x: 300, y: 200, width: 1000, height: 700 }, { x: 1800, y: 300 }),
    { x: 900, y: 270, width: 1000, height: 700 }, "90% across, 30 DIP down");
  // A grab below the restored window's height is kept inside it.
  const low = { cursor: { x: 100, y: 900 }, bounds: { x: 0, y: 0, width: 2000, height: 1300 } };
  assert.equal(restoredUnderCursor(low, { x: 0, y: 0, width: 800, height: 600 }, { x: 100, y: 900 }).y, 301);
});

test("the outline is the work area inset, never inverted on a tiny area", () => {
  assert.deepEqual(snapPreviewBounds({ x: 0, y: 40, width: 1920, height: 1040 }), { x: 8, y: 48, width: 1904, height: 1024 });
  const tiny = snapPreviewBounds({ x: 0, y: 0, width: 20, height: 12 });
  assert.ok(tiny.width > 0 && tiny.height > 0);
});

test("a floating drag never prevents Windows' move; a screen-filling one takes it over after the threshold", () => {
  const floating = new CaptionDrag({ cursor: { x: 10, y: 10 }, bounds: { x: 0, y: 0, width: 800, height: 600 }, filled: false, restore: { x: 0, y: 0, width: 800, height: 600 } });
  assert.deepEqual(floating.move({ x: 12, y: 10 }), { prevent: false });
  assert.deepEqual(floating.move({ x: 300, y: 10 }), { prevent: false });
  assert.equal(floating.hasMoved, true);
  assert.equal(floating.wasRestored, false);
  const filled = new CaptionDrag({ cursor: { x: 960, y: 10 }, bounds: { x: 0, y: 0, width: 1920, height: 1040 }, filled: true, restore: { x: 100, y: 100, width: 960, height: 600 } });
  assert.deepEqual(filled.move({ x: 963, y: 13 }), { prevent: true });
  assert.equal(filled.previews({ x: 963, y: 0 }, screenBounds, true), false, "no outline before a real drag");
  assert.deepEqual(filled.move({ x: 960, y: 100 }), { prevent: true, bounds: { x: 480, y: 90, width: 960, height: 600 } });
  assert.equal(filled.wasRestored, true);
  assert.deepEqual(filled.drop({ x: 960, y: 0 }, screenBounds, { x: 480, y: -10, width: 960, height: 600 }, true),
    { maximize: true, restore: { x: 100, y: 100, width: 960, height: 600 } }, "dragged down and back up: maximized again");
});

test("Windows' Snap windows switch is read from reg.exe output; unreadable counts as on", () => {
  const output = value => `\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    WindowArrangementActive    REG_SZ    ${value}\r\n\r\n`;
  assert.equal(snapEnabledFromRegQuery(output("0")), false);
  assert.equal(snapEnabledFromRegQuery(output("1")), true);
  assert.equal(snapEnabledFromRegQuery(""), true);
  assert.equal(snapEnabledFromRegQuery("ERROR: The system was unable to find the specified registry key or value."), true);
});
