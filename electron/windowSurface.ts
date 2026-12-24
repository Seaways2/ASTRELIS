import { screen, type BrowserWindow } from "electron";
import { applyNativeWindowOutline, setNativeAccentAcrylic, setNativeAccentBlur, restoreNativeTransparency } from "./nativeWindowOutline";
import { attachPawOutline } from "./pawOutline";
import { fillsDisplay } from "./windowFit";

export type WindowGlass = "aero" | "acrylic" | "mica" | "none";

export interface WindowSurfaceDeps {
  getMainWindow(): BrowserWindow | null;
  isImmersive(): boolean;
  isInFullscreen(): boolean;
  writeLog(level: string, message: string): void;
}

/** What Windows draws around and behind the page: the window contour with its paw ears, and the glass material. */
export class WindowSurface {
  private readonly earControllers = new WeakMap<BrowserWindow, ReturnType<typeof attachPawOutline>>();
  private currentWindowGlass: WindowGlass = "mica";

  constructor(private readonly deps: WindowSurfaceDeps) {}

  hasEars(window: BrowserWindow) { return this.earControllers.has(window); }
  earsRaised(window: BrowserWindow) { return this.earControllers.get(window)?.raised(); }

  refreshOutline() {
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed() || process.platform !== "win32") return;
    mainWindow.setHasShadow(false);
    const bounds = mainWindow.getBounds();
    const ears = this.earControllers.get(mainWindow);
    applyNativeWindowOutline(mainWindow, fillsDisplay(bounds, screen.getDisplayMatching(bounds)), ears?.raised());
    // The native outline resets SetWindowRgn on restore and material changes.
    ears?.sync();
  }

  setGlass(material: WindowGlass) {
    this.currentWindowGlass = material;
    const mainWindow = this.deps.getMainWindow();
    if (!mainWindow || process.platform !== "win32") return;
    try {
      this.refreshOutline();
      if (material === "acrylic" || material === "aero") {
        // Desktop Acrylic has a known black flash on maximized frameless
        // Electron windows. Use the Win32 accent materials instead.
        mainWindow.setBackgroundMaterial("none");
        // Electron 45 leaves an opaque backing here that would hide the blur.
        restoreNativeTransparency(mainWindow);
        if (material === "aero") setNativeAccentBlur(mainWindow);
        else setNativeAccentAcrylic(mainWindow, true);
      } else {
        setNativeAccentAcrylic(mainWindow, false);
        mainWindow.setBackgroundMaterial(material);
        if (material === "none") restoreNativeTransparency(mainWindow);
      }
    } catch {
      this.deps.writeLog("WINDOW", `Native glass (${material}) is unavailable; using CSS glass fallback`);
    }
  }

  /** The material resets with the window's size and page; this puts the chosen one back. */
  reapplyGlass() {
    this.setGlass(this.currentWindowGlass);
  }

  setPawBand(win: BrowserWindow, fraction: number) {
    let controller=this.earControllers.get(win);
    if (!controller) {
      controller=attachPawOutline(win,() => this.refreshOutline());
      this.earControllers.set(win,controller);
    }
    return controller(this.currentWindowGlass==="none" && !this.deps.isImmersive() && !this.deps.isInFullscreen() ? fraction : 0);
  }
}
