import { app, screen, type BrowserWindow } from "electron";
import { DisplayLogScheduler, describeDisplays, describeGpuDevices, describeGpuFeatureStatus } from "./displayDiagnostics";

export interface DisplayLoggingDeps {
  getMainWindow(): BrowserWindow | null;
  writeLog(level: string, message: string): void;
  /** Settles on the first gpu-info-update; main.ts listens for it before the app is ready. */
  gpuInfoUpdated: Promise<void>;
}

// Scale factor, work area and acceleration mode decide most high-DPI layout
// and performance reports; log them so a field log answers that without a
// debug port.
export function createDisplayLogging({ getMainWindow, writeLog, gpuInfoUpdated }: DisplayLoggingDeps) {
  function logDisplays(reasons: string[]) {
    try {
      const mainWindow = getMainWindow();
      const windowDisplay = mainWindow && !mainWindow.isDestroyed() ? screen.getDisplayMatching(mainWindow.getBounds()).id : undefined;
      for (const line of describeDisplays(screen.getAllDisplays(), screen.getPrimaryDisplay().id, windowDisplay, reasons.join("+"))) writeLog("DISPLAY", line);
    } catch (error) { writeLog("DISPLAY", `display query failed: ${error instanceof Error ? error.message : String(error)}`); }
  }
  function gpuFeatures() {
    try { return describeGpuFeatureStatus(app.getGPUFeatureStatus()); }
    catch (error) { return `features unavailable (${error instanceof Error ? error.message : String(error)})`; }
  }
  // Feature status is synchronous and cheap, so every display change re-logs it:
  // a mid-session drop to software compositing shows up next to the change.
  function logDisplayChange(reasons: string[]) {
    logDisplays(reasons);
    writeLog("GPU", `${reasons.join("+")} ${gpuFeatures()}`);
  }
  const displayLog = new DisplayLogScheduler(logDisplayChange, 500);
  // A GPU process crash (driver TDR) can leave Chromium on software compositing
  // for the rest of the session; record it and the status once it relaunches.
  let gpuRelaunchPending = false;
  app.on("child-process-gone", (_event, details) => {
    if (details.type !== "GPU") return;
    writeLog("GPU", `process gone reason=${details.reason} exit=${details.exitCode}`);
    if (gpuRelaunchPending) return;
    gpuRelaunchPending = true;
    app.once("gpu-info-update", () => { gpuRelaunchPending = false; writeLog("GPU", `after relaunch ${gpuFeatures()}`); });
  });
  let gpuLogRequested = false;
  /** Writes one GPU device line per launch; never awaited, so a slow GPU process cannot hold startup back. */
  function logGpu() {
    if (gpuLogRequested) return;
    gpuLogRequested = true;
    let fallback: NodeJS.Timeout | undefined;
    // Some GPU-disabled setups never emit gpu-info-update; still log something.
    void Promise.race([gpuInfoUpdated, new Promise<void>(resolve => { fallback = setTimeout(resolve, 5000); })])
      .then(() => { clearTimeout(fallback); return app.getGPUInfo("basic"); })
      .then(
        info => writeLog("GPU", `${describeGpuDevices(info)}; ${gpuFeatures()}`),
        error => writeLog("GPU", `info unavailable (${error instanceof Error ? error.message : String(error)}); ${gpuFeatures()}`)
      );
  }
  return {
    logDisplays, logGpu,
    /** Logs the displays once changes have settled. */
    schedule: (reason: string) => displayLog.schedule(reason),
    dispose: () => displayLog.dispose()
  };
}
