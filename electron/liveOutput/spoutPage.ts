import path from "node:path";
import { app, BrowserWindow } from "electron";
import type { SpoutModule, SpoutPage, SpoutPageOptions } from "./SpoutOutputs";

// The Electron side of the Spout outputs: the native module, and one hidden
// window per output that draws an output page off screen and hands over every
// frame as a GPU texture (nothing is read back to memory).

/** Loaded on first use: a build without the module runs, and only Spout says it is missing. */
export function loadSpoutModule(): SpoutModule {
  const file = app.isPackaged
    ? path.join(process.resourcesPath, "native-window", "spout_output.node")
    : path.join(__dirname, "../../native-window/build/Release/spout_output.node");
  return require(file) as SpoutModule;
}

/**
 * The window size (DIP) and page zoom that make the page exactly width x height
 * at one device pixel per CSS pixel, whatever the display scale: the frame is
 * the window's size times the scale. Rounded up, never short of the output.
 */
export function spoutLayout(width: number, height: number, scale: number) {
  return { width: Math.ceil(width / scale), height: Math.ceil(height / scale), zoom: 1 / scale };
}

/** Whether a frame of this size is the laid-out page. Windows rounds a window up by as much as 3 DIP; the rest is cut off. */
export function spoutFrameFits(frame: { width: number; height: number }, width: number, height: number, scale: number) {
  const spare = 4 * Math.ceil(scale);
  return frame.width >= width && frame.height >= height && frame.width <= width + spare && frame.height <= height + spare;
}

/** Frames of another size this long after a layout: the window is on a display of another scale. */
const REFIT_MS = 500;
/** Only frames without a texture for this long: Chromium is not drawing on the graphics card. */
const BARE_MS = 3000;

export function openSpoutPage(options: SpoutPageOptions): SpoutPage {
  const { width, height } = options;
  let scale = 1;
  let closed = false;
  let refit: NodeJS.Timeout | undefined;
  let bare: NodeJS.Timeout | undefined;
  let bareFrames = 0;
  let drawn = false;
  const window = new BrowserWindow({
    show: false, frame: false, transparent: true, skipTaskbar: true, focusable: false,
    // The window may be larger than the screen (Windows would shrink it otherwise).
    enableLargerThanScreen: true,
    webPreferences: {
      // Drawn at 1:1 whatever the display scale.
      offscreen: { useSharedTexture: true, deviceScaleFactor: 1 },
      // In memory, one per output: Chromium keeps the zoom per site and partition.
      partition: `spout-${options.page}`,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      // No preload: the page gets nothing from the app but its stream.
      backgroundThrottling: false,
      devTools: false,
      spellcheck: false,
      disableDialogs: true
    }
  });
  const contents = window.webContents;
  const layout = () => {
    const next = spoutLayout(width, height, scale);
    window.setContentSize(next.width, next.height);
    contents.setZoomFactor(next.zoom);
  };
  // The page knows the scale it is really drawn at.
  const measure = async () => {
    const ratio: unknown = await contents.executeJavaScript("devicePixelRatio");
    if (closed || typeof ratio !== "number" || !(ratio > 0)) return;
    scale = ratio / contents.getZoomFactor();
    layout();
  };
  const lost = (reason: string) => {
    if (closed) return;
    close();
    options.onLost(reason);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(refit);
    clearTimeout(bare);
    if (!window.isDestroyed()) window.destroy();
  };

  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", event => event.preventDefault());
  contents.on("will-attach-webview", event => event.preventDefault());
  contents.session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  contents.setAudioMuted(true);
  contents.setFrameRate(60);
  contents.on("render-process-gone", (_event, details) => lost(`page ended: ${details.reason}`));
  window.on("closed", () => lost("window closed"));
  // Zoom belongs to the site: it applies once the page is there.
  contents.on("dom-ready", layout);
  contents.on("paint", event => {
    const texture = event.texture;
    const handle = texture?.textureInfo.handle.ntHandle;
    if (closed) return void texture?.release();
    if (!texture || !handle) {
      texture?.release();
      // Single ones also come with a resize.
      bareFrames++;
      bare ??= setTimeout(() => {
        bare = undefined;
        if (!closed && (!drawn || bareFrames > 30)) options.onFrame(undefined);
      }, BARE_MS);
      return;
    }
    drawn = true;
    bareFrames = 0;
    clearTimeout(bare);
    bare = undefined;
    const { codedSize } = texture.textureInfo;
    if (!spoutFrameFits(codedSize, width, height, scale)) {
      texture.release();
      // A frame from before the last layout, or another display scale: measured once frames had time to follow.
      refit ??= setTimeout(() => {
        refit = undefined;
        measure().catch(() => { /* The page is going; onLost follows. */ });
      }, REFIT_MS);
      return;
    }
    clearTimeout(refit);
    refit = undefined;
    options.onFrame({ handle, release: () => texture.release() });
  });
  layout();
  contents.loadURL(options.url).catch(error => lost(`page not loaded: ${error instanceof Error ? error.message : String(error)}`));

  return {
    repaint: () => {
      if (closed) return;
      // Not invalidate(): that reports a bitmap without a texture. Starting again captures the whole page.
      contents.stopPainting();
      contents.startPainting();
    },
    close
  };
}
