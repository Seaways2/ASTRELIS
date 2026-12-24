import { app, safeStorage } from "electron";
import path from "node:path";
import { EncryptedSessionFile } from "./online/EncryptedSessionFile";
import { loadKugouApi } from "./online/kugou/loader";
import { validateKugouSession } from "./online/providers/kugou";
import { validateQqSession } from "./online/providers/qq";
import { loadQqApi } from "./online/qq/loader";
import { createDefaultOnlineRegistry } from "./online/registry";
import { StreamUrlCache } from "./online/streamUrlCache";
import { createYouTubeStreamHost, type YouTubeStreamHost } from "./online/youtube/electronHost";
import { youtubeSignedIn, type OnlineView } from "./onlineView";

export interface OnlineSourcesDeps {
  online: Pick<OnlineView, "openSearch" | "signOut">;
  writeLog(level: string, message: string): void;
}

export type OnlineSources = ReturnType<typeof createOnlineSources>;

/** The online sources and what each one is given: its session file, its API loader, or the embedded YouTube view. */
export function createOnlineSources({ online, writeLog }: OnlineSourcesDeps) {
  /** The YouTube stream source's network session and sandbox page; created on its first use only. */
  let youtubeStreamHost: YouTubeStreamHost | undefined;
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
  return {
    onlineRegistry, onlineStreamCache,
    // Either YouTube source keeps the embedded view in use: the stream source signs in through it, the web player is it.
    youtubeEnabled: () => onlineRegistry.isEnabled("youtube") || onlineRegistry.isEnabled("youtube-stream"),
    // The hidden sandbox page of the YouTube stream source goes with the app.
    dispose: () => youtubeStreamHost?.dispose()
  };
}
