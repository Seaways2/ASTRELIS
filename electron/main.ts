import { centredDefaultBounds, fillsDisplay, fitWindowBounds, isCollapsedCornerBounds, restorableNormalBounds, scaledUiZoom } from "./windowFit";
import { WindowStateMachine, maximizeToggleRestores, type WindowSnapshot } from "./windowStateMachine";
import { CaptionDragSnap } from "./captionDragSnap";
import { WindowModes } from "./windowModes";
import { WindowSurface } from "./windowSurface";
import { FolderVisibility } from "./FolderVisibility";
import { restoreVisibleLibrary } from "./library/migration/RestoreVisibleLibrary";
import { vstStateDirectory } from "./vstProfiles";
import { VideoLibraryProbe } from "./library/media/VideoLibraryProbe";
import { AudioCacheMaintenance } from "./audioCacheMaintenance";
import { videoExtensions } from "./videoPlayer";
import { DipWindowResize } from "./windowGeometry";
import { createOnlineView, youtubeSignedIn, type ViewBounds } from "./onlineView";
import { installedDataPath } from "./installedDataPath";
import { app, BrowserWindow, safeStorage, dialog, globalShortcut, ipcMain, Menu, nativeImage, protocol, screen, session, shell, Tray, utilityProcess, type Display } from "electron";
import { createDisplayLogging } from "./displayLogging";
import { configureNeteaseSession } from "./neteaseApi";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { PcmDiagnostics } from "./pcmDiagnostics";
import { LibraryService } from "./library/LibraryService";
import { WavCodecProbe } from "./library/media/WavCodecProbe";
import { DirectAudioCache } from "./library/media/DirectAudioCache";
import { JsonLibraryRepository } from "./library/repository/JsonLibraryRepository";
import { LibraryScanner } from "./library/scanner/LibraryScanner";
import { cacheArtworkThumbnail } from "./library/media/ArtworkCache";
import { DecodedAudioCache } from "./library/media/DecodedAudioCache";
import { LocalWaveformService } from "./library/media/LocalWaveformService";
import { LibraryMigrator } from "./library/migration/LibraryMigrator";
import { LibraryDerivedIndexCache } from "./library/derived/LibraryDerivedIndexCache";
import { parseAbsolutePath } from "./library/validation/LibraryIpcValidator";
import { LocalMediaAccessPolicy, safeExternalUrl, sameOriginNavigation } from "./security/ElectronSecurity";
import { removeDevelopmentSwitches } from "./security/DevelopmentSwitches";
import { ScannedPluginPolicy } from "./security/PluginPathPolicy";
import { RendererConsoleLog, RendererPlaybackLog, RotatingLogFile, VISUALIZER_CONSOLE_PREFIX } from "./logFile";
import { AuthorizedFileStore } from "./security/AuthorizedFileStore";
import { DesktopMediaKeys, DesktopPreferenceService } from "./desktopPreferences";
import { AUDIO_EXTENSIONS, externalAudioPaths } from "./externalOpenPaths";
import { ExternalOpenQueue } from "./externalOpenQueue";
import { pluginQuarantinePath, pluginScanCachePath } from "./pluginScanService";
import { registerOnlineViewIpc } from "./ipc/onlineViewIpc";
import { registerOnlineSourceIpc } from "./ipc/onlineSourceIpc";
import { registerOnlineRackDemo } from "./online/rackDemo"; // ONLINE-RACK-DEMO
import { createDefaultOnlineRegistry } from "./online/registry";
import { StreamUrlCache } from "./online/streamUrlCache";
import { createYouTubeStreamHost, type YouTubeStreamHost } from "./online/youtube/electronHost";
import { EncryptedSessionFile } from "./online/EncryptedSessionFile";
import { loadKugouApi } from "./online/kugou/loader";
import { validateKugouSession } from "./online/providers/kugou";
import { loadQqApi } from "./online/qq/loader";
import { validateQqSession } from "./online/providers/qq";
import { registerMediaMetadataIpc } from "./ipc/mediaMetadataIpc";
import { registerNativeAudioIpc, type NativeAudio } from "./ipc/nativeAudioIpc";
import { registerVideoIpc, type VideoIpc } from "./ipc/videoIpc";
import { registerVstEngineIpc } from "./ipc/vstEngineIpc";
import { registerVstPluginIpc } from "./ipc/vstPluginIpc";
import { registerWindowControlsIpc } from "./ipc/windowControlsIpc";
import { registerDesktopPreferencesIpc } from "./ipc/desktopPreferencesIpc";
import { registerExternalOpenIpc } from "./ipc/externalOpenIpc";
import { registerAudioCacheIpc } from "./ipc/audioCacheIpc";
import { registerAudioConvertIpc } from "./ipc/audioConvertIpc";
import { registerLibraryIpc } from "./ipc/libraryIpc";
import { registerLyricsIpc } from "./ipc/lyricsIpc";
import { registerAppearanceIpc, customBackgroundDirectory } from "./ipc/appearanceIpc";
import { registerSystemAccentIpc } from "./ipc/systemAccentIpc";
import { registerFileAssociationIpc } from "./ipc/fileAssociationIpc";
import { registerPluginWindowAppearanceIpc } from "./ipc/pluginWindowAppearanceIpc";
import { registerQueueIpc } from "./ipc/queueIpc";
import { registerLiveOutput, type LiveOutputHandle } from "./liveOutput/liveOutputIpc";
import { registerUpdateCheckIpc } from "./ipc/updateCheckIpc";
import { loadSpoutModule, openSpoutPage } from "./liveOutput/spoutPage";
import { QueueStore } from "./queue/QueueStore";
import { registerMediaProtocols } from "./mediaProtocols";
import {
  configureNativePlaybackEngine,
  pcmTransportStats,
  playbackEngineGate,
  pushPluginWindowStyle,
  sendPlaybackCommand
} from "./nativePlaybackEngine";
import { mediaUrl } from "./mediaUrls";
import { MetadataProcess } from "./library/media/MetadataProcess";
import { metadataEnvironment, type MetadataReader } from "./library/media/metadataProtocol";
import { guardIpcSenders } from "./security/ipcSenderGuard";

const execFileAsync = promisify(execFile);
// Audio tags are parsed in a separate process: some damaged files can end the
// process that reads them, and that must not be the app.
const metadataProcess = new MetadataProcess({
  spawn: () => utilityProcess.fork(path.join(__dirname, "library", "media", "metadataWorker.js"), [],
    { serviceName: "ASTRELIS Tag Reader", env: metadataEnvironment() }),
  log: message => writeLog("LIBRARY", message)
});
const importMusicMetadata = async (): Promise<MetadataReader> => metadataProcess;
protocol.registerSchemesAsPrivileged([
  { scheme: "auralis-media", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: "auralis-online", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // Kept so NetEase tracks queued by 2.18 keep playing; served by the auralis-online handler.
  { scheme: "auralis-netease", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

let localMediaAccess: LocalMediaAccessPolicy | undefined;
let authorizedFiles: AuthorizedFileStore | undefined;
let queueStore: QueueStore | undefined;

// An installed build ignores the dev-server URL and the test failpoints. The
// native host and scanner inherit this environment, so this runs first.
if (app.isPackaged) removeDevelopmentSwitches(process.env);

// The source-test build must not share Chromium caches or the single-instance
// lock with an installed production build that may still be running in tray.
if (app.isPackaged) {
  try {
    const profile = installedDataPath(process.execPath);
    app.setPath("userData", profile);
    app.setPath("sessionData", profile);
    app.setPath("logs", path.join(profile, "logs"));
    app.setPath("crashDumps", path.join(profile, "Crashpad"));
  } catch (error) {
    dialog.showErrorBox("ASTRELIS 用户数据目录不可用", String(error));
    app.exit(1);
    throw error;
  }
} else if (process.env.VITE_DEV_SERVER_URL) {
  app.setPath("userData", path.join(app.getPath("appData"), "Auralis Source Test"));
}

function findFfmpeg() {
  const bundled = path.join(process.resourcesPath, "ffmpeg", "ffmpeg.exe");
  if (app.isPackaged && fs.existsSync(bundled)) return bundled;
  const sourceBundled = path.join(app.getAppPath(), "ffmpeg", "ffmpeg.exe");
  if (fs.existsSync(sourceBundled)) return sourceBundled;
  const common = "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe";
  if (fs.existsSync(common)) return common;
  return "ffmpeg";
}

let mainWindow: BrowserWindow | null = null;
/** Set when startup creates the main window; nothing else may create it earlier. */
let mainWindowStartupComplete = false;
let localWaveformService: LocalWaveformService | undefined;
const externalOpens = new ExternalOpenQueue(externalAudioPaths(process.argv), {
  getMainWindow: () => mainWindow, showMainWindow, sendToMainWindow, writeLog,
  authorizeFile: file => localMediaAccess?.authorizeFile(file)
});
const windowResize: DipWindowResize = new DipWindowResize(() => mainWindow, () => screen.getCursorScreenPoint(),
  () => Boolean(mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized()
    && !mainWindow.isMinimized() && !windowInFullscreen && !windowModes.compact && !windowModes.clickThrough
    && (windowModes.immersive || windowSurface.hasEars(mainWindow))));
let youtubeStreamHost: YouTubeStreamHost | undefined;
/** The OBS pages and Spout senders (liveOutput/): off unless the user turned them on. */
let liveOutput: LiveOutputHandle | undefined;

let trayConcealed = false;
let tray: Tray | null = null;
let isQuitting = false;
const desktopMediaKeys = new DesktopMediaKeys(globalShortcut, action => sendToMainWindow("media-key", action));
const desktopPreferences = new DesktopPreferenceService(path.join(app.getPath("userData"), "desktop-preferences.json"), {
  setAlwaysOnTop: enabled => windowModes.setAlwaysOnTop(enabled),
  setMediaKeysEnabled: enabled => desktopMediaKeys.setEnabled(enabled)
});
/** Set in startup; they own the native host's command queue and the video player. */
let nativeAudio: NativeAudio | undefined;
let video: VideoIpc | undefined;
let pcmDiagnostics: PcmDiagnostics | null = null;
let pluginStateFlushStarted = false;
// Plugin paths from a renderer are loaded by the unsandboxed native host only after a scan accepted them.
const pluginPolicy = new ScannedPluginPolicy(pluginScanCachePath, pluginQuarantinePath);
configureNativePlaybackEngine({
  writeLog,
  getPcmDiagnostics: () => pcmDiagnostics,
  onEngineLost: () => nativeAudio?.engineLost()
});

type WindowState = ViewBounds & { maximized: boolean };

let logFile: RotatingLogFile | undefined;
function writeLog(level: string, message: string) {
  try {
    // userData can be redirected during startup, so the file follows it.
    const directory = path.join(app.getPath("userData"), "logs");
    if (logFile?.directory !== directory) logFile = new RotatingLogFile(directory);
    logFile.write(`${new Date().toISOString()} [${level}] ${message}\n`);
  } catch { /* Logging must never crash the player. */ }
}
// The page reports files it cannot play on its console ("[playback] …");
// only those lines reach the log, a few per second at most.
const rendererPlaybackLog = new RendererPlaybackLog(message => writeLog("AUDIO", message));
// The visualizers report what the log cannot otherwise see (they draw in a
// worker): a scene that cannot draw, a lost canvas context, a quality step.
const rendererVisualizerLog = new RendererConsoleLog(VISUALIZER_CONSOLE_PREFIX, "visualizer", message => writeLog("VISUAL", message));

/** Sends to the main window's page unless it is already gone (e.g. while quitting). */
function sendToMainWindow(channel: string, ...args: unknown[]) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send(channel, ...args);
}

function currentOnlineWindowState() {
  const onlineView = online.current();
  const windowAvailable = Boolean(mainWindow && !mainWindow.isDestroyed());
  const onlineViewAvailable = Boolean(onlineView && !onlineView.webContents.isDestroyed());
  return {
    windowAvailable,
    visible: windowAvailable ? mainWindow!.isVisible() : false,
    minimized: windowAvailable ? mainWindow!.isMinimized() : false,
    maximized: windowAvailable ? mainWindow!.isMaximized() : false,
    focused: windowAvailable ? mainWindow!.isFocused() : false,
    mainRendererPid: windowAvailable ? mainWindow!.webContents.getOSProcessId() : 0,
    onlineViewAvailable,
    onlineRendererPid: onlineViewAvailable ? onlineView!.webContents.getOSProcessId() : 0,
    stdinBackpressured: pcmTransportStats().backpressured,
    trayActive: Boolean(tray && !tray.isDestroyed())
  };
}

function windowStatePath() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function libraryIndexPath() {
  return path.join(app.getPath("userData"), "music-library.json");
}

function loadWindowState(): WindowState {
  const fallback = { x: 80, y: 60, width: 1500, height: 940, maximized: false };
  if (!desktopPreferences.get().preferences.rememberWindowState) return fallback;
  try {
    const stored = JSON.parse(fs.readFileSync(windowStatePath(), "utf8")) as Partial<WindowState>;
    const candidate = { ...fallback, ...stored };
    const visible = screen.getAllDisplays().some(({ workArea }) =>
      candidate.x < workArea.x + workArea.width - 80 &&
      candidate.x + candidate.width > workArea.x + 80 &&
      candidate.y < workArea.y + workArea.height - 60 &&
      candidate.y + candidate.height > workArea.y + 60
    );
    return visible ? candidate : fallback;
  } catch {
    return fallback;
  }
}

// Floating, maximized, fullscreen, HTML fullscreen, compact, immersive and tray
// geometry for the main window: what to remember and what to restore.
const windowState = new WindowStateMachine();

function windowSnapshot(window: BrowserWindow): WindowSnapshot {
  const bounds = window.getBounds();
  return {
    bounds, normalBounds: window.getNormalBounds(), display: screen.getDisplayMatching(bounds),
    minimized: window.isMinimized(), maximized: window.isMaximized(), fullScreen: window.isFullScreen(),
    concealed: trayConcealed, compact: windowModes.compact, immersive: windowModes.immersive, htmlFullscreen: windowInFullscreen
  };
}
/**
 * Fullscreen of any kind, HTML fullscreen included (immersive fullscreen, the
 * library preview). Electron emulates it by sizing this transparent window to
 * the display, so isMaximized() and isFullScreen() both read false meanwhile
 * and must not be remembered as the window's state.
 */
let windowInFullscreen = false;

const describeWindow = (window: BrowserWindow) =>
  `maximized=${window.isMaximized()} fullscreen=${window.isFullScreen()} bounds=${JSON.stringify(window.getBounds())}`;

/**
 * Maximize, or restore to real floating bounds (titlebar button and caption
 * double-click). `restores` is decided when the gesture arrived: by the time a
 * caption gesture is handled Windows may already have acted on it (a default
 * SC_RESTORE), and toggling the state read then would undo it. It counts a
 * window that fills the screen without isMaximized() as maximized.
 */
function toggleMaximize(window: BrowserWindow, source: "button" | "caption", restores = maximizeToggleRestores(windowSnapshot(window))) {
  const before = describeWindow(window);
  if (!restores) {
    if (!window.isMaximized()) window.maximize();
  } else {
    const restore = windowState.restoreBounds(windowSnapshot(window));
    if (window.isMaximized()) window.unmaximize();
    // unmaximize() resized to the overwritten rectangle and the window still
    // fills the screen, or Windows restored it to a rectangle of its own.
    window.setBounds(restore, false);
  }
  // Rare user gestures; the before/after pair diagnoses a toggle that changes nothing.
  writeLog("WINDOW", `toggle maximize (${source}): ${before} -> ${describeWindow(window)}`);
}

const windowModes: WindowModes = new WindowModes({ getMainWindow: () => mainWindow, windowResize, windowState, windowSnapshot, syncWindowFit, sendToMainWindow });
const windowSurface = new WindowSurface({
  getMainWindow: () => mainWindow, isImmersive: () => windowModes.immersive, isInFullscreen: () => windowInFullscreen, writeLog
});
const captionDragSnap = new CaptionDragSnap({
  getMainWindow: () => mainWindow, isCompact: () => windowModes.compact, isClickThrough: () => windowModes.clickThrough,
  isInFullscreen: () => windowInFullscreen, windowState, windowSnapshot, describeWindow, writeLog
});

const online = createOnlineView({ getMainWindow: () => mainWindow, sendToMainWindow, writeLog });

// Keep Canvas/WebAudio rendering active while OBS covers or backgrounds the window.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
// On Windows, Chromium's native occlusion tracker may demote a renderer that
// is completely covered by another maximized window. The YouTube PCM bridge
// must keep AudioWorklet and page-to-main packet delivery at foreground cadence.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
// getGPUFeatureStatus is only meaningful after the first gpu-info-update.
// Registered before ready so that event cannot be missed.
const gpuInfoUpdated = new Promise<void>(resolve => app.once("gpu-info-update", () => resolve()));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
if (hasSingleInstanceLock) {
  // Electron delivers second-instance as soon as the app is ready, while the
  // startup below may still be awaiting the library. showMainWindow() leaves
  // window creation to the end of startup; the queued files follow the window.
  app.on("second-instance", (_event, argv, workingDirectory) => {
    externalOpens.queue(externalAudioPaths(argv, workingDirectory));
    showMainWindow();
  });
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    externalOpens.queue(externalAudioPaths([filePath]));
  });
}
process.on("uncaughtException", (error) => writeLog("ERROR", error.stack || error.message));
process.on("unhandledRejection", (reason) => writeLog("REJECTION", String(reason)));

let windowFitTimer: NodeJS.Timeout | undefined;
let preferredNormalSize: {width:number;height:number} | undefined;
function syncWindowFit(clamp = false, restoreSize = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const work = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  if (!windowModes.compact && !windowModes.immersive) {
    mainWindow.setMinimumSize(Math.min(640,work.width),Math.min(400,work.height));
    if(clamp && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) {
      const bounds=mainWindow.getBounds(),fit=fitWindowBounds(restoreSize && preferredNormalSize ? {...bounds,...preferredNormalSize} : bounds,work);
      if(Object.keys(fit).some(key=>fit[key as keyof typeof fit]!==bounds[key as keyof typeof fit]))mainWindow.setBounds(fit,false);
    }
  }
  if(windowFitTimer)clearTimeout(windowFitTimer);
  const target=mainWindow;
  // Chromium can overwrite a zoom applied inside the native resize event.
  // Apply after its viewport resize, including when the reported zoom is unchanged.
  windowFitTimer=setTimeout(()=>{
    windowFitTimer=undefined;
    if(target!==mainWindow||target.isDestroyed())return;
    const [width,height]=target.getContentSize();
    // The appearance page's interface size multiplies the fitted zoom (not in the compact window).
    const zoom=scaledUiZoom(width,height,desktopPreferences.get().preferences.uiScale,windowModes.compact?"compact":windowModes.immersive?"immersive":"normal");
    target.webContents.setZoomFactor(zoom);
    online.setZoomFactor(zoom);
    online.scheduleBoundsResync();
  },80);
}

const displayLog = createDisplayLogging({ getMainWindow: () => mainWindow, writeLog, gpuInfoUpdated });

function createWindow() {
  // Only one main window ever exists; a second one would be orphaned.
  if (mainWindow && !mainWindow.isDestroyed()) return;
  const saved = loadWindowState();
  preferredNormalSize={width:saved.width,height:saved.height};
  const workArea = screen.getDisplayMatching(saved).workArea;
  Object.assign(saved,fitWindowBounds(saved,workArea));
  if (fillsDisplay(saved, { workArea })) {
    // A default or remembered size at least as large as this screen would be
    // clamped to the work area without maximize(): Electron then reports the
    // transparent window maximized with an empty restore rectangle, and the
    // first restore shrinks it into the top-left corner. Open a centred
    // floating window and maximize it for real instead.
    Object.assign(saved, restorableNormalBounds(saved, { workArea }), { maximized: true });
    preferredNormalSize={width:saved.width,height:saved.height};
  } else if (isCollapsedCornerBounds(saved, workArea)) {
    // That shrunken corner window was saved as the floating size by earlier
    // builds; treat it as nothing remembered. The maximized flag is kept.
    Object.assign(saved, centredDefaultBounds(workArea));
    preferredNormalSize={width:saved.width,height:saved.height};
  }
  externalOpens.rendererLoading();
  mainWindow = new BrowserWindow({
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
    minWidth: Math.min(640,workArea.width),
    minHeight: Math.min(400,workArea.height),
    frame: false,
    // Avoid the Windows non-client strip above our custom titlebar.
    thickFrame: false,
    hasShadow: false,
    transparent: true,
    roundedCorners: false,
    backgroundColor: "#00000000",
    icon: resolveAppIconPath() || undefined,
    titleBarStyle: "hidden",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      // FaceDetector for the mosaics' face-aware crop (src/utils/faceFraming.ts). Our own
      // page only, never the online view; on Windows the faces are found on this
      // machine by Windows.Media.FaceAnalysis, nothing is sent anywhere. Chromium 130
      // names the feature "FaceDetector": "ShapeDetection" no longer exposes it
      // (checked in Electron 33.4.11 on 2026-12-05).
      enableBlinkFeatures: "FaceDetector",
      // The first paint already uses the interface size; syncWindowFit refines it after load.
      zoomFactor: scaledUiZoom(saved.width, saved.height, desktopPreferences.get().preferences.uiScale)
    }
  });

  // The constructor option would use the "floating" level; see WindowModes.setAlwaysOnTop.
  if (desktopPreferences.get().preferences.alwaysOnTop) mainWindow.setAlwaysOnTop(true, "pop-up-menu");

  // Chromium's caption double-click reaches this transparent HWND as
  // WM_SYSCOMMAND / (SC_MAXIMIZE | HTCAPTION), not WM_NCLBUTTONDBLCLK; if
  // Windows ever believes the window is zoomed the same gesture arrives as
  // SC_RESTORE | HTCAPTION. Windows cannot maximize a thickFrame:false
  // transparent window itself; route only that caption gesture through
  // Electron's transparent-window API.
  const hookedWindow = mainWindow;
  mainWindow.hookWindowMessage(0x0112, wParam => {
    if (wParam.length < 4) return;
    const command = wParam.readUInt32LE(0);
    // SC_MOVE | HTCAPTION: a titlebar drag is starting (a keyboard move is SC_MOVE alone).
    if (command === 0xF012) {
      captionDragSnap.begin(hookedWindow);
      return;
    }
    if (command !== 0xF032 && command !== 0xF122) {
      // Any other caption-originated command except a drag (SC_MOVE) is logged:
      // it shows what a double-click turned into when it did not toggle.
      if ((command & 0xF) === 2 && (command & 0xFFF0) !== 0xF010)
        writeLog("WINDOW", `caption command 0x${command.toString(16)} not handled`);
      return;
    }
    // Read before Windows' own handling of the command runs.
    const restores = maximizeToggleRestores(windowSnapshot(hookedWindow));
    setImmediate(() => {
      if (mainWindow !== hookedWindow || hookedWindow.isDestroyed()) return;
      if (windowModes.compact) {
        writeLog("WINDOW", `caption double-click 0x${command.toString(16)} ignored in compact mode`);
        return;
      }
      toggleMaximize(hookedWindow, "caption", restores);
    });
  });
  // The caption drag's move steps and its end (WM_EXITSIZEMOVE).
  mainWindow.on("will-move", event => captionDragSnap.step(hookedWindow, event));
  mainWindow.hookWindowMessage(0x0232, () => captionDragSnap.end(hookedWindow));
  mainWindow.on("closed", () => captionDragSnap.windowClosed());
  captionDragSnap.refreshWindowsSnapSetting();

  // A cancelled pointer gesture must never survive focus, mode or renderer changes.
  mainWindow.on("blur", () => windowResize.end());
  mainWindow.on("minimize", () => windowResize.end());
  mainWindow.on("close", () => windowResize.end());
  mainWindow.on("closed", () => windowResize.end());
  mainWindow.webContents.on("did-start-loading", () => windowResize.end());
  mainWindow.webContents.on("render-process-gone", () => windowResize.end());
  mainWindow.webContents.on("console-message", (_event, _level, message) => {
    if (!rendererPlaybackLog.accept(message)) rendererVisualizerLog.accept(message);
  });
  windowSurface.refreshOutline();
  // DWM rounds the floating window; a screen-filling window must be square.
  const syncWindowOutline = () => {
    try { windowSurface.refreshOutline(); }
    catch (error) { writeLog("WINDOW", `Window outline update failed: ${error instanceof Error ? error.message : String(error)}`); }
  };
  // The window events come before Electron resizes the window to the display,
  // so the flag is set when that resize is observed and saved; the page events
  // cover HTML fullscreen if they arrive separately.
  windowInFullscreen = false;
  mainWindow.on("enter-full-screen", () => { windowInFullscreen = true; });
  mainWindow.on("leave-full-screen", () => { windowInFullscreen = false; });
  mainWindow.on("enter-full-screen", syncWindowOutline);
  mainWindow.on("leave-full-screen", syncWindowOutline);
  mainWindow.webContents.on("enter-html-full-screen", () => { windowInFullscreen = true; });
  mainWindow.webContents.on("leave-html-full-screen", () => { windowInFullscreen = false; });
  mainWindow.on("restore", syncWindowOutline);

  // An installed build always loads its own page; see removeDevelopmentSwitches.
  const devUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
  const productionUrl = pathToFileURL(path.join(__dirname, "../dist/index.html")).toString();
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (safeExternalUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = devUrl ? sameOriginNavigation(url, devUrl) : url === productionUrl;
    if (allowed) return;
    event.preventDefault();
    if (safeExternalUrl(url)) void shell.openExternal(url);
  });
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  windowState.reset(windowSnapshot(mainWindow));
  windowState.observe(windowSnapshot(mainWindow));
  if (saved.maximized) {
    mainWindow.maximize();
    // The state listeners below are not attached yet; record the maximized start.
    windowState.observe(windowSnapshot(mainWindow));
  }
  let saveTimer: NodeJS.Timeout | undefined;
  const saveWindowState = () => {
    if (!mainWindow) return;
    if (trayConcealed) return;
    if (saveTimer) clearTimeout(saveTimer);
    if (!desktopPreferences.get().preferences.rememberWindowState) return;
    saveTimer = setTimeout(() => {
      if (!mainWindow || !desktopPreferences.get().preferences.rememberWindowState) return;
      fs.writeFileSync(windowStatePath(), JSON.stringify(windowState.persisted(windowSnapshot(mainWindow))));
    }, 180);
  };
  const refreshMaximizedAppearance = (maximized: boolean) => {
    sendToMainWindow("window:maximized-state", maximized);
    windowSurface.reapplyGlass();
  };
  // Electron fires no maximize/unmaximize event when the emulated state changes
  // through setBounds (restoring overwritten bounds, a manual resize or snap),
  // and HTML fullscreen (library preview) reports neither state, so the
  // square/rounded contour and the titlebar icon follow the real size.
  const observeWindow = () => {
    if (!mainWindow) return;
    const { filling, changed } = windowState.observe(windowSnapshot(mainWindow));
    if (!changed) return;
    syncWindowOutline();
    refreshMaximizedAppearance(filling);
  };
  const maximizedChanged = (maximized: boolean) => {
    windowResize.end();
    syncWindowOutline();
    saveWindowState();
    refreshMaximizedAppearance(maximized);
    online.scheduleBoundsResync();
    if (mainWindow) windowState.observe(windowSnapshot(mainWindow));
  };
  mainWindow.on("maximize", () => maximizedChanged(true));
  mainWindow.on("unmaximize", () => maximizedChanged(false));
  mainWindow.on("resize", () => {
    observeWindow();
    syncWindowFit();
    saveWindowState();
    online.scheduleBoundsResync();
  });
  // Restoring from the taskbar need not resize or move the window; record the
  // state it is shown in again (minimizing saved it while Electron reported
  // the emulated maximize as false).
  mainWindow.on("restore", () => {
    observeWindow();
    saveWindowState();
  });
  let activeDisplay=screen.getDisplayMatching(mainWindow.getBounds()).id;
  mainWindow.on("move", () => {
    if(!mainWindow)return;
    const id=screen.getDisplayMatching(mainWindow.getBounds()).id;
    const changed=id!==activeDisplay;activeDisplay=id;
    // Crossing a monitor boundary happens during the drag. Clamping here
    // moves the HWND beneath the cursor and makes it stick to the new edge.
    // Only display topology changes (below) are allowed to reposition it.
    if (changed) syncWindowFit();
    observeWindow();
    saveWindowState();
  });
  // Refit on every event as before; the log line is debounced separately.
  // display-added does not refit: Windows also reports the work-area move as
  // display-metrics-changed.
  const displayMetricsChanged = (_event: unknown, display: Display, changed: string[]) => {
    syncWindowFit(true,true);
    displayLog.schedule(`metrics:${changed.join(",")}@${display.id}`);
  };
  const displayRemoved = () => { syncWindowFit(true,true); displayLog.schedule("removed"); };
  const displayAdded = () => displayLog.schedule("added");
  screen.on("display-metrics-changed",displayMetricsChanged);
  screen.on("display-removed",displayRemoved);
  screen.on("display-added",displayAdded);
  mainWindow.on("closed",()=>{
    if(windowFitTimer)clearTimeout(windowFitTimer);
    windowFitTimer=undefined;
    screen.removeListener("display-metrics-changed",displayMetricsChanged);
    screen.removeListener("display-removed",displayRemoved);
    screen.removeListener("display-added",displayAdded);
    displayLog.dispose();
  });
  const emitPresentationState = () => sendToMainWindow("window:presentation-state", {
    minimized: Boolean(mainWindow?.isMinimized()),
    trayConcealed
  });
  mainWindow.on("minimize", emitPresentationState);
  mainWindow.on("restore", emitPresentationState);
  mainWindow.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (desktopPreferences.get().preferences.closeBehavior === "quit") {
      setImmediate(() => app.quit());
      return;
    }
    if (!mainWindow || trayConcealed) return;
    // BrowserWindow.hide() demotes the child YouTube WebContentsView on
    // Windows even with backgroundThrottling disabled. Conceal the UI while
    // keeping the renderer logically visible so tab-capture audio stays at
    // realtime cadence in tray mode.
    trayConcealed = true;
    emitPresentationState();
    mainWindow.setIgnoreMouseEvents(true);
    mainWindow.setFocusable(false);
    mainWindow.setSkipTaskbar(true);
    mainWindow.setOpacity(0);
    mainWindow.blur();
  });
  mainWindow.webContents.on("did-finish-load", () => {
    if (!mainWindow) return;
    // Fit the whole interface in DIP space, without applying Windows DPI twice.
    syncWindowFit(true);
    sendToMainWindow("window:maximized-state", windowState.fillsScreen);
    emitPresentationState();
    windowSurface.reapplyGlass();
  });
  mainWindow.webContents.on("did-start-loading", () => externalOpens.rendererLoading());
  mainWindow.on("close", () => {
    if (saveTimer) clearTimeout(saveTimer);
    if (!mainWindow || !desktopPreferences.get().preferences.rememberWindowState) return;
    fs.writeFileSync(windowStatePath(), JSON.stringify(windowState.persisted(windowSnapshot(mainWindow))));
  });
}

function showMainWindow() {
  // Before startup creates the window (a second instance during startup)
  // there is nothing to show yet; startup shows it and opens the queued files.
  if (!mainWindow && mainWindowStartupComplete && !isQuitting) createWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (trayConcealed) {
    mainWindow.setOpacity(1);
    mainWindow.setSkipTaskbar(false);
    mainWindow.setFocusable(true);
    mainWindow.setIgnoreMouseEvents(false);
    trayConcealed = false;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  sendToMainWindow("window:presentation-state", { minimized: false, trayConcealed: false });
}

/**
 * The window icon. From source, the full art (build/icon.png); packaged, none of
 * these exists, so the window takes the exe's own icon: the ICO, whose small
 * sizes (16-48 px) are the simplified art (2.18.46).
 */
function resolveAppIconPath() {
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
  mainWindow?.setTitle(displayName());
  if (!tray) return;
  tray.setToolTip(displayName());
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: (displayLanguage === "zh-CN" ? "显示 " : displayLanguage === "ja-JP" ? "表示 " : "Show ") + displayName(), click: showMainWindow },
    { type: "separator" },
    { label: displayLanguage === "zh-CN" ? "完全退出" : displayLanguage === "ja-JP" ? "終了" : "Quit", click: () => { isQuitting = true; app.quit(); } }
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

function mainWindowHandle() {
  if (!mainWindow) return 0;
  const handle = mainWindow.getNativeWindowHandle();
  return Number(handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0)));
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  const desktopPreferencesStartup = desktopPreferences.initialize();
  if (!desktopPreferencesStartup.ok) writeLog("SETTINGS", desktopPreferencesStartup.error || "Desktop preferences unavailable");
  localMediaAccess = new LocalMediaAccessPolicy();
  localMediaAccess.registerApplicationDirectory(path.join(app.getPath("userData"), "artwork-cache"));
  localMediaAccess.registerApplicationDirectory(path.join(app.getPath("userData"), "decoded-audio"));
  localMediaAccess.registerApplicationDirectory(customBackgroundDirectory());
  // Restore explicit file grants before the renderer restores its saved queue,
  // so queued files outside library roots stay readable across restarts.
  const grantedMediaPolicy = localMediaAccess;
  authorizedFiles = new AuthorizedFileStore(path.join(app.getPath("userData"), "authorized-files-v1.json"));
  const restorableGrants = authorizedFiles.load().filter(file =>
    AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase()) || videoExtensions.includes(path.extname(file).slice(1).toLowerCase()));
  restorableGrants.forEach(file => grantedMediaPolicy.authorizeFile(file));
  // Keep grants for files that are missing right now (e.g. a USB drive that
  // is not plugged in yet); authorizeFile re-validates them on each launch.
  authorizedFiles.reset(restorableGrants);
  grantedMediaPolicy.onFileAuthorized = file => authorizedFiles?.record(file);
  pcmDiagnostics = new PcmDiagnostics(message => writeLog("AUDIO", message), currentOnlineWindowState);
  pcmDiagnostics.start();
  configureNeteaseSession(path.join(app.getPath("userData"), "netease-session.bin"), path.join(app.getPath("userData"), "netease-session.json"), {
    available: () => safeStorage.isEncryptionAvailable(), encrypt: text => safeStorage.encryptString(text), decrypt: bytes => safeStorage.decryptString(bytes)
  });
  // Online sources: providers are created on first use, so nothing here loads an API package.
  const onlineRegistry = createDefaultOnlineRegistry({
    settingsFile: path.join(app.getPath("userData"), "online-sources.json"),
    youtube: {
      hasLoginCookie: youtubeSignedIn,
      openSearch: online.openSearch
    },
    // YouTube Music as a stream (off until the user accepts the risk). Its
    // sign-in is the embedded view's: the same SAPISID check; the cookies stay in main.
    youtubeStream: () => {
      youtubeStreamHost ??= createYouTubeStreamHost({
        hasLoginCookie: youtubeSignedIn,
        signOut: online.signOut,
        writeLog
      });
      return youtubeStreamHost.deps();
    },
    // QQ Music (off until the user accepts the risk). Its session secret (the
    // device identity QQ sees) and sealed token stay in main, encrypted with
    // safeStorage; without it, memory only.
    qq: () => ({
      loadApi: () => loadQqApi(writeLog),
      session: new EncryptedSessionFile(path.join(app.getPath("userData"), "online-sessions", "qq.bin"), {
        available: () => safeStorage.isEncryptionAvailable(), encrypt: text => safeStorage.encryptString(text), decrypt: bytes => safeStorage.decryptString(bytes)
      }, validateQqSession),
      writeLog
    }),
    // Kugou (off until the user accepts the risk). Its device ids and login
    // stay in main, encrypted with safeStorage; without it, memory only.
    kugou: () => ({
      loadApi: loadKugouApi,
      session: new EncryptedSessionFile(path.join(app.getPath("userData"), "online-sessions", "kugou.bin"), {
        available: () => safeStorage.isEncryptionAvailable(), encrypt: text => safeStorage.encryptString(text), decrypt: bytes => safeStorage.decryptString(bytes)
      }, validateKugouSession),
      writeLog
    })
  });
  const onlineStreamCache = new StreamUrlCache((provider, id) => onlineRegistry.resolveStream(provider, id));
  // Either YouTube source keeps the embedded view in use: the stream source signs in through it, the web player is it.
  const youtubeEnabled = () => onlineRegistry.isEnabled("youtube") || onlineRegistry.isEnabled("youtube-stream");
  const folderVisibility = new FolderVisibility(path.join(app.getPath("userData"), "folder-visibility.bin"),
    text => { if (!safeStorage.isEncryptionAvailable()) throw Error("系统密码保护不可用"); return safeStorage.encryptString(text); }, bytes => safeStorage.decryptString(bytes));
  localMediaAccess.blocked = file => folderVisibility.blocked(file);
  // Before the first channel is registered: it covers those registered after it.
  guardIpcSenders(ipcMain, {
    getMainContents: () => mainWindow?.webContents,
    getEmbeddedContents: () => online.current()?.webContents,
    onRejected: channel => writeLog("SECURITY", `Refused ${channel} from a page that is not the app window`)
  });
  let visibilityQueue: Promise<unknown> = Promise.resolve();
  ipcMain.handle("library:visibility", (event, request: Record<string, unknown>) => {
    if (!trustedCacheRequest(event)) return {ok:false,error:"UNTRUSTED_SENDER"};
    const operation = visibilityQueue.catch(() => undefined).then(async () => {
      try {
        switch (request?.action) {
          case "status": break;
          case "hide": {
            const folder = parseAbsolutePath(request.folder, "folder");
            if (!(await localMediaAccess?.isAllowedAsync(folder)) && !folderVisibility.blocked(folder)) throw Error("请先扫描该文件夹");
            await folderVisibility.hide(folder, request.password); break;
          }
          case "hide-file": {
            const snapshot = await libraryService.getSnapshot();
            const track = (snapshot.snapshot?.tracks as Array<Record<string, unknown>> | undefined)?.find(item => item.id === request.id);
            const file = track && typeof track.sourcePath === "string" ? track.sourcePath : "";
            if (!file || !(await localMediaAccess?.isAllowedAsync(file))) throw Error("文件不存在于可访问的媒体库");
            await folderVisibility.hide(file, request.password); break;
          }
          case "unlock": await folderVisibility.unlock(request.password); break;
          case "lock": folderVisibility.lock(); break;
          case "unhide": folderVisibility.unhide(parseAbsolutePath(request.folder,"folder")); break;
          case "change": await folderVisibility.change(request.password,request.nextPassword); break;
          default: throw Error("未知操作");
        }
        return {ok:true,...folderVisibility.status()};
      } catch (error) { return {ok:false,error:error instanceof Error ? error.message : String(error)}; }
    });
    visibilityQueue = operation; return operation;
  });
  const libraryStorageDirectory = path.join(app.getPath("userData"), "library-v2");
  const libraryDerivedIndexCache = new LibraryDerivedIndexCache(libraryStorageDirectory);
  const libraryRepository = new JsonLibraryRepository({
    storageDirectory: libraryStorageDirectory,
    legacyPath: libraryIndexPath(),
    retentionCount: 5,
    failpoint(point) {
      if (process.env.AURALIS_LIBRARY_FAILPOINT === "AFTER_TMP_WRITE" && point === "after-temp-sync") {
        throw new Error("Simulated library migration interruption at AFTER_TMP_WRITE");
      }
    }
  });
  const libraryMigrator = new LibraryMigrator(libraryRepository, {
    storageDirectory: libraryStorageDirectory,
    legacyPath: libraryIndexPath()
  });
  const libraryService = new LibraryService(
    libraryRepository,
    event => writeLog("LIBRARY", JSON.stringify(event)),
    undefined,
    libraryMigrator
  );
  // Register the persisted library folders at startup. Until now they were
  // registered only by the renderer's library:load, so anything that ran
  // earlier (queue restore, media protocol, waveform) saw library files as
  // unauthorised.
  const libraryRootsReady: Promise<void> = libraryService.getSnapshot()
    .then(result => { (result.snapshot?.folders || []).forEach(folder => localMediaAccess?.registerRoot(folder)); })
    .catch(error => writeLog("LIBRARY", `Startup root registration failed: ${error instanceof Error ? error.message : String(error)}`));
  const videoLibraryProbe = new VideoLibraryProbe(findFfmpeg(), path.join(app.getPath("userData"), "artwork-cache"), mediaUrl);
  const libraryScanner = new LibraryScanner({
    videoExtensions: new Set(videoExtensions.map(ext => "." + ext)),
    probeVideo: (file, signal) => videoLibraryProbe.probe(file, false, signal),
    ensureCoverThumbnail: async coverUrl => {
      const parsed = (() => { try { return new URL(coverUrl); } catch { return undefined; } })();
      if (!parsed) return;
      if (parsed.protocol !== "auralis-media:" || parsed.hostname !== "local" || parsed.search || parsed.hash) return;
      const coverPath = decodeURIComponent(parsed.pathname.slice(1));
      if (path.isAbsolute(coverPath) && fs.existsSync(coverPath)) await cacheArtworkThumbnail(coverPath);
    },
    artworkDirectory: path.join(app.getPath("userData"), "artwork-cache"),
    mediaUrl,
    metadataLoader: importMusicMetadata,
    probeRawAudio: async sourcePath => {
      const { stderr } = await execFileAsync(findFfmpeg(), ["-hide_banner", "-nostdin", "-i", sourcePath,
        "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
      { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
      if (!/Stream #0:\d+.*Audio:\s*(dts|ac3|eac3)\b/i.test(stderr)) throw new Error("未识别到有效的 DTS/Dolby 音频流");
      const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
      return { duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : undefined };
    },
    audioExtensions: AUDIO_EXTENSIONS,
    directoryConcurrency: 8,
    metadataConcurrency: 8
  });
  try {
    await restoreVisibleLibrary(app.getPath("userData"), bytes => safeStorage.decryptString(bytes), libraryService, libraryScanner);
  } catch (error) {
    writeLog("LIBRARY", "Legacy visibility recovery: " + String(error));
    dialog.showErrorBox("媒体记录恢复未完成", "原文件和旧记录已保留，可重新扫描原目录恢复显示。\n" + String(error));
  }
  const audioCache = new AudioCacheMaintenance(app.getPath("userData"));
  const decodedAudioCache = new DecodedAudioCache(path.join(app.getPath("userData"), "decoded-audio"),
    (sourcePath, outputPath) => execFileAsync(findFfmpeg(), ["-v", "error", "-nostdin", "-y", "-i", sourcePath,
      "-map", "0:a:0", "-threads", "1", "-c:a", "pcm_f32le", "-rf64", "auto", "-f", "wav", outputPath],
    { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 }));
  const audioStreamReport = async (sourcePath: string) => {
    const result = await execFileAsync(findFfmpeg(), ["-hide_banner", "-nostdin", "-i", sourcePath,
      "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
      { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 });
    return result.stderr;
  };
  const wavCodecProbe = new WavCodecProbe(audioStreamReport);
  // An .m4a holds AAC, which Chromium plays, or ALAC, which it cannot decode.
  const m4aCodecProbes = new Map<string, Promise<boolean>>();
  const m4aIsAlac = async (source: string) => {
    try {
      const stat = await fs.promises.stat(source);
      const key = `${source}|${stat.size}|${stat.mtimeMs}`;
      let probe = m4aCodecProbes.get(key);
      if (!probe) {
        probe = audioStreamReport(source).then(report => /Stream #0:\d+[^\r\n]*Audio:\s*alac\b/i.test(report));
        m4aCodecProbes.set(key, probe);
        if (m4aCodecProbes.size > 256) m4aCodecProbes.delete(m4aCodecProbes.keys().next().value!);
        probe.catch(() => { if (m4aCodecProbes.get(key) === probe) m4aCodecProbes.delete(key); });
      }
      return await probe;
    } catch { return false; /* Unprobeable: let Chromium try it, as before. */ }
  };
  // Formats Chromium's decoder cannot play are turned into a cached WAV by
  // ffmpeg. This is the web-playback list: AIFF is here although the native
  // host reads it itself (needsDecodedAudio is the native-host list).
  const ffmpegDecodedExtensions = [".ape", ".dsf", ".wma", ".dts", ".ac3", ".eac3", ".aiff", ".aif", ".wv", ".tta"];
  const directAudioCache = new DirectAudioCache(path.join(app.getPath("userData"), "direct-audio"), async args => {
    try {
      const result = await execFileAsync(findFfmpeg(), args, { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
      return result.stderr;
    } catch (error) {
      const failure = error as Error & { code?: string | number; signal?: string; stderr?: string };
      const details = String(failure.stderr || failure.message || error).slice(-12000);
      writeLog("AUDIO", `HDMI_PREPARATION_FAILED ${JSON.stringify({ code: failure.code, signal: failure.signal, args, details })}`);
      throw new Error(`HDMI_PREPARATION_FAILED: 音频准备失败（${failure.code ?? failure.signal ?? "unknown"}），请查看 auralis.log 中的详细原因。`);
    }
  });
  const authorisedAudio = async (input: unknown) => {
    const source = parseAbsolutePath(input, "audio source");
    if (!AUDIO_EXTENSIONS.has(path.extname(source).toLowerCase()) || !(await localMediaAccess?.isAllowedAsync(source)))
      throw new Error("音源未授权 / Audio source is not authorised");
    return source;
  };
  const prepareLocalSource = async (source: string) => {
    const extension = path.extname(source).toLowerCase();
    const decode = ffmpegDecodedExtensions.includes(extension)
      || (extension === ".wav" && await wavCodecProbe.isDts(source))
      || (extension === ".m4a" && await m4aIsAlac(source));
    return decode ? decodedAudioCache.prepare(source) : source;
  };
  const prepareHdmiSource = async (source: string) => {
    const direct = await directAudioCache.prepare(source);
    const analysisPath = direct.codec.startsWith("pcm") ? undefined : await decodedAudioCache.cached(source);
    return { ...direct, analysisPath };
  };
  const trustedCacheRequest = (event: Electron.IpcMainInvokeEvent) => event.sender === mainWindow?.webContents
    && event.senderFrame === mainWindow.webContents.mainFrame;
  nativeAudio = registerNativeAudioIpc({
    getMainWindow: () => mainWindow, mainWindowHandle, getLocalMediaAccess: () => localMediaAccess, pluginPolicy,
    audioCache, decodedAudioCache, prepareHdmiSource, trustedCacheRequest, videoOwnsOutput: () => Boolean(video?.reserved()), writeLog
  });
  video = registerVideoIpc({
    getMainWindow: () => mainWindow, mainWindowHandle, getLocalMediaAccess: () => localMediaAccess, pluginPolicy, nativeAudio,
    findFfmpeg, isQuitting: () => isQuitting, trustedCacheRequest, sendToMainWindow, writeLog
  });
  registerAudioCacheIpc({
    audioCache, decodedAudioCache, trustedCacheRequest, authorisedAudio, prepareLocalSource, prepareHdmiSource
  });
  registerAudioConvertIpc({ getMainWindow: () => mainWindow, trusted: trustedCacheRequest, authorisedAudio, ffmpeg: findFfmpeg,
    log: message => writeLog("CONVERT", message) });
  localWaveformService = new LocalWaveformService({
    executable: findFfmpeg,
    duration: async sourcePath => {
      const metadata = await importMusicMetadata();
      return (await metadata.parseFile(sourcePath, { duration: false, skipCovers: true })).format.duration;
    }
  });
  registerMediaProtocols({ localMediaAccess, onlineStreams: { registry: onlineRegistry, cache: onlineStreamCache }, writeLog });
  writeLog("INFO", `ASTRELIS ${app.getVersion()} started`);
  globalShortcut.register("CommandOrControl+Shift+L", () => windowModes.setClickThrough(!windowModes.clickThrough));
  registerWindowControlsIpc({
    getMainWindow: () => mainWindow, windowModes, windowSurface, windowResize, toggleMaximize,
    rememberNormalSize: size => { preferredNormalSize = size; },
    setDisplayLanguage(language) {
      displayLanguage = language;
      refreshDisplayName();
      updateInstallDisplayName(language);
    }
  });
  registerDesktopPreferencesIpc({ getMainWindow: () => mainWindow, desktopPreferences, syncWindowFit, sendToMainWindow, writeLog });
  registerExternalOpenIpc({ getMainWindow: () => mainWindow, externalOpens, writeLog });
  registerOnlineViewIpc({ getMainWindow: () => mainWindow, online, youtubeEnabled, sendToMainWindow, writeLog });
  registerOnlineSourceIpc({
    registry: onlineRegistry, streamCache: onlineStreamCache, trustedCacheRequest, writeLog,
    // Both YouTube switches off: the embedded view goes too, not only its next show.
    onEnabledChanged: () => { if (!youtubeEnabled()) online.destroy(); }
  });
  // ONLINE-RACK-DEMO: "online music in the rack" (download + ffmpeg decode to a cached WAV
  // the native host plays). How it fits together: electron/online/rackDemo/README.md.
  registerOnlineRackDemo({ ipc: ipcMain, registry: onlineRegistry, streamCache: onlineStreamCache, audioCache, userData: app.getPath("userData"), ffmpeg: findFfmpeg, trustedCacheRequest, writeLog });
  registerLibraryIpc({
    getMainWindow: () => mainWindow, localMediaAccess, folderVisibility, libraryService, libraryScanner,
    libraryDerivedIndexCache, videoLibraryProbe, audioCache, importMusicMetadata, trustedCacheRequest,
    authorisedAudio, prepareLocalSource, writeLog, libraryRootsReady
  });
  registerLyricsIpc({ getMainWindow: () => mainWindow, getLocalMediaAccess: () => localMediaAccess, importMusicMetadata });
  registerMediaMetadataIpc({
    libraryService, videoLibraryProbe, trustedCacheRequest, mediaUrl, writeLog,
    getLocalMediaAccess: () => localMediaAccess
  });
  ipcMain.handle("library:waveform", async (event, input: unknown, requestId?: unknown) => {
    try {
      const sourcePath = parseAbsolutePath(input, "waveform source");
      if (event.sender !== mainWindow?.webContents || !AUDIO_EXTENSIONS.has(path.extname(sourcePath).toLowerCase())
        || !(await localMediaAccess?.isAllowedAsync(sourcePath))) return { ok: false, error: "波形源文件未授权" };
      if (requestId !== undefined && (typeof requestId !== "string" || !requestId || requestId.length > 200))
        return { ok: false, error: "波形请求标识无效" };
      return await localWaveformService!.request(sourcePath, requestId as string | undefined);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "波形生成失败" };
    }
  });
  ipcMain.on("library:waveform-cancel", (event, input: unknown, requestId?: unknown) => {
    if (event.sender !== mainWindow?.webContents) return;
    if (requestId !== undefined && (typeof requestId !== "string" || !requestId || requestId.length > 200)) return;
    try { localWaveformService?.cancel(parseAbsolutePath(input, "waveform source"), requestId as string | undefined); }
    catch { /* Ignore an obsolete or malformed cancellation. */ }
  });
  registerVstPluginIpc({ getMainWindow: () => mainWindow });
  registerVstEngineIpc({ getMainWindow: () => mainWindow, mainWindowHandle, pluginPolicy, trustedCacheRequest, writeLog });
  registerAppearanceIpc({ getMainWindow: () => mainWindow });
  queueStore = new QueueStore(app.getPath("userData"));
  registerQueueIpc({ getMainWindow: () => mainWindow, queueStore, writeLog });
  registerSystemAccentIpc({ getMainWindow: () => mainWindow });
  // Settings -> Default player: build/file-associations.ps1 registers ASTRELIS.exe for the user;
  // Windows' default-apps page (ms-settings) is where the user makes it the default.
  registerFileAssociationIpc({
    getMainWindow: () => mainWindow,
    available: () => app.isPackaged && process.platform === "win32",
    run: async args => {
      try {
        return (await promisify(execFile)(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.resourcesPath, "file-associations.ps1"), ...args],
          { windowsHide: true, timeout: 30000 })).stdout;
      } catch (error) {
        // The full message starts with the whole command line (user paths); the log keeps it, the UI gets the script's own reason.
        writeLog("WINDOW", "File association script failed: " + String(error));
        const detail = error as { stderr?: unknown; killed?: boolean };
        throw new Error(String(detail.stderr ?? "").trim() || (detail.killed ? "TIMEOUT" : "FAILED"));
      }
    },
    openExternal: url => shell.openExternal(url),
    executable: () => process.execPath,
    language: () => displayLanguage,
    log: message => writeLog("WINDOW", message)
  });
  // The plugin windows follow the player's dark/light mode and theme accent (open ones live).
  registerPluginWindowAppearanceIpc({ getMainWindow: () => mainWindow, onChange: appearance => pushPluginWindowStyle({ ...appearance }) });
  // Live output (docs/notes/LIVE-OUTPUT-PLAN.md): 127.0.0.1-only pages for OBS and Spout2 senders, off by default.
  liveOutput = registerLiveOutput({
    getMainWindow: () => mainWindow,
    settingsFile: path.join(app.getPath("userData"), "live-output.json"),
    distDir: path.join(__dirname, "../dist"),
    devUrl: app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL,
    spout: { load: loadSpoutModule, openPage: openSpoutPage },
    log: message => writeLog("LIVE", message)
  });
  liveOutput.start();
  registerUpdateCheckIpc({
    currentVersion: app.getVersion(),
    automatic: app.isPackaged,
    enabled: () => desktopPreferences.get().preferences.updateCheckEnabled,
    fetch: (url, init) => session.defaultSession.fetch(url, init),
    openExternal: url => shell.openExternal(url),
    onChange: state => sendToMainWindow("update-check:changed", state),
    log: message => writeLog("UPDATE", message)
  });
  // Normally finished by now; never hold the window back on a slow disk.
  await Promise.race([libraryRootsReady, new Promise(resolve => setTimeout(resolve, 1500))]);
  mainWindowStartupComplete = true;
  createWindow();
  displayLog.logDisplays(["startup"]);
  displayLog.logGpu();
  void createTray();
  windowSurface.setGlass("mica");
  mainWindow?.webContents.on("render-process-gone", (_, details) =>
    writeLog("RENDERER", `${details.reason} (${details.exitCode})`)
  );
  app.on("activate", showMainWindow);
});

app.on("window-all-closed", () => {
  // Closing the window keeps playback alive in the notification area.
});

app.on("before-quit", event => {
  isQuitting = true;
  const engine = playbackEngineGate?.current();
  if (pluginStateFlushStarted) return;
  if (!engine || engine.killed) return;
  event.preventDefault();
  pluginStateFlushStarted = true;
  const saveState = engine && !engine.killed
    ? sendPlaybackCommand({ type: "state-save", stateDirectory: vstStateDirectory(), closeEditors: true })
    : Promise.resolve();
  void saveState
    .catch(error => writeLog("VST", `Final parameter-state save failed: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => {
      try { engine?.stdin.end(); } catch { /* Engine may already be closing. */ }
      app.quit();
    });
});
app.on("will-quit", () => {
  authorizedFiles?.flush();
  queueStore?.flush();
  video?.dispose();
  // The hidden sandbox page of the YouTube stream source goes with the app.
  youtubeStreamHost?.dispose();
  // The OBS pages lose their stream, the Spout senders leave the receivers' lists and the ports close with the app.
  void liveOutput?.dispose();
  localWaveformService?.cancel();
  metadataProcess.dispose();
  globalShortcut.unregisterAll();
  pcmDiagnostics?.stop();
  pcmDiagnostics = null;
  const engine = playbackEngineGate?.current();
  if (engine) {
    playbackEngineGate?.clearIfCurrent(engine);
    try { engine.kill(); } catch { /* App shutdown will release the process. */ }
  }
  tray?.destroy();
  tray = null;
});
