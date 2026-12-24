import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";
import { defaultDesktopPreferences, type DesktopPreferenceService } from "../desktopPreferences";

export interface DesktopPreferencesIpcDeps {
  getMainWindow(): BrowserWindow | null;
  desktopPreferences: Pick<DesktopPreferenceService, "get" | "update">;
  syncWindowFit(): void;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
  writeLog(level: string, message: string): void;
}

/** desktop-preferences:* and the older window:always-on-top; only the main window's top frame may read or change them. */
export function registerDesktopPreferencesIpc({ getMainWindow, desktopPreferences, syncWindowFit, sendToMainWindow, writeLog }: DesktopPreferencesIpcDeps) {
  const trustedPreferencesSender = (event: Electron.IpcMainInvokeEvent | IpcMainEvent) => {
    const mainWindow = getMainWindow();
    return Boolean(
      mainWindow && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame
    );
  };
  const publishDesktopPreferences = () => {
    sendToMainWindow("desktop-preferences:changed", desktopPreferences.get().preferences);
  };
  ipcMain.handle("desktop-preferences:get", event => trustedPreferencesSender(event)
    ? desktopPreferences.get()
    : { ok: false, preferences: { ...defaultDesktopPreferences }, error: "不允许访问桌面设置" });
  ipcMain.handle("desktop-preferences:update", (event, patch: unknown) => {
    if (!trustedPreferencesSender(event))
      return { ok: false, preferences: { ...defaultDesktopPreferences }, error: "不允许更改桌面设置" };
    const previousScale = desktopPreferences.get().preferences.uiScale;
    const result = desktopPreferences.update(patch);
    publishDesktopPreferences();
    if (result.preferences.uiScale !== previousScale) syncWindowFit();
    return result;
  });
  ipcMain.on("window:always-on-top", (event, enabled: unknown) => {
    if (!trustedPreferencesSender(event)) return;
    const result = desktopPreferences.update({ alwaysOnTop: enabled });
    if (!result.ok) writeLog("SETTINGS", result.error || "Always-on-top update failed");
    publishDesktopPreferences();
  });
}
