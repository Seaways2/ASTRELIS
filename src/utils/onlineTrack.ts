import type { OnlineProviderId } from "../../electron/online/OnlineProvider";

type OnlineTrackLike = { onlineSource?: { provider: string; id: string } | null; format?: string } | null | undefined;

/**
 * A queue entry streamed from an online source. These always play through
 * Web Audio (never the Native/VST/HDMI routes), switch without a fade and
 * are never prefetched. Tracks queued before the provider interface carry
 * only format "NETEASE", so that still counts.
 */
export const isOnlineStreamTrack = (track: OnlineTrackLike): boolean =>
  Boolean(track?.onlineSource) || track?.format === "NETEASE";

/** The address the main process serves the stream at; no query, no credentials. */
export const onlineStreamUrl = (provider: OnlineProviderId, id: string) => `auralis-online://${provider}/${encodeURIComponent(id)}`;

/** Queue id: "netease-<id>" as before, and the same pattern for later providers. */
export const onlineTrackId = (provider: OnlineProviderId, id: string) => `${provider}-${id}`;

/**
 * Shown in the format column; NetEase keeps "NETEASE" so saved state reads the
 * same. The YouTube stream source shows "YOUTUBE": the column names where the
 * track comes from, and isOnlineStreamTrack goes by onlineSource, not this.
 */
export const onlineTrackFormat = (provider: OnlineProviderId) => provider === "youtube-stream" ? "YOUTUBE" : provider.toUpperCase();
