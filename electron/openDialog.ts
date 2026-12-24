import fs from "node:fs";
import path from "node:path";
import { app, dialog, type BrowserWindow, type OpenDialogOptions, type OpenDialogReturnValue } from "electron";

/** Where the last file or folder was picked: one absolute path, in the profile. */
const folderFile = () => path.join(app.getPath("userData"), "last-open-folder.txt");

async function lastFolder(): Promise<string | undefined> {
  try {
    const folder = (await fs.promises.readFile(folderFile(), "utf8")).trim();
    if (!path.isAbsolute(folder)) return undefined;
    // A folder that is gone would become the proposed file name. One on a
    // network share that does not answer must not hold the dialog back.
    const stats = await Promise.race([fs.promises.stat(folder), new Promise<undefined>(resolve => { setTimeout(resolve, 500); })]);
    return stats?.isDirectory() ? folder : undefined;
  } catch { return undefined; }
}

/**
 * dialog.showOpenDialog that starts where the last pick was made. Windows did
 * that by itself until Electron 43, which opens every dialog without a
 * defaultPath in Downloads.
 */
export async function openDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  const result = await dialog.showOpenDialog(window, { ...options, defaultPath: options.defaultPath ?? await lastFolder() });
  const picked = result.canceled ? undefined : result.filePaths[0];
  // For a folder too its parent: the neighbours are the likely next choice.
  if (picked) await fs.promises.writeFile(folderFile(), path.dirname(picked), "utf8").catch(() => { /* Only a convenience. */ });
  return result;
}
