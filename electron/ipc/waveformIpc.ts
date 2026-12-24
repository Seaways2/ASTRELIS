import { ipcMain, type BrowserWindow } from "electron";
import path from "node:path";
import { AUDIO_EXTENSIONS } from "../externalOpenPaths";
import type { LocalWaveformService } from "../library/media/LocalWaveformService";
import { parseAbsolutePath } from "../library/validation/LibraryIpcValidator";
import type { LocalMediaAccessPolicy } from "../security/ElectronSecurity";

export interface WaveformIpcDeps {
  getMainWindow(): BrowserWindow | null;
  getLocalMediaAccess(): Pick<LocalMediaAccessPolicy, "isAllowedAsync"> | undefined;
  localWaveformService: Pick<LocalWaveformService, "request" | "cancel">;
}

/** library:waveform — the peaks the seek bar draws, for authorised local audio only. */
export function registerWaveformIpc({ getMainWindow, getLocalMediaAccess, localWaveformService }: WaveformIpcDeps) {
  ipcMain.handle("library:waveform", async (event, input: unknown, requestId?: unknown) => {
    try {
      const sourcePath = parseAbsolutePath(input, "waveform source");
      if (event.sender !== getMainWindow()?.webContents || !AUDIO_EXTENSIONS.has(path.extname(sourcePath).toLowerCase())
        || !(await getLocalMediaAccess()?.isAllowedAsync(sourcePath))) return { ok: false, error: "波形源文件未授权" };
      if (requestId !== undefined && (typeof requestId !== "string" || !requestId || requestId.length > 200))
        return { ok: false, error: "波形请求标识无效" };
      return await localWaveformService.request(sourcePath, requestId as string | undefined);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "波形生成失败" };
    }
  });
  ipcMain.on("library:waveform-cancel", (event, input: unknown, requestId?: unknown) => {
    if (event.sender !== getMainWindow()?.webContents) return;
    if (requestId !== undefined && (typeof requestId !== "string" || !requestId || requestId.length > 200)) return;
    try { localWaveformService.cancel(parseAbsolutePath(input, "waveform source"), requestId as string | undefined); }
    catch { /* Ignore an obsolete or malformed cancellation. */ }
  });
}
