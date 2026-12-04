import { ipcMain, systemPreferences, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

/** Electron's accent colour ("rrggbbaa") as "#rrggbb"; anything else is null. */
export function normalizeSystemAccent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(hex) ? `#${hex.slice(0, 6).toLowerCase()}` : null;
}

/**
 * The Windows accent colour for the "follow Windows" accent source: read on
 * request and pushed when the user changes it in Windows settings. Only the
 * main window's top frame may ask.
 */
export function registerSystemAccentIpc({ getMainWindow }: { getMainWindow(): BrowserWindow | null }) {
  const trusted = (event: IpcMainInvokeEvent) => {
    const window = getMainWindow();
    return Boolean(window) && event.sender === window!.webContents && event.senderFrame === window!.webContents.mainFrame;
  };
  const read = () => {
    try { return normalizeSystemAccent(systemPreferences.getAccentColor()); } catch { return null; }
  };
  ipcMain.handle("system-accent:get", event => trusted(event) ? read() : null);
  if (process.platform !== "win32") return;
  systemPreferences.on("accent-color-changed", (_event, color: string) => {
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return;
    window.webContents.send("system-accent:changed", normalizeSystemAccent(color) ?? read());
  });
}
