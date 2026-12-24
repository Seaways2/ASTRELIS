import { ipcMain, type BrowserWindow } from "electron";
import type { ExternalOpenQueue } from "../externalOpenQueue";

export interface ExternalOpenIpcDeps {
  getMainWindow(): BrowserWindow | null;
  externalOpens: Pick<ExternalOpenQueue, "rendererReady">;
  writeLog(level: string, message: string): void;
}

/** external-open:* — the page says when it can take files opened from outside, and what became of them. */
export function registerExternalOpenIpc({ getMainWindow, externalOpens, writeLog }: ExternalOpenIpcDeps) {
  ipcMain.handle("external-open:ready", event => {
    if (event.sender === getMainWindow()?.webContents) {
      externalOpens.rendererReady();
    }
    return { ok: true };
  });
  ipcMain.on("external-open:result", (_, opened: number, playing: boolean) => {
    writeLog("INFO", `External open completed: ${Math.max(0, Number(opened) || 0)} audio file(s), playing=${Boolean(playing)}`);
  });
}
