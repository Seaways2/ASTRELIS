import path from "node:path";
import { ipcMain, type BrowserWindow } from "electron";
import { AUDIO_EXTENSIONS } from "../externalOpenPaths";
import { readLocalLyrics } from "../library/media/localLyrics";
import type { MetadataReader } from "../library/media/metadataProtocol";
import { parseAbsolutePath } from "../library/validation/LibraryIpcValidator";
import type { LocalMediaAccessPolicy } from "../security/ElectronSecurity";

export interface LyricsIpcDeps {
  getMainWindow(): BrowserWindow | null;
  getLocalMediaAccess(): LocalMediaAccessPolicy | undefined;
  importMusicMetadata(): Promise<MetadataReader>;
}

/**
 * library:lyrics — synchronised lyrics for a local track: its sidecar .lrc or
 * the lyrics in its tags. Only the main window may ask, only for an audio file
 * the media access policy allows (the same checks as playback and waveforms).
 */
export function registerLyricsIpc({ getMainWindow, getLocalMediaAccess, importMusicMetadata }: LyricsIpcDeps) {
  ipcMain.handle("library:lyrics", async (event, input: unknown) => {
    try {
      if (event.sender !== getMainWindow()?.webContents) return { ok: false, error: "UNTRUSTED_SENDER" };
      const sourcePath = parseAbsolutePath(input, "lyrics source");
      if (!AUDIO_EXTENSIONS.has(path.extname(sourcePath).toLowerCase()) || !(await getLocalMediaAccess()?.isAllowedAsync(sourcePath)))
        return { ok: false, error: "UNAUTHORIZED" };
      const lyrics = await readLocalLyrics(sourcePath, async () =>
        (await (await importMusicMetadata()).parseFile(sourcePath, { duration: false, skipCovers: true })).common.lyrics);
      return { ok: true, lyrics };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "LYRICS_FAILED" };
    }
  });
}
