import { BrowserWindow, screen } from "electron";
import { CaptionDrag, readWindowsSnapEnabled, sameBounds, snapPreviewBounds, snapTargetAt } from "./windowDragSnap";
import { maximizeToggleRestores, type WindowSnapshot, type WindowStateMachine } from "./windowStateMachine";

export interface CaptionDragSnapDeps {
  getMainWindow(): BrowserWindow | null;
  /** Compact, click-through and fullscreen windows take no part in a drag. */
  isCompact(): boolean;
  isClickThrough(): boolean;
  isInFullscreen(): boolean;
  windowState: Pick<WindowStateMachine, "restoreBounds" | "rememberFloating">;
  windowSnapshot(window: BrowserWindow): WindowSnapshot;
  describeWindow(window: BrowserWindow): string;
  writeLog(level: string, message: string): void;
}

// A static outline: no script, nothing loaded from anywhere.
const SNAP_PREVIEW_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(
  "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">"
  + "<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}"
  // Drawn over the dragged window too: a clear border and only a light tint.
  + "div{box-sizing:border-box;height:100%;border:2px solid rgba(255,255,255,.6);border-radius:8px;background:rgba(150,196,208,.12)}</style><div></div>")}`;

// Drag to the top edge to maximize or to a side to fill that half, drag a
// maximized or snapped window away to restore it (electron/windowDragSnap.ts
// says why Windows does none of it for this window).
export class CaptionDragSnap {
  private captionDrag: CaptionDrag | undefined;
  /** The half the window was last snapped to and the floating bounds from before; a drag away from it restores those. */
  private sideSnap: { bounds: Electron.Rectangle; restore: Electron.Rectangle } | undefined;
  private windowsSnapEnabled = true;
  private snapPreview: BrowserWindow | null = null;
  private snapPreviewShown = false;

  constructor(private readonly deps: CaptionDragSnapDeps) {}

  /** Read again after every drag: the user may have changed the switch meanwhile. */
  refreshWindowsSnapSetting() {
    void readWindowsSnapEnabled().then(enabled => { this.windowsSnapEnabled = enabled; });
  }

  /** The main window is gone, and the drag and the outline with it. */
  windowClosed() {
    this.captionDrag = undefined;
    this.sideSnap = undefined;
    this.snapPreviewShown = false;
    if (this.snapPreview && !this.snapPreview.isDestroyed()) this.snapPreview.destroy();
    this.snapPreview = null;
  }

  private snapPreviewWindow() {
    if (this.snapPreview && !this.snapPreview.isDestroyed()) return this.snapPreview;
    const preview = new BrowserWindow({
      show: false, frame: false, transparent: true, thickFrame: false, hasShadow: false, roundedCorners: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, backgroundColor: "#00000000",
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false }
    });
    preview.setIgnoreMouseEvents(true);
    // Over every window, a topmost main window and fullscreen programs included (see showSnapPreview).
    preview.setAlwaysOnTop(true, "pop-up-menu");
    preview.webContents.on("will-navigate", event => event.preventDefault());
    preview.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void preview.loadURL(SNAP_PREVIEW_PAGE).catch(error => this.deps.writeLog("WINDOW", `snap preview failed to load: ${error instanceof Error ? error.message : String(error)}`));
    this.snapPreview = preview;
    return preview;
  }

  private showSnapPreview(bounds: Electron.Rectangle) {
    const preview = this.snapPreviewWindow();
    preview.setBounds(bounds, false);
    if (this.snapPreviewShown) return;
    // The outline is a topmost click-through overlay drawn over everything,
    // the dragged window included, and the main window's z-order is never
    // touched. 2.19.8 put the outline behind the main window with
    // mainWindow.moveAbove(outline): that inserts after whatever lies above the
    // outline, a hidden outline can sit at the bottom of the z-order, and the
    // main window sank behind a fullscreen program while dragging (user
    // report). moveTop() is no way out either: on Windows it re-sets the
    // window's position and size from DIP values as if they were pixels.
    preview.showInactive();
    this.snapPreviewShown = true;
  }

  private hideSnapPreview() {
    if (this.snapPreviewShown && this.snapPreview && !this.snapPreview.isDestroyed()) this.snapPreview.hide();
    this.snapPreviewShown = false;
  }

  /** A caption drag began (SC_MOVE | HTCAPTION, before Windows' move loop runs). */
  begin(window: BrowserWindow) {
    this.hideSnapPreview();
    this.captionDrag = undefined;
    if (this.deps.isCompact() || this.deps.isClickThrough() || this.deps.isInFullscreen() || window.isFullScreen() || window.isMinimized()) return;
    const snapshot = this.deps.windowSnapshot(window);
    const filled = maximizeToggleRestores(snapshot);
    const snapped = !filled && this.sideSnap && sameBounds(snapshot.bounds, this.sideSnap.bounds) ? this.sideSnap : undefined;
    this.captionDrag = new CaptionDrag({
      cursor: screen.getCursorScreenPoint(), bounds: snapshot.bounds, detaches: filled || Boolean(snapped),
      restore: filled ? this.deps.windowState.restoreBounds(snapshot) : snapped ? snapped.restore : snapshot.bounds
    });
    // Ready before the cursor reaches the edge; never created inside a move step.
    if (this.windowsSnapEnabled) setImmediate(() => { if (this.captionDrag) this.snapPreviewWindow(); });
  }

  /** A WM_MOVING step of the caption drag (Electron's will-move). */
  step(window: BrowserWindow, event: Electron.Event) {
    const drag = this.captionDrag;
    if (!drag) return;
    const cursor = screen.getCursorScreenPoint();
    const decision = drag.move(cursor);
    if (decision.bounds) window.setBounds(decision.bounds, false);
    if (decision.prevent) event.preventDefault();
    const target = snapTargetAt(cursor, screen.getDisplayNearestPoint(cursor), screen.getAllDisplays());
    if (drag.snaps(target, this.windowsSnapEnabled)) this.showSnapPreview(snapPreviewBounds(target.bounds));
    else this.hideSnapPreview();
  }

  /** Windows' move loop ended (WM_EXITSIZEMOVE): snap on a drop at a screen edge. */
  end(window: BrowserWindow) {
    const drag = this.captionDrag;
    this.captionDrag = undefined;
    this.hideSnapPreview();
    if (!drag) return;
    const cursor = screen.getCursorScreenPoint(), finalBounds = window.getBounds();
    const display = screen.getDisplayNearestPoint(cursor);
    const drop = drag.drop(snapTargetAt(cursor, display, screen.getAllDisplays()), finalBounds, this.windowsSnapEnabled);
    if (drag.wasRestored) this.deps.writeLog("WINDOW", `drag restored a maximized or snapped window to ${JSON.stringify(drop.restore)}`);
    this.refreshWindowsSnapSetting();
    const target = drop.target;
    if (!target) return;
    setImmediate(() => {
      if (this.deps.getMainWindow() !== window || window.isDestroyed() || this.deps.isCompact()) return;
      const before = this.deps.describeWindow(window);
      if (target.kind !== "maximize") {
        window.setBounds(target.bounds, false);
        // What Windows applied (its minimum size, DPI rounding) is what a later drag recognizes.
        this.sideSnap = { bounds: window.getBounds(), restore: drop.restore };
        this.deps.writeLog("WINDOW", `drop on the ${target.kind} edge snapped: ${before} -> ${this.deps.describeWindow(window)}`);
        return;
      }
      // Electron maximizes onto the display nearest the window; make that the one under the cursor.
      // drop.restore already lies inside that display's work area.
      if (screen.getDisplayMatching(window.getBounds()).id !== display.id) window.setBounds(drop.restore, false);
      window.maximize();
      // Restoring later returns to the drop spot pulled onto this screen, not Electron's half-off-screen rectangle.
      this.deps.windowState.rememberFloating(drop.restore);
      this.deps.writeLog("WINDOW", `drop on the top edge maximized: ${before} -> ${this.deps.describeWindow(window)}`);
    });
  }
}
