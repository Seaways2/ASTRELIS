import { app, Menu, nativeImage, Tray, type BrowserWindow } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export interface AppTrayDeps {
  getMainWindow(): BrowserWindow | null;
  showMainWindow(): void;
  /** Leaves the app for good; closing the window only hides it here. */
  quit(): void;
  writeLog(level: string, message: string): void;
}

/**
 * The window icon. From source, the full art (build/icon.png); packaged, none of
 * these exists, so the window takes the exe's own icon: the ICO, whose small
 * sizes (16-48 px) are the simplified art (2.18.46).
 */
export function resolveAppIconPath() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "build", "icon.png")]
    : [path.join(__dirname, "../build/icon.png"), path.join(app.getAppPath(), "build", "icon.png")];
  return candidates.find(candidate => fs.existsSync(candidate)) || "";
}

/** The tray icon: the simplified small art at 64 px (build/tray-icon.png), which stays clear at 16-36 px. */
function resolveTrayIconPath() {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "tray-icon.png")]
    : [path.join(__dirname, "../build/tray-icon.png"), path.join(app.getAppPath(), "build", "tray-icon.png")];
  return candidates.find(candidate => fs.existsSync(candidate)) || resolveAppIconPath();
}

/** The notification-area icon, and the app's name in the interface language: on the window, the tray and the installed shortcuts. */
export function createAppTray({ getMainWindow, showMainWindow, quit, writeLog }: AppTrayDeps) {
  let tray: Tray | null = null;
  let displayLanguage = "en-US";
  let installNameUpdate: Promise<void> = Promise.resolve();
  let lastInstallLanguage = "";
  function updateInstallDisplayName(language: string) {
    if (!app.isPackaged || process.platform !== "win32" || lastInstallLanguage === language) return;
    lastInstallLanguage = language;
    installNameUpdate = installNameUpdate.then(async () => {
      try {
        await promisify(execFile)(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.resourcesPath, "localize-install.ps1"), "-Executable", process.execPath, "-Language", language],
          { windowsHide: true, timeout: 15000 });
      } catch (error) {
        lastInstallLanguage = "";
        writeLog("WINDOW", "Install display-name update failed: " + String(error));
      }
    });
  }
  const displayName = () => displayLanguage === "zh-CN" ? "星律" : displayLanguage === "ja-JP" ? "アストレリス" : "ASTRELIS";
  function refreshDisplayName() {
    getMainWindow()?.setTitle(displayName());
    if (!tray) return;
    tray.setToolTip(displayName());
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: (displayLanguage === "zh-CN" ? "显示 " : displayLanguage === "ja-JP" ? "表示 " : "Show ") + displayName(), click: showMainWindow },
      { type: "separator" },
      { label: displayLanguage === "zh-CN" ? "完全退出" : displayLanguage === "ja-JP" ? "終了" : "Quit", click: quit }
    ]));
  }
  async function createTray() {
    if (tray) return;
    try {
      const iconPath = resolveTrayIconPath();
      let trayIcon = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
      if (trayIcon.isEmpty()) {
        writeLog("INFO", `Tray icon asset unavailable at ${iconPath || "all configured paths"}; using executable icon fallback`);
        trayIcon = await app.getFileIcon(process.execPath, { size: "small" });
      }
      if (trayIcon.isEmpty()) throw new Error("TRAY_ICON_UNAVAILABLE");
      tray = new Tray(trayIcon.resize({ width: 32, height: 32, quality: "best" }));
      refreshDisplayName();
      tray.on("click", showMainWindow);
      tray.on("double-click", showMainWindow);
      writeLog("INFO", `Tray ready: ${iconPath || "executable fallback"}`);
    } catch (error) {
      tray = null;
      writeLog("ERROR", `Tray creation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    create: createTray,
    active: () => Boolean(tray && !tray.isDestroyed()),
    language: () => displayLanguage,
    setLanguage(language: string) {
      displayLanguage = language;
      refreshDisplayName();
      updateInstallDisplayName(language);
    },
    dispose() {
      tray?.destroy();
      tray = null;
    }
  };
}
