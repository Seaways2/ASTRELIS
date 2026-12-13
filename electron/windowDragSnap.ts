import { execFile } from "node:child_process";
import type { FitBounds } from "./windowFit";

/**
 * Drag to the top edge to maximize, drag a maximized window down to restore it.
 *
 * Windows snaps only windows with a thick frame; this one is transparent and
 * thickFrame:false, and its maximize is Electron's emulation (bounds equal to
 * the work area), so Windows does neither. A caption drag is still Windows'
 * own move loop (WM_SYSCOMMAND SC_MOVE|HTCAPTION … WM_EXITSIZEMOVE, with
 * WM_MOVING on every step, Electron's "will-move"): this follows that loop.
 * Pure decisions only; main.ts wires the window, the cursor and the preview.
 */

export interface Point { x: number; y: number }

/** Cursor within this many DIP of the display's top edge drops into a maximize. */
export const SNAP_EDGE_DIP = 2;
/** Movement before a maximized window lets go of the screen (SM_CXDRAG is 4 px). */
export const DRAG_RESTORE_THRESHOLD_DIP = 5;
/** The preview is the target work area inset by this much, like Windows' own. */
export const SNAP_PREVIEW_INSET_DIP = 8;

/** The cursor touches the top edge of the display it is on. */
export function touchesTopEdge(cursor: Point, displayBounds: FitBounds) {
  return cursor.y <= displayBounds.y + SNAP_EDGE_DIP;
}

export function snapPreviewBounds(workArea: FitBounds): FitBounds {
  const inset = Math.min(SNAP_PREVIEW_INSET_DIP, Math.floor(workArea.width / 4), Math.floor(workArea.height / 4));
  return { x: workArea.x + inset, y: workArea.y + inset, width: workArea.width - inset * 2, height: workArea.height - inset * 2 };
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
  /** The window filled the screen (maximized, or covering it) when the drag began. */
  filled: boolean;
  /** Floating bounds to restore to: the remembered ones when it filled the screen. */
  restore: FitBounds;
}

export interface MoveDecision {
  /** Stop Windows moving the window this step (Electron's will-move preventDefault). */
  prevent: boolean;
  /** Put the window here instead (dragging a restored window). */
  bounds?: FitBounds;
}

export interface DropDecision {
  maximize: boolean;
  /** The floating bounds a later restore returns to. */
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
        // A screen-filling window stays put until the drag is real; a floating one moves as Windows says.
        return { prevent: this.start.filled };
      this.moved = true;
      if (this.start.filled) this.restored = true;
    }
    if (!this.restored) return { prevent: false };
    // Windows' move loop keeps the full-size rectangle it started with; place the restored window ourselves.
    return { prevent: true, bounds: restoredUnderCursor(this.start, this.start.restore, cursor) };
  }

  /** Whether the preview shows for a cursor here (top edge of `displayBounds`). */
  previews(cursor: Point, displayBounds: FitBounds, snapEnabled: boolean) {
    return snapEnabled && this.moved && touchesTopEdge(cursor, displayBounds);
  }

  /**
   * The loop ended with the cursor here. `finalBounds` tells a cancelled drag
   * (Esc puts the window back where it started) from a drop.
   */
  drop(cursor: Point, displayBounds: FitBounds, finalBounds: FitBounds, snapEnabled: boolean): DropDecision {
    const cancelled = !this.restored && sameBounds(finalBounds, this.start.bounds);
    const maximize = snapEnabled && this.moved && !cancelled && touchesTopEdge(cursor, displayBounds);
    return { maximize, restore: this.start.filled ? this.start.restore : this.start.bounds };
  }
}

function sameBounds(a: FitBounds, b: FitBounds) {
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
