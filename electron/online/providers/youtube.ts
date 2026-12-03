import { OnlineError, type OnlineProvider, type OnlineProviderCapabilities } from "../OnlineProvider";

/**
 * YouTube Music stays an embedded web page: the page plays the audio itself
 * (Web Direct), signs in through Google inside the view, and this provider
 * only describes it. No YouTube API package and no stream extraction.
 */
export const YOUTUBE_CAPABILITIES: OnlineProviderCapabilities = Object.freeze({
  playback: "embedded",
  login: Object.freeze(["embedded-web"] as const),
  search: true,
  searchPaging: false,
  searchRequiresLogin: false,
  library: false,
  playlistTracks: false,
  lyrics: false
});

export interface YouTubeProviderDeps {
  /**
   * Whether the embedded view's session (persist:auralis-online) holds a
   * SAPISID cookie for youtube.com. Answers a boolean only: the cookie value
   * is never read out, stored or sent anywhere.
   */
  hasLoginCookie(): Promise<boolean>;
  /** Shows a YouTube Music search in the embedded view; false when the view is not open. */
  openSearch(query: string): boolean;
}

export const isYouTubeVideoId = (id: string) => /^[A-Za-z0-9_-]{11}$/.test(id);

export function createYouTubeProvider(deps: YouTubeProviderDeps): OnlineProvider {
  return {
    id: "youtube",
    capabilities: YOUTUBE_CAPABILITIES,
    isValidMediaId: isYouTubeVideoId,
    async account() {
      const loggedIn = await deps.hasLoginCookie().catch(() => false);
      return { loggedIn, userId: "", nickname: "", avatarUrl: "" };
    },
    async search(query, { offset }) {
      if (!deps.openSearch(query)) throw new OnlineError("UNSUPPORTED", "the YouTube view is not open");
      return { items: [], offset, hasMore: false, embedded: true };
    }
  };
}
