import { ipcMain } from "electron";
import { OnlineError, onlineErrorCode, type OnlineErrorCode, type OnlineProviderId } from "../online/OnlineProvider";
import { parseBoolean, parseLoginMethod, parsePage, parseQuery, parseTicket } from "../online/onlineInput";
import { redactOnlineCredentials } from "../online/redact";
import type { OnlineRegistry } from "../online/registry";
import { createOnlineStreamUrl } from "../online/streamProtocol";
import type { StreamUrlCache } from "../online/streamUrlCache";

export interface OnlineSourceIpcDeps {
  registry: OnlineRegistry;
  streamCache: Pick<StreamUrlCache, "get" | "clear">;
  trustedCacheRequest(event: Electron.IpcMainInvokeEvent): boolean;
  writeLog(level: string, message: string): void;
  /** After a switch changed (main closes the embedded YouTube view when both YouTube switches are off). */
  onEnabledChanged?(provider: OnlineProviderId, enabled: boolean): void;
}

/**
 * The "source:" prefix keeps these apart from "online:", which belongs to the
 * embedded YouTube page's own preload and is checked against that view.
 */
export const ONLINE_SOURCE_CHANNELS = [
  "source:list", "source:set-enabled", "source:account", "source:login-start", "source:login-poll", "source:login-cancel",
  "source:logout", "source:search", "source:playlists", "source:playlist-tracks", "source:prepare", "source:lyrics"
] as const;
type Channel = typeof ONLINE_SOURCE_CHANNELS[number];

// Expected outcomes the renderer explains itself; everything else is worth a log line.
const QUIET: ReadonlySet<OnlineErrorCode> = new Set(["INVALID_INPUT", "DISABLED", "UNSUPPORTED", "LOGIN_REQUIRED"]);

export function registerOnlineSourceIpc({ registry, streamCache, trustedCacheRequest, writeLog, onEnabledChanged }: OnlineSourceIpcDeps) {
  /**
   * Every source:* channel goes through here. Only the main window's top frame
   * may use them (an embedded page or a sub-frame cannot), and replies carry an
   * OnlineErrorCode, never upstream text: that may hold URLs or cookies and
   * goes, redacted, to the log only.
   */
  const handle = (channel: Channel, run: (...args: unknown[]) => Promise<Record<string, unknown>>) =>
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
      try {
        return { ...(await run(...args)), ok: true };
      } catch (error) {
        const code = onlineErrorCode(error);
        if (!QUIET.has(code)) {
          const detail = error instanceof Error ? error.message : String(error);
          writeLog("ERROR", redactOnlineCredentials(`Online source ${channel} failed (${code}): ${detail}`));
        }
        return { ok: false, error: code };
      }
    });
  const providerId = (value: unknown): OnlineProviderId => {
    if (!registry.has(value)) throw new OnlineError("INVALID_INPUT", "unknown provider");
    return value;
  };
  const mediaId = (provider: OnlineProviderId, value: unknown): string => {
    if (!registry.isValidMediaId(provider, value)) throw new OnlineError("INVALID_INPUT", "invalid media id");
    return value;
  };
  const playlistId = (provider: OnlineProviderId, value: unknown): string => {
    if (!registry.isValidPlaylistId(provider, value)) throw new OnlineError("INVALID_INPUT", "invalid playlist id");
    return value;
  };

  handle("source:list", async () => ({ providers: registry.list() }));
  handle("source:set-enabled", async (provider, enabled) => {
    const id = providerId(provider), on = parseBoolean(enabled);
    registry.setEnabled(id, on);
    if (!on) streamCache.clear(id);
    onEnabledChanged?.(id, on);
    return {};
  });
  handle("source:account", async provider => ({ account: await registry.account(providerId(provider)) }));
  handle("source:login-start", async (provider, method) => {
    const { ticket, method: started, qrImage, qrUrl, expiresAt } = await registry.startLogin(providerId(provider), parseLoginMethod(method));
    return { ticket, method: started, qrImage, qrUrl, expiresAt };
  });
  handle("source:login-poll", async ticket => {
    const { state, message, account, provider } = await registry.pollLogin(parseTicket(ticket));
    // URLs resolved anonymously may give only trial clips; a new login resolves again.
    if (state === "confirmed" && provider) streamCache.clear(provider);
    return { state, message, account };
  });
  handle("source:login-cancel", async ticket => {
    registry.cancelLogin(parseTicket(ticket));
    return {};
  });
  handle("source:logout", async provider => {
    const id = providerId(provider);
    await registry.logout(id);
    streamCache.clear(id);
    return {};
  });
  handle("source:search", async (provider, query, page) =>
    ({ page: await registry.search(providerId(provider), parseQuery(query), parsePage(page)) }));
  handle("source:playlists", async provider => ({ playlists: await registry.playlists(providerId(provider)) }));
  handle("source:playlist-tracks", async (provider, id, page) => {
    const source = providerId(provider);
    return { page: await registry.playlistTracks(source, playlistId(source, id), parsePage(page, 50)) };
  });
  handle("source:prepare", async (provider, id) => {
    const source = providerId(provider), track = mediaId(source, id);
    if (!registry.streamProvider(source)) throw new OnlineError("UNSUPPORTED", `${source} is not a stream source`);
    // Resolving once here proves the track is playable and leaves the URL in
    // the cache for the media element's first request. A provider that opens
    // its streams itself (YouTube) warms its own plan instead.
    const stream = registry.opensStreams(source) ? await registry.prepareStream(source, track) : await streamCache.get(source, track);
    writeLog("INFO", `Online prepare ${source}/${track}: ready${stream.preview ? " (preview)" : ""}`);
    return { url: createOnlineStreamUrl(source, track), preview: stream.preview };
  });
  handle("source:lyrics", async (provider, id) => {
    const source = providerId(provider);
    return { lyrics: await registry.lyrics(source, mediaId(source, id)) };
  });
}
