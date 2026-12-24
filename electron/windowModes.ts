import type { BrowserWindow } from "electron";
import type { DipWindowResize } from "./windowGeometry";
import type { WindowSnapshot, WindowStateMachine } from "./windowStateMachine";

export interface WindowModesDeps {
  getMainWindow(): BrowserWindow | null;
  windowResize: Pick<DipWindowResize, "end">;
  windowState: Pick<WindowStateMachine, "enterMode" | "leaveMode">;
  windowSnapshot(window: BrowserWindow): WindowSnapshot;
  syncWindowFit(clamp?: boolean): void;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
}

/** The main window's compact, immersive and click-through modes, and the topmost state compact mode overrides. */
export class WindowModes {
  private clickThroughActive = false;
  private compactPreviousTop = false;
  private compactActive = false;
  private immersiveActive = false;

  constructor(private readonly deps: WindowModesDeps) {}

  get compact() { return this.compactActive; }
  get immersive() { return this.immersiveActive; }
  get clickThrough() { return this.clickThroughActive; }

  // Every topmost call names "pop-up-menu": Electron's default "floating" level
  // re-inserts the window behind the taskbar on each activation, and Windows
  // then drops WS_EX_TOPMOST whenever the taskbar itself is not topmost.
  setAlwaysOnTop(enabled: boolean) {
    const mainWindow = this.deps.getMainWindow();
    if (this.compactActive) {
      this.compactPreviousTop = enabled;
      mainWindow?.setAlwaysOnTop(true, "pop-up-menu");
    } else mainWindow?.setAlwaysOnTop(enabled, "pop-up-menu");
  }

  setImmersive(enabled: boolean) {
    this.deps.windowResize.end();
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow) return;
    if (enabled && !this.immersiveActive) {
      this.deps.windowState.enterMode("immersive", this.deps.windowSnapshot(mainWindow));
      this.immersiveActive = true;
      mainWindow.setMinimumSize(640, 360);
      this.deps.syncWindowFit();
      return;
    }
    if (!enabled && this.immersiveActive) {
      this.immersiveActive = false;
      mainWindow.setMinimumSize(640, 400);
      // Immersive mode never changes the size itself; a maximize or restore the
      // user made in it stands, so the floating bounds apply only when not maximized.
      const restore = this.deps.windowState.leaveMode("immersive");
      if (restore && !mainWindow.isMaximized()) mainWindow.setBounds(restore.bounds, true);
      this.deps.syncWindowFit(true);
    }
  }

  setCompact(enabled: boolean) {
    this.deps.windowResize.end();
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow) return;
    if (enabled) {
      this.deps.windowState.enterMode("compact", this.deps.windowSnapshot(mainWindow));
      this.compactActive = true;
      this.compactPreviousTop = mainWindow.isAlwaysOnTop();
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      mainWindow.setMinimumSize(380, 110);
      // Resize before disabling manual resizing; Windows can otherwise retain
      // the previous large client bounds on some DPI configurations.
      mainWindow.setSize(420, 124, true);
      mainWindow.setResizable(false);
      mainWindow.setAlwaysOnTop(true, "pop-up-menu");
    } else {
      this.compactActive = false;
      mainWindow.setResizable(true);
      mainWindow.setMinimumSize(640, 400);
      const restore = this.deps.windowState.leaveMode("compact");
      if (restore) {
        // The floating bounds first, so a maximized window restores to them later.
        mainWindow.setBounds(restore.bounds, true);
        if (restore.maximized) mainWindow.maximize();
      }
      mainWindow.setAlwaysOnTop(this.compactPreviousTop, "pop-up-menu");
    }
    this.deps.syncWindowFit(true);
  }

  setClickThrough(enabled: boolean) {
    this.deps.windowResize.end();
    this.clickThroughActive = enabled;
    this.deps.getMainWindow()?.setIgnoreMouseEvents(enabled, { forward: true });
    this.deps.sendToMainWindow("window:click-through-state", enabled);
  }

  /** The unlock button stays clickable while the rest of the window lets clicks through. */
  bypassClickThrough(bypassed: boolean) {
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow || !this.clickThroughActive) return;
    mainWindow.setIgnoreMouseEvents(!bypassed, { forward: true });
  }
}
