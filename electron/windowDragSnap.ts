import { execFile } from "node:child_process";
import { fitWindowBounds, type FitBounds } from "./windowFit";

/**
 * Drag to a screen edge to snap: the top edge maximizes, the left and right
 * edges fill that half; drag a maximized or snapped window away to restore it.
 *
 * Windows snaps only windows with a thick frame; this one is transparent and
 * thickFrame:false, and its maximize is Electron's emulation (bounds equal to
 * the work area), so Windows does none of it. A caption drag is still Windows'
 * own move loop (WM_SYSCOMMAND SC_MOVE|HTCAPTION … WM_EXITSIZEMOVE, with
 * WM_MOVING on every step, Electron's "will-move"): this follows that loop.
 * Pure decisions only; captionDragSnap.ts wires the window, the cursor and the preview.
 */

export interface Point { x: number; y: number }
export interface DisplayEdges { bounds: FitBounds; workArea: FitBounds }

/** Cursor within this many DIP of a screen edge drops into a snap. */
export const SNAP_EDGE_DIP = 2;
/** Movement before a maximized or snapped window lets go (SM_CXDRAG is 4 px). */
export const DRAG_RESTORE_THRESHOLD_DIP = 5;
/** The preview is the target rectangle inset by this much, like Windows' own. */
export const SNAP_PREVIEW_INSET_DIP = 8;
/** The main window's minimum width (main.ts syncWindowFit): no half narrower than that. */
export const SNAP_MIN_HALF_WIDTH = 640;

export type SnapKind = "maximize" | "left" | "right";
export interface SnapTarget {
  kind: SnapKind;
  /** The rectangle the window fills: the work area, or its left or right half. */
  bounds: FitBounds;
}

const contains = (area: FitBounds, point: Point) =>
  point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height;

/**
 * What a drop with the cursor here snaps to on `display`, or null. An edge
 * shared with another display is not an edge (the cursor only passes it),
 * as in Windows. A side edge wins over the top edge in the corner.
 */
export function snapTargetAt(cursor: Point, display: DisplayEdges, displays: readonly DisplayEdges[]): SnapTarget | null {
  const { bounds, workArea: area } = display;
  const outer = (beyond: Point) => !displays.some(other => contains(other.bounds, beyond));
  const half = Math.floor(area.width / 2);
  const halves = half >= Math.min(SNAP_MIN_HALF_WIDTH, area.width);
  if (halves && cursor.x <= bounds.x + SNAP_EDGE_DIP && outer({ x: bounds.x - 1, y: cursor.y }))
    return { kind: "left", bounds: { x: area.x, y: area.y, width: half, height: area.height } };
  if (halves && cursor.x >= bounds.x + bounds.width - 1 - SNAP_EDGE_DIP && outer({ x: bounds.x + bounds.width, y: cursor.y }))
    return { kind: "right", bounds: { x: area.x + half, y: area.y, width: area.width - half, height: area.height } };
  if (cursor.y <= bounds.y + SNAP_EDGE_DIP && outer({ x: cursor.x, y: bounds.y - 1 }))
    return { kind: "maximize", bounds: { ...area } };
  return null;
}

export function snapPreviewBounds(target: FitBounds): FitBounds {
  const inset = Math.min(SNAP_PREVIEW_INSET_DIP, Math.floor(target.width / 4), Math.floor(target.height / 4));
  return { x: target.x + inset, y: target.y + inset, width: target.width - inset * 2, height: target.height - inset * 2 };
}

/**
 * Where the restored window goes so the cursor keeps hold of the same place on
 * the titlebar: the same fraction of the width, the same distance from the top
 * (both kept inside the smaller window).
 */
export function restoredUnderCursor(start: { cursor: Point; bounds: FitBounds }, restore: FitBounds, cursor: Point): FitBounds {
  const fraction = start.bounds.width > 0 ? Math.min(1, Math.max(0, (start.cursor.x - start.bounds.x) / start.bounds.width)) : .5;
  const grabX = Math.round(fraction * restore.width);
  const grabY = Math.min(Math.max(0, start.cursor.y - start.bounds.y), Math.max(0, restore.height - 1));
  return { x: Math.round(cursor.x - grabX), y: Math.round(cursor.y - grabY), width: restore.width, height: restore.height };
}

export interface DragStart {
  cursor: Point;
  bounds: FitBounds;
  /**
   * The window fills the screen or a snapped half: once the drag is real it
   * takes the `restore` size under the cursor.
   */
  detaches: boolean;
  /** Floating bounds to restore to: from before the maximize or snap, else where the drag began. */
  restore: FitBounds;
}

export interface MoveDecision {
  /** Stop Windows moving the window this step (Electron's will-move preventDefault). */
  prevent: boolean;
  /** Put the window here instead (dragging a restored window). */
  bounds?: FitBounds;
}

export interface DropDecision {
  /** Snap to this, or stay where dropped. */
  target: SnapTarget | null;
  /** The floating bounds a later restore (or a drag away from the snap) returns to. */
  restore: FitBounds;
}

/** One caption drag, from SC_MOVE to WM_EXITSIZEMOVE. */
export class CaptionDrag {
  private moved = false;
  private restored = false;

  constructor(private readonly start: DragStart) {}

  get hasMoved() { return this.moved; }
  get wasRestored() { return this.restored; }

  /** A WM_MOVING step with the cursor here. */
  move(cursor: Point): MoveDecision {
    if (!this.moved) {
      const dx = Math.abs(cursor.x - this.start.cursor.x), dy = Math.abs(cursor.y - this.start.cursor.y);
      if (dx < DRAG_RESTORE_THRESHOLD_DIP && dy < DRAG_RESTORE_THRESHOLD_DIP)
        // A maximized or snapped window stays put until the drag is real; a floating one moves as Windows says.
        return { prevent: this.start.detaches };
      this.moved = true;
      if (this.start.detaches) this.restored = true;
    }
    if (!this.restored) return { prevent: false };
    // Windows' move loop keeps the rectangle it started with; place the restored window ourselves.
    return { prevent: true, bounds: restoredUnderCursor(this.start, this.start.restore, cursor) };
  }

  /** Whether a drop now would snap to `target` (and the preview shows). */
  snaps(target: SnapTarget | null, snapEnabled: boolean): target is SnapTarget {
    return snapEnabled && this.moved && target !== null;
  }

  /**
   * The loop ended with the cursor over `target` (snapTargetAt). `finalBounds`
   * tells a cancelled drag (Esc puts the window back where it started) from a drop.
   */
  drop(target: SnapTarget | null, finalBounds: FitBounds, snapEnabled: boolean): DropDecision {
    const cancelled = !this.restored && sameBounds(finalBounds, this.start.bounds);
    const snap = !cancelled && this.snaps(target, snapEnabled) ? target : null;
    // Restoring a drop-maximized window returns to where it was let go on that
    // screen (user, 2.19.8), pulled inside the work area: the drop spot itself
    // sits half above the top edge. A half keeps the size from before for a drag away.
    const restore = snap?.kind === "maximize" ? fitWindowBounds(finalBounds, snap.bounds)
      : this.start.detaches ? this.start.restore : this.start.bounds;
    return { target: snap, restore };
  }
}

export function sameBounds(a: FitBounds, b: FitBounds) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * Windows' "Snap windows" switch (Settings → System → Multitasking):
 * HKCU\Control Panel\Desktop\WindowArrangementActive, "0" when off. Anything
 * unreadable counts as on, Windows' default.
 */
export function snapEnabledFromRegQuery(output: string) {
  const match = /WindowArrangementActive\s+REG_\w+\s+(\S+)/i.exec(output);
  return !match || match[1] !== "0";
}

export function readWindowsSnapEnabled(): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(true);
  return new Promise(resolve => {
    execFile("reg", ["query", "HKCU\\Control Panel\\Desktop", "/v", "WindowArrangementActive"],
      { windowsHide: true, timeout: 3000 },
      (error, stdout) => resolve(error ? true : snapEnabledFromRegQuery(String(stdout))));
  });
}
