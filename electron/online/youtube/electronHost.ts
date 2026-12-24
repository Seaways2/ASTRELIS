/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/sandbox.cjs (the hidden page: local answers, dead proxy,
 * refused permissions) and sources/ytm/main/index.ts (an in-memory network
 * partition on the system proxy, credentials omitted).
 *
 * The Electron half of the YouTube Music stream source. Built by onlineSources.ts the
 * first time the source is used (registry descriptor `create`), never at
 * startup. Cannot run outside Electron, so it is kept small; the logic around
 * it is in the provider, sandbox.ts, poToken.ts and electronNet.ts, which the
 * tests drive with fakes.
 */
import { BrowserWindow, net, session } from "electron";
import { importEsm } from "../esmImport";
import type { YouTubeLibrary, YouTubeStreamProviderDeps } from "../providers/youtubeStream";
import { SANDBOX_ORIGIN, createElectronStreamFetch, createSandboxSetup } from "./electronNet";
import { createApiFetch } from "./network";
import type { BotGuardLibrary } from "./poToken";
import { createYouTubeSandbox, type SandboxPage } from "./sandbox";

/** In-memory partitions (no "persist:"): nothing Google sets survives a restart. */
const NETWORK_PARTITION = "auralis-youtube-stream";
const SANDBOX_PARTITION = "auralis-youtube-sandbox";

export interface YouTubeStreamHostOptions {
  /** The embedded tab's SAPISID check, shared with the "youtube" provider. */
  hasLoginCookie(): Promise<boolean>;
  /** Signs the embedded browser out: its view closes and its session is cleared. */
  signOut(): Promise<void>;
  writeLog(level: string, message: string): void;
}

export interface YouTubeStreamHost {
  deps(): YouTubeStreamProviderDeps;
  /** Closes the sandbox page for good (app quitting). */
  dispose(): void;
}

export function createYouTubeStreamHost({ hasLoginCookie, signOut, writeLog }: YouTubeStreamHostOptions): YouTubeStreamHost {
  let closed = false;
  let proxied: Promise<void> | null = null;
  const networkSession = () => session.fromPartition(NETWORK_PARTITION, { cache: false });
  const embeddedSession = () => session.fromPartition("persist:auralis-online");

  const apiFetch = createApiFetch(async (url, init) => {
    // Like the embedded tab, YouTube is reached through the system proxy.
    proxied ??= networkSession().setProxy({ mode: "system" }).catch(() => undefined);
    await proxied;
    // No cookie jar: the account goes only as the explicit header of a library read.
    return networkSession().fetch(url, { ...init, credentials: "omit" });
  });

  // Retried on the next page after a failure (electronNet.ts), so one bad
  // setProxy does not leave the source unable to play until a restart.
  const configureSandbox = createSandboxSetup(() => session.fromPartition(SANDBOX_PARTITION, { cache: false }));

  const openPage = async (): Promise<SandboxPage> => {
    await configureSandbox();
    const window = new BrowserWindow({
      show: false, width: 400, height: 300, skipTaskbar: true, focusable: false,
      webPreferences: {
        partition: SANDBOX_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        // No preload: the page gets nothing from the app.
        // The player code and BotGuard wait on timers, which must run while hidden.
        backgroundThrottling: false,
        devTools: false,
        spellcheck: false,
        disableDialogs: true
      }
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", event => event.preventDefault());
    contents.on("will-redirect", event => event.preventDefault());
    contents.on("will-attach-webview", event => event.preventDefault());
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    contents.setAudioMuted(true);
    contents.on("render-process-gone", (_event, details) => {
      writeLog("ERROR", `YouTube sandbox page ended: ${details.reason}`);
      if (!window.isDestroyed()) window.destroy();
    });
    try {
      await window.loadURL(SANDBOX_ORIGIN);
    } catch (error) {
      window.destroy();
      throw error;
    }
    writeLog("INFO", "YouTube sandbox page opened");
    return {
      run: code => contents.executeJavaScript(code, false),
      isDestroyed: () => window.isDestroyed(),
      destroy: () => window.destroy()
    };
  };

  const sandbox = createYouTubeSandbox({ openPage, isAllowed: () => !closed });
  const streamFetch = createElectronStreamFetch(options => net.request(options), networkSession);

  return {
    deps: () => ({
      loadLibrary: () => importEsm<YouTubeLibrary>("youtubei.js"),
      loadBotGuard: async (): Promise<BotGuardLibrary> => {
        const [botguard, utils] = await Promise.all([
          importEsm<Pick<BotGuardLibrary, "getChallenge">>("bgutils-js/botguard"),
          importEsm<Pick<BotGuardLibrary, "buildURL" | "getHeaders">>("bgutils-js/utils")
        ]);
        return { getChallenge: botguard.getChallenge, buildURL: utils.buildURL, getHeaders: utils.getHeaders };
      },
      apiFetch,
      sandbox,
      streamFetch: (url, method, headers, options) => streamFetch(url, method, headers, options),
      hasLoginCookie,
      signOut,
      // Read here, in main, for library requests only; the provider never returns or logs them.
      accountCookies: async () => (await embeddedSession().cookies.get({ domain: "youtube.com" })).map(({ name, value }) => ({ name, value })),
      accountUserAgent: () => embeddedSession().getUserAgent(),
      writeLog
    }),
    dispose() {
      closed = true;
      sandbox.destroy();
    }
  };
}
