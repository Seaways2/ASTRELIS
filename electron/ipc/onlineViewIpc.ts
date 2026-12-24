import { ipcMain, type BrowserWindow } from "electron";
import { onlineMediaActionScript } from "../onlineMediaAction";
import { onlineAddressTarget, type OnlineView, type ViewBounds } from "../onlineView";
import { onlineNavigationAllowed } from "../security/OnlineViewPolicy";

export interface OnlineViewIpcDeps {
  getMainWindow(): BrowserWindow | null;
  online: OnlineView;
  /** Whether a source that uses the embedded page is switched on. */
  youtubeEnabled(): boolean;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
  writeLog(level: string, message: string): void;
}

/**
 * online:* is what the embedded YouTube Music page reports about itself;
 * browser:* is the player driving that page.
 */
export function registerOnlineViewIpc({ getMainWindow, online, youtubeEnabled, sendToMainWindow, writeLog }: OnlineViewIpcDeps) {
  let lastOnlineTrackSignature = "";
  let lastOnlinePosition = 0;
  ipcMain.on("online:media-state", (event, media: Record<string, unknown>) => {
    if (!online.trustedOnlineIpcSender(event) || !getMainWindow() || !media || typeof media !== "object") return;
    const signature = JSON.stringify([media.title, media.artist, media.mediaIndex]);
    const position = Number(media.currentTime) || 0;
    if (signature !== lastOnlineTrackSignature || Math.abs(position - lastOnlinePosition) > 2) {
      writeLog("AUDIO", `YouTube timeline boundary; position=${position}; previous=${lastOnlinePosition}; duration=${Number(media.duration) || 0}; element=${Number(media.mediaIndex)} / ${Number(media.mediaCount)}; readyState=${Number(media.readyState) || 0}; playerTimeline=${media.timelineSource === "youtube-player"}; rawPosition=${Number(media.rawPosition) || 0}`);
    }
    lastOnlineTrackSignature = signature;
    lastOnlinePosition = position;
    if (["seeking", "seeked", "waiting", "stalled", "emptied"].includes(String(media.mediaEvent))) {
      writeLog("AUDIO", `YouTube media event=${media.mediaEvent}; position=${Number(media.currentTime) || 0}; duration=${Number(media.duration) || 0}; readyState=${Number(media.readyState) || 0}; playing=${Boolean(media.playing)}`);
    }
    const duration = Number(media.duration);
    const currentTime = Number(media.currentTime);
    const playing = Boolean(media.playing);
    sendToMainWindow("browser:media", {
      title: typeof media.title === "string" ? media.title : "",
      trackId: typeof media.trackId === "string" ? media.trackId : "",
      artist: typeof media.artist === "string" ? media.artist : "",
      album: typeof media.album === "string" ? media.album : "YouTube Music",
      artwork: typeof media.artwork === "string" ? media.artwork : "",
      playing,
      currentTime: Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0,
      duration: Number.isFinite(duration) ? Math.max(0, duration) : 0
    });
  });
  ipcMain.on("online:play-intent", event => {
    if (!online.trustedOnlineIpcSender(event) || !getMainWindow()) return;
    sendToMainWindow("browser:play-intent");
  });
  ipcMain.on("browser:analysis-config", (event, next: Record<string, unknown>) => {
    if (event.sender !== getMainWindow()?.webContents || !next || typeof next !== "object") return;
    const requestedFft = Number(next.fftSize);
    const requestedRate = Number(next.sampleRate);
    online.setAnalysisConfig({
      enabled: next.enabled !== false,
      fftSize: [512, 1024, 2048, 4096, 8192].includes(requestedFft) ? requestedFft : 2048,
      sampleRate: Number.isFinite(requestedRate) && requestedRate >= 8000 && requestedRate <= 192000
        ? Math.round(requestedRate) : 48000
    });
  });
  ipcMain.on("online:analysis-frame", (event, frame: Record<string, unknown>) => {
    if (!online.trustedOnlineIpcSender(event) || !getMainWindow() || !frame || typeof frame !== "object") return;
    const sampleRate = Number(frame.sampleRate);
    const fftSize = Number(frame.fftSize);
    const frequency = frame.frequency;
    const left = frame.left;
    const right = frame.right;
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000
      || ![512, 1024, 2048, 4096, 8192].includes(fftSize)
      || !ArrayBuffer.isView(frequency) || frequency.byteLength !== fftSize / 2
      || !ArrayBuffer.isView(left) || !ArrayBuffer.isView(right)
      || left.byteLength !== 4096 || right.byteLength !== 4096) return;
    sendToMainWindow("browser:analysis", { sampleRate, fftSize, frequency, left, right });
  });
  ipcMain.on("online:analysis-reset", event => {
    if (!online.trustedOnlineIpcSender(event) || !getMainWindow()) return;
    sendToMainWindow("browser:analysis-reset");
  });
  // The YouTube Music switches are enforced here too, not only by which tab the
  // renderer draws: with both off the view is never created or loaded. One
  // tab shows both: the stream source signs in through this view, the web player is it.
  const showOnlineView = (mode: "web" | "login", bounds: ViewBounds) => {
    if (!youtubeEnabled()) { online.current()?.setVisible(false); return; }
    const view = online.open(mode);
    if (!view) return;
    const safeBounds = online.clampBounds(bounds);
    if (!safeBounds) return;
    view.setBounds(safeBounds);
    view.setVisible(true);
    online.emitBrowserState();
  };
  ipcMain.on("browser:show", (_, bounds: ViewBounds) => {
    if (!youtubeEnabled()) { online.current()?.setVisible(false); return; }
    showOnlineView("web", bounds);
  });
  // Google sign-in in the same view, muted; the page closes it on browser:signed-in.
  ipcMain.on("browser:show-login", (event, bounds: ViewBounds) => {
    if (event.sender !== getMainWindow()?.webContents) return;
    if (!youtubeEnabled()) { online.current()?.setVisible(false); return; }
    showOnlineView("login", bounds);
  });
  ipcMain.on("browser:destroy", event => {
    if (event.sender !== getMainWindow()?.webContents) return;
    online.destroy();
  });
  ipcMain.on("browser:hide", () => online.current()?.setVisible(false));
  ipcMain.on("browser:bounds", (_, bounds: ViewBounds) => {
    const safeBounds = online.clampBounds(bounds);
    if (safeBounds) online.current()?.setBounds(safeBounds);
  });
  // Answers where the address went, so the address bar can say when a site
  // opened in the system browser instead of the player's view.
  ipcMain.handle("browser:navigate", (event, input: unknown) => {
    if (event.sender !== getMainWindow()?.webContents || typeof input !== "string") return { ok: false, error: "UNTRUSTED_SENDER" };
    if (!youtubeEnabled()) return { ok: false, error: "DISABLED" };
    const onlineView = online.current();
    if (!input.trim() || !onlineView) return { ok: false, error: "ONLINE_VIEW_UNAVAILABLE" };
    const target = onlineAddressTarget(input);
    if (!target) return { ok: false, error: "ONLINE_ADDRESS_INVALID" };
    // The address bar is for YouTube; other sites open in the system browser.
    if (onlineNavigationAllowed(target)) {
      void onlineView.webContents.loadURL(target).catch(() => undefined);
      return { ok: true };
    }
    const external = online.openLinkExternally(target);
    return external === "refused" ? { ok: false, error: "ONLINE_ADDRESS_INVALID" } : { ok: true, external };
  });
  ipcMain.on("browser:back", () => {
    const onlineView = online.current();
    if (onlineView?.webContents.navigationHistory.canGoBack()) onlineView.webContents.navigationHistory.goBack();
  });
  ipcMain.on("browser:forward", () => {
    const onlineView = online.current();
    if (onlineView?.webContents.navigationHistory.canGoForward()) onlineView.webContents.navigationHistory.goForward();
  });
  ipcMain.on("browser:reload", () => { if (youtubeEnabled()) online.current()?.webContents.reload(); });
  ipcMain.on("browser:home", () => { if (youtubeEnabled()) void online.current()?.webContents.loadURL("https://music.youtube.com/"); });
  ipcMain.on("browser:volume", (_, volume: number, muted: boolean) => online.setVolume(volume, muted));
  ipcMain.handle("browser:get-output", () => online.outputStatus());
  ipcMain.handle("browser:set-output", (_, label: string, useDefault: boolean) => online.selectOutput(label, useDefault));
  ipcMain.handle("browser:media-action", async (_, action: string, value?: number) => {
    const onlineView = online.current();
    // No page, nothing playing: a pause asked before local playback has nothing to stop.
    if (!onlineView || onlineView.webContents.isDestroyed()) return action === "pause" ? { ok: true } : { ok: false, error: "在线播放器尚未启动" };
    if (action !== "pause") return { ok: false, error: "请使用 YouTube 网页播放控件" };
    try {
      return await onlineView.webContents.executeJavaScript(onlineMediaActionScript(action, value));
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "在线控制失败" };
    }
  });
  ipcMain.handle("browser:fade", async () => ({ ok: false, error: "YouTube Direct 不支持应用淡入淡出" }));
}
