import { session, shell, WebContentsView, type BrowserWindow, type IpcMainEvent, type WebContents } from "electron";
import path from "node:path";
import { RateLimitedLog } from "./logFile";
import { onlineOutputSetupScript } from "./onlineMediaOutput";
import { onlinePlayerTimelineScript } from "./onlinePlayerTimeline";
import { onlineVolumeScript } from "./onlineVolume";
import { matchingBrowserOutputDevice, type BrowserOutputDevice } from "./outputDeviceMatching";
import { safeExternalUrl } from "./security/ElectronSecurity";
import { ExternalOpenThrottle, applyOnlineSessionPolicy, onlineNavigationAllowed } from "./security/OnlineViewPolicy";

export interface OnlineViewDeps {
  getMainWindow(): BrowserWindow | null;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
  writeLog(level: string, message: string): void;
}

export type ViewBounds = { x: number; y: number; width: number; height: number };

const ONLINE_PARTITION = "persist:auralis-online";
// YouTube Music's own "Sign in" link: Google's sign-in, then back to music.youtube.com.
const YOUTUBE_SIGN_IN_URL = `https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=${encodeURIComponent(
  `https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=${encodeURIComponent("https://music.youtube.com/")}`)}`;
/** A boolean only: the cookie itself is never read out of the view's session here. */
export const youtubeSignedIn = async () => (await session.fromPartition(ONLINE_PARTITION).cookies.get({ domain: "youtube.com", name: "SAPISID" })).length > 0;

/**
 * Where an address-bar entry goes: an https address, or undefined when it is
 * not a valid one (another scheme, or a host that is not a domain). An http
 * address becomes https. An entry without a scheme
 * is an address only when its host looks like a domain ("youtube.com",
 * "music.youtube.com/search?q=lofi hip hop"); anything else ("lofi",
 * "lofi hip hop") is a YouTube Music search, never a made-up host that would
 * be handed to the system browser.
 */
export function onlineAddressTarget(input: string): string | undefined {
  const value = input.trim();
  if (!value) return undefined;
  const domainLike = (host: string) => /^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host);
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value)?.[1].toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") return undefined;
  const explicit = Boolean(scheme);
  let parsed: URL | undefined;
  try { parsed = new URL(explicit ? value : `https://${value}`); } catch { /* Not an address. */ }
  if (parsed && domainLike(parsed.hostname)) {
    parsed.protocol = "https:";
    return parsed.toString();
  }
  return explicit ? undefined : `https://music.youtube.com/search?q=${encodeURIComponent(value)}`;
}

export type OnlineView = ReturnType<typeof createOnlineView>;

/**
 * The embedded YouTube Music page: its view, what the view is open for, and
 * the volume, output device and analysis settings a new page starts with. It
 * owns that state; ipc/onlineViewIpc.ts turns the page's and the player's
 * messages into calls on it.
 */
export function createOnlineView({ getMainWindow, sendToMainWindow, writeLog }: OnlineViewDeps) {
  let onlineView: WebContentsView | null = null;
  /**
   * What the embedded YouTube view is for: the web player ("web"), or only the
   * Google sign-in the stream source reads its cookies from ("login": muted,
   * its playback reports dropped, closed once signed in).
   */
  let onlineViewMode: "web" | "login" = "web";
  let onlineCookieWatch = false;
  let onlineVolume = .72;
  let onlineMuted = false;
  let onlineOutputDeviceId = "default";
  let onlineOutputLabel = "default";
  let onlineAnalysisConfig = { enabled: true, fftSize: 2048, sampleRate: 48000 };
  let onlineBoundsSyncTimer: NodeJS.Timeout | undefined;
  let youtubeOutputQueue: Promise<unknown> = Promise.resolve();

  function clampOnlineViewBounds(bounds: ViewBounds): ViewBounds | null {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const [contentWidth, contentHeight] = mainWindow.getContentSize();
    const zoom=mainWindow.webContents.getZoomFactor();
    bounds={x:bounds?.x*zoom,y:bounds?.y*zoom,width:bounds?.width*zoom,height:bounds?.height*zoom};
    const x = Math.max(0, Math.min(contentWidth - 1, Math.round(Number(bounds?.x) || 0)));
    const y = Math.max(0, Math.min(contentHeight - 1, Math.round(Number(bounds?.y) || 0)));
    const width = Math.max(1, Math.min(contentWidth - x, Math.round(Number(bounds?.width) || 1)));
    const height = Math.max(1, Math.min(contentHeight - y, Math.round(Number(bounds?.height) || 1)));
    return { x, y, width, height };
  }

  function scheduleOnlineBoundsResync() {
    // WebContentsView is not clipped by the React element that visually owns it.
    // Hide it while Windows is resizing, then ask the renderer for a fresh DOM
    // rectangle after Chromium has completed the responsive layout pass.
    onlineView?.setVisible(false);
    if (onlineBoundsSyncTimer) clearTimeout(onlineBoundsSyncTimer);
    onlineBoundsSyncTimer = setTimeout(() => {
      onlineBoundsSyncTimer = undefined;
      const mainWindow = getMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) return;
      sendToMainWindow("browser:sync-bounds");
    }, 90);
  }

  function emitBrowserState() {
    if (!getMainWindow() || !onlineView || onlineView.webContents.isDestroyed()) return;
    const contents = onlineView.webContents;

    sendToMainWindow("browser:state", {
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward()
    });
  }

  async function applyOnlineOutputSelection(contents: WebContents, label: string, useDefault: boolean, explicit: boolean) {
    const browserDevices = useDefault ? [] : await contents.executeJavaScript(`
      (async () => {
        return (await navigator.mediaDevices.enumerateDevices())
          .filter(device => device.kind === 'audiooutput')
          .map(device => ({ deviceId: device.deviceId, label: device.label }));
      })()
    `) as BrowserOutputDevice[];
    const target = useDefault ? "default" : matchingBrowserOutputDevice(browserDevices, label)?.deviceId;
    if (!target) return { ok:false, error:"YouTube 未找到匹配的输出设备，请检查设备连接或改用系统默认" };
    const result = await contents.executeJavaScript(onlineOutputSetupScript(target, explicit));
    if (result?.ok) {
      onlineOutputDeviceId = target;
      onlineOutputLabel = useDefault ? "default" : label;
    }
    return result;
  }

  const onlineExternalOpens = new ExternalOpenThrottle();
  // A page looping on navigations would otherwise write a line per refusal and rotate the other logs away.
  const onlineThrottledOpenLog = new RateLimitedLog(message => writeLog("SECURITY", message),
    count => `${count} more throttled external open(s) were not logged`, "Online view: ", 1, 60_000);
  /** A page may hand an http(s) link to the system browser, at most one per interval. */
  function openOnlineLinkExternally(url: string): "opened" | "throttled" | "refused" {
    if (!safeExternalUrl(url)) return "refused";
    if (onlineExternalOpens.allow()) {
      void shell.openExternal(url);
      return "opened";
    }
    onlineThrottledOpenLog.accept(`Online view external open throttled: ${new URL(url).origin}`);
    return "throttled";
  }

  function ensureOnlineView() {
    const mainWindow = getMainWindow();
    if (!mainWindow) return null;
    if (onlineView && !onlineView.webContents.isDestroyed()) return onlineView;
    onlineView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "online-preload.js"),
        partition: "persist:auralis-online",
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false
      }
    });
    onlineView.webContents.setBackgroundThrottling(false);
    onlineView.setBackgroundColor("#080d10");
    mainWindow.contentView.addChildView(onlineView);
    const contents = onlineView.webContents;
    // Electron grants every permission by default; this session only plays YouTube.
    applyOnlineSessionPolicy(contents.session);
    contents.setZoomFactor(mainWindow.webContents.getZoomFactor());
    // Direct playback keeps the site security policy and audio graph intact.
    contents.setWindowOpenHandler(({ url }) => {
      openOnlineLinkExternally(url);
      return { action: "deny" };
    });
    // Other sites open in the system browser instead of inside the player.
    const keepOnlinePage = (event: Electron.Event, url: string) => {
      if (onlineNavigationAllowed(url)) return;
      event.preventDefault();
      openOnlineLinkExternally(url);
    };
    contents.on("will-navigate", (event, url) => keepOnlinePage(event, url));
    contents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => { if (isMainFrame) keepOnlinePage(event, url); });
    contents.on("did-start-loading", emitBrowserState);
    contents.on("did-stop-loading", emitBrowserState);
    contents.on("did-navigate", emitBrowserState);
    // Back on music.youtube.com with the sign-in cookie: the sign-in has finished.
    contents.on("did-navigate", () => void checkOnlineSignIn());
    contents.on("did-stop-loading", () => void checkOnlineSignIn());
    contents.on("did-navigate-in-page", emitBrowserState);
    contents.on("page-title-updated", emitBrowserState);
    contents.on("render-process-gone", (_event, details) =>
      writeLog("AUDIO", `YouTube renderer exited: ${details.reason} (${details.exitCode})`));
    contents.on("did-finish-load", () => {
      const mainWindow = getMainWindow();
      if(mainWindow&&!mainWindow.isDestroyed())contents.setZoomFactor(mainWindow.webContents.getZoomFactor());
      void applyOnlineOutputSelection(contents, onlineOutputLabel, onlineOutputLabel === "default", false).catch(() => undefined);
      void contents.executeJavaScript(onlineVolumeScript(onlineVolume, onlineMuted)).catch(() => undefined);
      // Sign-in pages carry account hints in their addresses: only the origin is logged.
      let loaded = contents.getURL();
      if (onlineViewMode === "login") { try { loaded = new URL(loaded).origin; } catch { loaded = ""; } }
      writeLog("AUDIO", `Render owner discovery: mainRendererPid=${mainWindow?.webContents.getOSProcessId() || 0}; onlineRendererPid=${contents.getOSProcessId()}; url=${loaded}`);
      void contents.executeJavaScript(onlinePlayerTimelineScript()).catch(() => undefined);
      contents.send("online:analysis-config", onlineAnalysisConfig);
    });
    watchOnlineSignIn();
    // A view opened only to sign in never makes a sound (setAudioMuted holds across page loads).
    contents.setAudioMuted(onlineViewMode === "login");
    void contents.loadURL(onlineViewMode === "login" ? YOUTUBE_SIGN_IN_URL : "https://music.youtube.com/").catch(() => undefined);
    return onlineView;
  }

  /**
   * The embedded view for the web player or for signing in. Switching an open
   * view to sign-in pauses and mutes it and leaves its page; switching back to
   * the web player unmutes it and goes back to music.youtube.com. Asking for
   * sign-in again on a sign-in view checks whether it already finished.
   */
  function openOnlineView(mode: "web" | "login") {
    const existing = onlineView && !onlineView.webContents.isDestroyed() ? onlineView : null;
    const previous = onlineViewMode;
    onlineViewMode = mode;
    const view = ensureOnlineView();
    if (!view || !existing) return view;
    if (previous === mode) {
      if (mode === "login") void checkOnlineSignIn();
      return view;
    }
    const contents = view.webContents;
    contents.setAudioMuted(mode === "login");
    if (mode === "login") {
      void contents.executeJavaScript("document.querySelectorAll('video, audio').forEach(media => media.pause())").catch(() => undefined);
      sendToMainWindow("browser:media", null);
      void contents.loadURL(YOUTUBE_SIGN_IN_URL).catch(() => undefined);
    } else void contents.loadURL("https://music.youtube.com/").catch(() => undefined);
    return view;
  }

  /**
   * Closes the embedded view for good: after a sign-in when the web player is
   * not in use (an open YouTube page keeps rotating the account cookies the
   * stream source sends), on sign-out, and when YouTube is switched off. The
   * page's last playback report would otherwise stay in the player bar.
   */
  function destroyOnlineView() {
    const view = onlineView;
    onlineView = null;
    onlineViewMode = "web";
    if (view) {
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    sendToMainWindow("browser:media", null);
    sendToMainWindow("browser:analysis-reset");
  }

  /** Tells the page the sign-in finished: on music.youtube.com again, and the sign-in cookie is there. */
  async function checkOnlineSignIn() {
    if (onlineViewMode !== "login" || !onlineView || onlineView.webContents.isDestroyed()) return;
    let host = "";
    try { host = new URL(onlineView.webContents.getURL()).hostname; } catch { return; }
    // SAPISID is written halfway through Google's redirects; the page is not done until it is back.
    if (host !== "music.youtube.com" || !(await youtubeSignedIn().catch(() => false))) return;
    if (onlineViewMode === "login") sendToMainWindow("browser:signed-in");
  }

  /** One watcher on the sign-in cookie: the page re-reads the account when it appears or goes. */
  function watchOnlineSignIn() {
    if (onlineCookieWatch) return;
    onlineCookieWatch = true;
    session.fromPartition(ONLINE_PARTITION).cookies.on("changed", (_event, cookie) => {
      if (cookie.name !== "SAPISID" || !/(^|\.)youtube\.com$/i.test(cookie.domain ?? "")) return;
      sendToMainWindow("browser:account-changed");
      void checkOnlineSignIn();
    });
  }

  /** The embedded page itself, on music.youtube.com and open as the web player. */
  const trustedOnlineIpcSender = (event: IpcMainEvent) => {
    // A view open only to sign in plays nothing here: its reports never reach the player.
    if (event.sender !== onlineView?.webContents || onlineViewMode !== "web") return false;
    const senderFrame = event.senderFrame;
    if (!senderFrame) return false;
    try { return new URL(senderFrame.url).origin === "https://music.youtube.com"; }
    catch { return false; }
  };

  return {
    /** The view, or null while the page is closed. Its page may already be destroyed. */
    current: () => onlineView,
    trustedOnlineIpcSender,
    open: openOnlineView,
    destroy: destroyOnlineView,
    clampBounds: clampOnlineViewBounds,
    scheduleBoundsResync: scheduleOnlineBoundsResync,
    emitBrowserState,
    openLinkExternally: openOnlineLinkExternally,
    /** The embedded page follows the main page's zoom. */
    setZoomFactor(zoom: number) {
      if(onlineView&&!onlineView.webContents.isDestroyed())onlineView.webContents.setZoomFactor(zoom);
    },
    openSearch: (query: string) => {
      const target = `https://music.youtube.com/search?q=${encodeURIComponent(query)}`;
      if (!onlineView || onlineView.webContents.isDestroyed() || !onlineNavigationAllowed(target)) return false;
      void onlineView.webContents.loadURL(target).catch(() => undefined);
      return true;
    },
    // Signing out is the embedded browser's: its view closes and its whole session is cleared.
    signOut: async () => {
      destroyOnlineView();
      watchOnlineSignIn();
      await session.fromPartition(ONLINE_PARTITION).clearStorageData();
      writeLog("INFO", "YouTube sign-out: the embedded session was cleared");
    },
    setAnalysisConfig(next: typeof onlineAnalysisConfig) {
      onlineAnalysisConfig = next;
      if (onlineView && !onlineView.webContents.isDestroyed())
        onlineView.webContents.send("online:analysis-config", onlineAnalysisConfig);
    },
    setVolume(volume: number, muted: boolean) {
      onlineVolume = Math.max(0, Math.min(1, Number(volume) || 0));
      onlineMuted = Boolean(muted);
      if (!onlineView || onlineView.webContents.isDestroyed()) return;
      void onlineView.webContents.executeJavaScript(onlineVolumeScript(onlineVolume, onlineMuted)).catch(() => undefined);
    },
    async outputStatus() {
      let status;
      try { status = await onlineView?.webContents.executeJavaScript("window.__auralisOutputStatus || null"); } catch {}
      return { label: onlineOutputLabel, deviceId: onlineOutputDeviceId, ...status };
    },
    selectOutput(label: string, useDefault: boolean) {
      const run = youtubeOutputQueue.catch(() => undefined).then(async () => {
        const contents = onlineView?.webContents;
        if (!contents || contents.isDestroyed()) {
          onlineOutputLabel = useDefault ? "default" : label;
          if (useDefault) onlineOutputDeviceId = "default";
          return { ok:true, deferred:true };
        }
        try {
          return await applyOnlineOutputSelection(contents, label, useDefault, true);
        } catch (error) { return {ok:false,error:error instanceof Error ? error.message : String(error)}; }
      });
      youtubeOutputQueue = run;
      return run;
    }
  };
}
