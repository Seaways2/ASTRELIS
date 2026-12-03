import * as neteaseApi from "../../neteaseApi";
import type { NeteasePlaylistItem, NeteaseSearchItem } from "../../neteaseApi";
import {
  OnlineError,
  type OnlineAccount,
  type OnlineProvider,
  type OnlineProviderCapabilities,
  type OnlineSong,
  type QrLoginPoll
} from "../OnlineProvider";

export const NETEASE_CAPABILITIES: OnlineProviderCapabilities = Object.freeze({
  playback: "stream",
  login: Object.freeze(["qr"] as const),
  search: true,
  searchPaging: true,
  searchRequiresLogin: false,
  library: true,
  playlistTracks: true,
  lyrics: true
});

/** The neteaseApi.ts functions this wrapper uses; tests pass a fake. */
export type NeteaseApi = Pick<typeof neteaseApi,
  "getNeteaseLoginStatus" | "createNeteaseQr" | "checkNeteaseQr" | "logoutNetease" | "searchNeteasePage"
  | "getNeteasePlaylists" | "getNeteasePlaylistTracks" | "resolveNeteaseStream" | "getNeteaseLyrics">;

// neteaseApi.ts fills gaps with Chinese placeholders; the renderer shows its
// own localized ones for an empty field instead.
const PLACEHOLDERS = new Set(["未知曲目", "未知艺术家", "未知专辑", "未命名歌单"]);
const text = (value: string) => PLACEHOLDERS.has(value) ? "" : value;

/** NetEase ids are positive integers that fit a JavaScript number. */
export const isNeteaseMediaId = (id: string) => /^[1-9]\d{0,17}$/.test(id) && Number.isSafeInteger(Number(id));

// The CDN hosts seen for NetEase audio. Not verified as complete: in this
// version an unlisted host is only logged (streamHostPolicy "log").
const NETEASE_CDN = /(^|\.)(126\.net|127\.net|163\.com|163cn\.tv|netease\.com)$/i;

const song = (item: NeteaseSearchItem): OnlineSong => ({
  provider: "netease",
  id: String(item.id),
  name: text(item.name),
  artist: text(item.artist),
  album: text(item.album),
  coverUrl: item.coverUrl,
  duration: item.duration
});

// The QR states NetEase reports: 800 expired, 801 waiting, 802 scanned, 803 confirmed.
const QR_STATES: Record<number, QrLoginPoll["state"]> = { 800: "expired", 801: "waiting", 802: "scanned", 803: "confirmed" };

const STREAM_HEADERS = Object.freeze({
  Referer: "https://music.163.com/",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36"
});

// A playlist's first page loads up to 1000 tracks in one request (as before
// the provider interface); later pages of the same playlist come from here.
const PLAYLIST_CHUNK = 1000;
const PLAYLIST_CACHE_MS = 2 * 60_000;

export function createNeteaseProvider(api: NeteaseApi = neteaseApi, now: () => number = Date.now): OnlineProvider {
  const playlistCache = new Map<string, { songs: NeteaseSearchItem[]; expiresAt: number }>();
  const account = async (): Promise<OnlineAccount> => {
    const status = await api.getNeteaseLoginStatus();
    return {
      loggedIn: Boolean(status.loggedIn),
      userId: status.userId ? String(status.userId) : "",
      nickname: status.nickname,
      avatarUrl: status.avatarUrl
    };
  };
  const requireMediaId = (id: string) => {
    if (!isNeteaseMediaId(id)) throw new OnlineError("INVALID_INPUT", "invalid NetEase id");
    return Number(id);
  };
  return {
    id: "netease",
    capabilities: NETEASE_CAPABILITIES,
    isValidMediaId: isNeteaseMediaId,
    allowStreamHost: host => NETEASE_CDN.test(host),
    streamHostPolicy: "log",
    account,
    async startQrLogin(method) {
      if (method !== "qr") throw new OnlineError("UNSUPPORTED", `NetEase has no ${method} login`);
      const { key, qrImage, qrUrl } = await api.createNeteaseQr();
      return { key, method, qrImage: qrImage || undefined, qrUrl: qrUrl || undefined };
    },
    async pollQrLogin(key) {
      const result = await api.checkNeteaseQr(key);
      // Unknown codes keep the code on screen, as the page did before.
      const state = QR_STATES[result.code] ?? "waiting";
      if (state !== "confirmed") return { state };
      // 803 without a cookie means NetEase confirmed but the session was not usable.
      if (!result.loggedIn) return { state: "failed", message: "UPSTREAM" };
      const signedIn = await account().catch(() => null);
      return { state, account: signedIn?.loggedIn ? signedIn : { loggedIn: true, userId: "", nickname: "", avatarUrl: "" } };
    },
    async logout() {
      playlistCache.clear();
      await api.logoutNetease();
    },
    async search(query, { limit, offset }) {
      const { songs, total } = await api.searchNeteasePage(query, limit, offset);
      return { items: songs.map(song), offset, hasMore: songs.length > 0 && offset + songs.length < total };
    },
    async playlists() {
      try {
        return (await api.getNeteasePlaylists()).map((playlist: NeteasePlaylistItem) => ({
          provider: "netease" as const,
          id: String(playlist.id),
          name: text(playlist.name),
          coverUrl: playlist.coverUrl,
          trackCount: playlist.trackCount,
          liked: playlist.liked
        }));
      } catch (error) {
        // neteaseApi.ts reports a missing login only through this message.
        if (error instanceof Error && error.message === "请先登录网易云音乐") throw new OnlineError("LOGIN_REQUIRED");
        throw error;
      }
    },
    async playlistTracks(id, { limit, offset }) {
      const numeric = requireMediaId(id);
      let cached = playlistCache.get(id);
      if (offset === 0 || !cached || cached.expiresAt <= now()) {
        if (offset === 0 || offset < PLAYLIST_CHUNK) {
          cached = { songs: await api.getNeteasePlaylistTracks(numeric, PLAYLIST_CHUNK, 0), expiresAt: now() + PLAYLIST_CACHE_MS };
          playlistCache.set(id, cached);
          // Only a few playlists are browsed at once.
          while (playlistCache.size > 8) playlistCache.delete(playlistCache.keys().next().value as string);
        } else cached = undefined;
      }
      if (cached && offset < cached.songs.length) {
        const items = cached.songs.slice(offset, offset + limit);
        const hasMore = offset + items.length < cached.songs.length || cached.songs.length >= PLAYLIST_CHUNK;
        return { items: items.map(song), offset, hasMore };
      }
      // Past the first 1000 tracks (or past the end of a short playlist).
      if (cached && cached.songs.length < PLAYLIST_CHUNK) return { items: [], offset, hasMore: false };
      const songs = await api.getNeteasePlaylistTracks(numeric, limit, offset);
      return { items: songs.map(song), offset, hasMore: songs.length >= limit };
    },
    async resolveStream(id) {
      let url: string;
      try { url = await api.resolveNeteaseStream(requireMediaId(id)); }
      catch (error) {
        // Only a trial clip (an account without VIP or the purchase): said so, not played as the song.
        if (error instanceof Error && error.name === "NeteasePreviewOnlyError") throw new OnlineError("PREVIEW_ONLY");
        throw error;
      }
      return { url, headers: { ...STREAM_HEADERS }, preview: false };
    },
    async lyrics(id) {
      return api.getNeteaseLyrics(requireMediaId(id));
    }
  };
}
