/**
 * The online page's tabs. YouTube Music is one tab for two sources: the
 * stream source ("youtube-stream", the player plays it) and the embedded web
 * player ("youtube"), which also hosts the Google sign-in the stream source
 * reads. The tab is on when either source is.
 */
export type OnlineTab = { id: OnlineProviderId; enabled: boolean; stream: boolean };

export const onlineTabsOf = (providers: OnlineProviderInfo[]): OnlineTab[] => {
  const stream = providers.find(item => item.id === "youtube-stream");
  const web = providers.find(item => item.id === "youtube");
  const tabs = providers.flatMap((item): OnlineTab[] => {
    if (item.id === "youtube-stream" && web) return [];
    if (item.id === "youtube") return [{ id: "youtube", enabled: item.enabled || Boolean(stream?.enabled), stream: Boolean(stream?.enabled) }];
    return [{ id: item.id, enabled: item.enabled, stream: item.capabilities.playback === "stream" }];
  });
  // YouTube Music comes first (user, 2.18.44); the rest keep the registry's order.
  const isYoutube = (tab: OnlineTab) => tab.id === "youtube" || tab.id === "youtube-stream";
  return [...tabs.filter(isYoutube), ...tabs.filter(tab => !isYoutube(tab))];
};

/** A switched-off YouTube Music tab asks about the stream source: it is the tab's main mode. */
export const consentFor = (id: OnlineProviderId): OnlineProviderId => id === "youtube" ? "youtube-stream" : id;

/**
 * The merged YouTube Music tab's mode ("web" or "stream", remembered). Before
 * it was one tab, the page remembered which of the two YouTube tabs was open:
 * the web tab ("youtube") keeps the web player, everyone else gets the stream.
 */
export const youtubeWebModeFrom = (storedMode: string | null, legacyProvider: string | null) =>
  storedMode === "web" || storedMode === "stream" ? storedMode === "web" : legacyProvider === "youtube";
