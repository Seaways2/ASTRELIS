import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { AudioConverter, isConvertFormat, type ConvertFormat } from "../library/media/AudioConverter";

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

/** The most files one "Convert to" may name (a whole long playlist). */
export const CONVERT_MAX_ITEMS = 10000;

const validDuration = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e6 ? value : undefined;

/** Checks every requested file, eight at a time; the same file named twice is converted once. */
async function authoriseAll(items: readonly unknown[], authorisedAudio: AudioConvertIpcDeps["authorisedAudio"]) {
  const accepted: { source: string; duration?: number }[] = [];
  const rejected: { source: string; error: string }[] = [];
  const seen = new Set<string>();
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const item = items[index] as { path?: unknown; duration?: unknown } | null;
      const input = item && typeof item === "object" ? item.path : undefined;
      try {
        const source = await authorisedAudio(input);
        const key = path.normalize(source).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        accepted[index] = { source, duration: validDuration(item?.duration) };
      } catch (error) {
        rejected.push({ source: typeof input === "string" ? input.slice(0, 1024) : "", error: error instanceof Error ? error.message : String(error) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, worker));
  // Playlist order, whichever check finished first.
  return { accepted: accepted.filter(Boolean), rejected };
}

/** Playlist "Convert to …": picks the output folder, queues the files, reports progress as convert:state. */
export function registerAudioConvertIpc({ getMainWindow, trusted, authorisedAudio, ffmpeg, log }: AudioConvertIpcDeps) {
  let lastFolder: string | undefined;
  let starting = false;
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
  // items: [{ path, duration? }] in playlist order; one output folder for all of them.
  ipcMain.handle("convert:start", async (event, items: unknown, format: unknown, title: unknown) => {
    if (!trusted(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    if (!isConvertFormat(format)) return { ok: false, error: "CONVERT_FORMAT" };
    if (!Array.isArray(items) || !items.length || items.length > CONVERT_MAX_ITEMS) return { ok: false, error: "CONVERT_ITEMS" };
    // One start at a time (the renderer waits too): two would queue the same files twice.
    if (starting) return { ok: false, error: "CONVERT_BUSY" };
    starting = true;
    try { return await start(items, format, title); }
    finally { starting = false; }
  });
  const start = async (items: unknown[], format: ConvertFormat, title: unknown) => {
    const { accepted, rejected } = await authoriseAll(items, authorisedAudio);
    if (!accepted.length) return { ok: false, error: rejected[0]?.error || "CONVERT_ITEMS" };
    const window = getMainWindow();
    if (!window || window.isDestroyed()) return { ok: false, error: "NO_WINDOW" };
    const picked = await dialog.showOpenDialog(window, {
      title: typeof title === "string" && title.length <= 120 ? title : undefined,
      defaultPath: lastFolder ?? path.dirname(accepted[0].source),
      properties: ["openDirectory", "createDirectory"]
    });
    const folder = picked.filePaths[0];
    if (picked.canceled || !folder || !path.isAbsolute(folder)) return { ok: false, canceled: true };
    lastFolder = folder;
    converter.enqueueMany(accepted.map(({ source, duration }) => ({ source, folder, format, duration })), rejected);
    return { ok: true, queued: accepted.length, rejected: rejected.length };
  };
  ipcMain.handle("convert:cancel", event => { if (trusted(event)) converter.cancelAll(); });
  ipcMain.handle("convert:state", event => trusted(event) ? converter.state() : undefined);
  ipcMain.handle("convert:reveal", event => {
    const output = converter.lastOutput;
    if (trusted(event) && output) shell.showItemInFolder(output);
  });
  app.on("will-quit", () => converter.cancelAll());
  return converter;
}
