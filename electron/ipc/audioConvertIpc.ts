import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { AudioConverter, isConvertFormat } from "../library/media/AudioConverter";

export interface AudioConvertIpcDeps {
  getMainWindow(): BrowserWindow | null;
  trusted(event: IpcMainInvokeEvent): boolean;
  /** The checked absolute path of a local audio file the player may read; throws otherwise. */
  authorisedAudio(input: unknown): Promise<string>;
  ffmpeg(): string;
  log(message: string): void;
}

function runFfmpeg(executable: string, args: string[], onStdout: (text: string) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new Error("CONVERT_CANCELLED")); return; }
    const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    // Below normal: a conversion must not starve the player's own audio threads.
    try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not fatal */ }
    let stderr = "";
    const stop = () => child.kill();
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8").on("data", (text: string) => onStdout(text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => { stderr = (stderr + text).slice(-8000); });
    child.on("error", error => { signal.removeEventListener("abort", stop); reject(error); });
    child.on("close", code => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) reject(new Error("CONVERT_CANCELLED"));
      else if (code === 0) resolve();
      else reject(new Error(stderr.trim().split(/\r?\n/).slice(-3).join("\n") || `ffmpeg exit ${code}`));
    });
  });
}

function probeSource(executable: string, source: string) {
  return new Promise<string>(resolve => {
    execFile(executable, ["-hide_banner", "-nostdin", "-i", source, "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
      { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 }, (_error, _stdout, stderr) => resolve(String(stderr || "")));
  });
}

/** Playlist "Convert to …": picks the output folder, queues the file, reports progress as convert:state. */
export function registerAudioConvertIpc({ getMainWindow, trusted, authorisedAudio, ffmpeg, log }: AudioConvertIpcDeps) {
  let lastFolder: string | undefined;
  const converter = new AudioConverter({
    ffmpeg,
    run: runFfmpeg,
    probe: source => probeSource(ffmpeg(), source),
    onState: state => {
      const window = getMainWindow();
      if (window && !window.isDestroyed()) window.webContents.send("convert:state", state);
    },
    log
  });
  ipcMain.handle("convert:start", async (event, input: unknown, format: unknown, duration: unknown, title: unknown) => {
    if (!trusted(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    if (!isConvertFormat(format)) return { ok: false, error: "CONVERT_FORMAT" };
    let source: string;
    try { source = await authorisedAudio(input); }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return { ok: false, error: "NO_WINDOW" };
    const picked = await dialog.showOpenDialog(window, {
      title: typeof title === "string" && title.length <= 120 ? title : undefined,
      defaultPath: lastFolder ?? path.dirname(source),
      properties: ["openDirectory", "createDirectory"]
    });
    const folder = picked.filePaths[0];
    if (picked.canceled || !folder || !path.isAbsolute(folder)) return { ok: false, canceled: true };
    lastFolder = folder;
    converter.enqueue({ source, folder, format,
      duration: typeof duration === "number" && Number.isFinite(duration) && duration > 0 && duration < 1e6 ? duration : undefined });
    return { ok: true };
  });
  ipcMain.handle("convert:cancel", event => { if (trusted(event)) converter.cancelAll(); });
  ipcMain.handle("convert:state", event => trusted(event) ? converter.state() : undefined);
  ipcMain.handle("convert:reveal", event => {
    const output = converter.lastOutput;
    if (trusted(event) && output) shell.showItemInFolder(output);
  });
  app.on("will-quit", () => converter.cancelAll());
  return converter;
}
