import { ipcMain, nativeTheme, type BrowserWindow, type IpcMainEvent } from "electron";
import type { DipWindowResize } from "../windowGeometry";
import type { WindowModes } from "../windowModes";
import type { WindowGlass, WindowSurface } from "../windowSurface";

export interface WindowControlsIpcDeps {
  getMainWindow(): BrowserWindow | null;
  windowModes: WindowModes;
  windowSurface: Pick<WindowSurface, "earsRaised" | "setGlass" | "setPawBand">;
  windowResize: Pick<DipWindowResize, "begin" | "update" | "end">;
  toggleMaximize(window: BrowserWindow, source: "button" | "caption"): void;
  /** The floating size the user gave the window; a display change returns to it. */
  rememberNormalSize(size: { width: number; height: number }): void;
  setDisplayLanguage(language: "zh-CN" | "en-US" | "ja-JP"): void;
}

/** window:* — the titlebar buttons, the resize edges, the window modes and how the window is drawn. */
export function registerWindowControlsIpc({
  getMainWindow, windowModes, windowSurface, windowResize, toggleMaximize, rememberNormalSize, setDisplayLanguage
}: WindowControlsIpcDeps) {
  ipcMain.on("window:minimize", () => getMainWindow()?.minimize());
  ipcMain.on("window:maximize", () => {
    const mainWindow = getMainWindow();
    if (mainWindow) toggleMaximize(mainWindow, "button");
  });
  ipcMain.on("window:immersive", (_, enabled: boolean) => windowModes.setImmersive(enabled));
  const trustedWindowSender = (event: IpcMainEvent) => {
    const mainWindow = getMainWindow();
    return Boolean(mainWindow
      && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame);
  };
  ipcMain.on("window:resize-start", (event, edge: string) => {
    const mainWindow = getMainWindow();
    if (!trustedWindowSender(event) || !mainWindow) return;
    // Only the top edge moves away from Windows’ native resize border.
    if (windowModes.immersive || (windowSurface.earsRaised(mainWindow) && ["n", "ne", "nw"].includes(edge))) {
      windowResize.begin(edge);
    }
  });
  ipcMain.on("window:resize-move", event => {
    if (trustedWindowSender(event)) {
      windowResize.update();
      const mainWindow = getMainWindow();
      if(mainWindow&&!windowModes.compact&&!windowModes.immersive&&!mainWindow.isMaximized()) {
        const {width,height}=mainWindow.getBounds();rememberNormalSize({width,height});
      }
    }
  });
  ipcMain.on("window:resize-end", event => {
    if (trustedWindowSender(event)) windowResize.end();
  });
  ipcMain.on("window:close", () => getMainWindow()?.close());
  // Never accept arbitrary window regions from renderer content.
  ipcMain.handle("window:paw-band",(event, fraction: number) => {
    const win=getMainWindow();
    if (!win || win.isDestroyed() || win.webContents !== event.sender || event.senderFrame !== win.webContents.mainFrame) return false;
    return windowSurface.setPawBand(win, fraction);
  });
  ipcMain.on("window:glass", (_, material: WindowGlass) => windowSurface.setGlass(material));
  ipcMain.on("window:display-language", (event, language: unknown) => {
    const mainWindow = getMainWindow();
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return;
    if (language !== "zh-CN" && language !== "en-US" && language !== "ja-JP") return;
    setDisplayLanguage(language);
  });
  ipcMain.on("window:theme", (_, theme: "dark" | "light" | "system") => {
    nativeTheme.themeSource = theme;
  });
  ipcMain.on("window:compact", (_, enabled: boolean) => windowModes.setCompact(enabled));
  ipcMain.on("window:click-through", (_, enabled: boolean) => windowModes.setClickThrough(enabled));
  ipcMain.on("window:click-through-bypass", (_, bypassed: boolean) => windowModes.bypassClickThrough(bypassed));
}
