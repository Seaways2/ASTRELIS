// The decisions behind drag-to-edge snapping and drag-away restore
// (electron/windowDragSnap.ts); the window wiring is in window-startup.test.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { CaptionDrag, restoredUnderCursor, snapPreviewBounds, snapEnabledFromRegQuery, snapTargetAt } = require("../../dist-electron/windowDragSnap");

const left = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const right = { bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
const above = { bounds: { x: 0, y: -1080, width: 1920, height: 1080 }, workArea: { x: 0, y: -1080, width: 1920, height: 1040 } };
const kind = (cursor, display, displays) => snapTargetAt(cursor, display, displays)?.kind ?? null;

test("the top edge maximizes, the side edges fill that half of the work area", () => {
  assert.deepEqual(snapTargetAt({ x: 900, y: 0 }, left, [left]), { kind: "maximize", bounds: left.workArea });
  assert.equal(kind({ x: 900, y: 2 }, left, [left]), "maximize");
  assert.equal(kind({ x: 900, y: 3 }, left, [left]), null);
  assert.deepEqual(snapTargetAt({ x: 0, y: 500 }, left, [left]), { kind: "left", bounds: { x: 0, y: 0, width: 960, height: 1040 } });
  assert.deepEqual(snapTargetAt({ x: 1919, y: 500 }, left, [left]), { kind: "right", bounds: { x: 960, y: 0, width: 960, height: 1040 } });
  assert.equal(kind({ x: 1917, y: 500 }, left, [left]), "right");
  assert.equal(kind({ x: 1916, y: 500 }, left, [left]), null);
  assert.equal(kind({ x: 0, y: 0 }, left, [left]), "left", "a side wins in the corner");
  // An odd width: the right half takes the extra DIP.
  const odd = { bounds: { x: 0, y: 0, width: 1367, height: 768 }, workArea: { x: 0, y: 0, width: 1367, height: 728 } };
  assert.deepEqual(snapTargetAt({ x: 1366, y: 300 }, odd, [odd]).bounds, { x: 683, y: 0, width: 684, height: 728 });
});

test("an edge shared with another display is only passed through, as in Windows", () => {
  const side = [left, right];
  assert.equal(kind({ x: 1919, y: 500 }, left, side), null, "right edge of the left screen");
  assert.equal(kind({ x: 1920, y: 500 }, right, side), null, "left edge of the right screen");
  assert.equal(kind({ x: 0, y: 500 }, left, side), "left");
  assert.equal(kind({ x: 4479, y: 500 }, right, side), "right");
  // The right screen is taller: beside its lower part nothing lies to the left.
  assert.equal(kind({ x: 1920, y: 1200 }, right, side), "left");
  const stacked = [left, above];
  assert.equal(kind({ x: 900, y: 0 }, left, stacked), null, "a screen above");
  assert.equal(kind({ x: 900, y: -1080 }, above, stacked), "maximize");
});

test("no halves narrower than the window's minimum width", () => {
  const narrow = { bounds: { x: 0, y: 0, width: 1200, height: 800 }, workArea: { x: 0, y: 0, width: 1200, height: 760 } };
  assert.equal(kind({ x: 0, y: 300 }, narrow, [narrow]), null);
  assert.equal(kind({ x: 1199, y: 300 }, narrow, [narrow]), null);
  assert.equal(kind({ x: 600, y: 0 }, narrow, [narrow]), "maximize");
});

test("the restored window keeps the cursor on the same spot of a smaller titlebar", () => {
  const start = { cursor: { x: 1800, y: 30 }, bounds: { x: 0, y: 0, width: 2000, height: 1300 } };
  assert.deepEqual(restoredUnderCursor(start, { x: 300, y: 200, width: 1000, height: 700 }, { x: 1800, y: 300 }),
    { x: 900, y: 270, width: 1000, height: 700 }, "90% across, 30 DIP down");
  // A grab below the restored window's height is kept inside it.
  const low = { cursor: { x: 100, y: 900 }, bounds: { x: 0, y: 0, width: 2000, height: 1300 } };
  assert.equal(restoredUnderCursor(low, { x: 0, y: 0, width: 800, height: 600 }, { x: 100, y: 900 }).y, 301);
});

test("the outline is the target inset, never inverted on a tiny area", () => {
  assert.deepEqual(snapPreviewBounds({ x: 0, y: 40, width: 1920, height: 1040 }), { x: 8, y: 48, width: 1904, height: 1024 });
  const tiny = snapPreviewBounds({ x: 0, y: 0, width: 20, height: 12 });
  assert.ok(tiny.width > 0 && tiny.height > 0);
});

test("a floating drag never prevents Windows' move; a maximized or snapped one takes it over after the threshold", () => {
  const floating = new CaptionDrag({ cursor: { x: 10, y: 10 }, bounds: { x: 0, y: 0, width: 800, height: 600 }, detaches: false, restore: { x: 0, y: 0, width: 800, height: 600 } });
  assert.deepEqual(floating.move({ x: 12, y: 10 }), { prevent: false });
  assert.deepEqual(floating.move({ x: 300, y: 10 }), { prevent: false });
  assert.equal(floating.hasMoved, true);
  assert.equal(floating.wasRestored, false);
  const filled = new CaptionDrag({ cursor: { x: 960, y: 10 }, bounds: { x: 0, y: 0, width: 1920, height: 1040 }, detaches: true, restore: { x: 100, y: 100, width: 960, height: 600 } });
  const top = snapTargetAt({ x: 963, y: 0 }, left, [left]);
  assert.deepEqual(filled.move({ x: 963, y: 13 }), { prevent: true });
  assert.equal(filled.snaps(top, true), false, "no outline before a real drag");
  assert.deepEqual(filled.move({ x: 960, y: 100 }), { prevent: true, bounds: { x: 480, y: 90, width: 960, height: 600 } });
  assert.equal(filled.wasRestored, true);
  assert.equal(filled.snaps(top, false), false, "nothing with Windows' snapping off");
  assert.deepEqual(filled.drop(top, { x: 480, y: -10, width: 960, height: 600 }, true),
    { target: top, restore: { x: 480, y: 0, width: 960, height: 600 } }, "dragged down and back up: maximized again, restoring to the drop spot on screen");
  const side = snapTargetAt({ x: 0, y: 500 }, left, [left]);
  assert.deepEqual(filled.drop(side, { x: -480, y: 400, width: 960, height: 600 }, true).restore,
    { x: 100, y: 100, width: 960, height: 600 }, "a half keeps the size from before the maximize");
  assert.deepEqual(filled.drop(null, { x: 480, y: 300, width: 960, height: 600 }, true).target, null);
});

test("Windows' Snap windows switch is read from reg.exe output; unreadable counts as on", () => {
  const output = value => `\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    WindowArrangementActive    REG_SZ    ${value}\r\n\r\n`;
  assert.equal(snapEnabledFromRegQuery(output("0")), false);
  assert.equal(snapEnabledFromRegQuery(output("1")), true);
  assert.equal(snapEnabledFromRegQuery(""), true);
  assert.equal(snapEnabledFromRegQuery("ERROR: The system was unable to find the specified registry key or value."), true);
});
