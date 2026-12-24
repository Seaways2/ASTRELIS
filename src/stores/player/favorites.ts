import type { Track } from "../../types/audio";
import { isOnlineStreamTrack } from "../../utils/onlineTrack";

const FAVORITES_STORAGE_KEY = "auralis.library.favorites.v1";
export const FAVORITES_V2_STORAGE_KEY = "auralis.library.favorites.v2";
const validMediaFavoriteKey = (value: string) => /^media:[a-f0-9]{64}$/.test(value);

const legacyFavoriteTrackKey = (track: Pick<Track, "sourcePath" | "nativePath" | "format" | "onlineSource">) => {
  // Online streams have no local file to key a favourite on (the format test
  // keeps older entries whose format was written in another letter case).
  const localPath = track.sourcePath || (!isOnlineStreamTrack(track) && !/^(NETEASE|STREAM)$/i.test(track.format) ? track.nativePath : "");
  if (!localPath) return "";
  return `path:${localPath.trim().replace(/\//g, "\\").toLowerCase()}`;
};

export const favoriteTrackKey = (track: Pick<Track, "mediaId" | "sourcePath" | "nativePath" | "format" | "onlineSource">) =>
  track.mediaId ? `media:${track.mediaId}` : legacyFavoriteTrackKey(track);

export const storedFavoriteTrackKeys = (() => {
  try {
    const currentRaw = localStorage.getItem(FAVORITES_V2_STORAGE_KEY);
    const legacyRaw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    // Once v2 exists it is authoritative. Re-merging the read-only v1 backup here
    // would resurrect favorites that the user has explicitly removed from v2.
    const stored = JSON.parse(currentRaw !== null ? currentRaw : (legacyRaw || "[]"));
    return Array.from(new Set((Array.isArray(stored) ? stored : []).filter((item): item is string => typeof item === "string"
      && (item.startsWith("path:") || validMediaFavoriteKey(item)))));
  } catch {
    return [];
  }
})();

export const migrateFavoriteTrackKeys = (tracks: Track[], keys: string[]) => {
  const mediaByLegacyPath = new Map(tracks
    .filter(track => track.mediaId)
    .map(track => [legacyFavoriteTrackKey(track), `media:${track.mediaId}`] as const)
    .filter(([legacy]) => legacy));
  const migrated = Array.from(new Set(keys.map(key => mediaByLegacyPath.get(key) || key)));
  localStorage.setItem(FAVORITES_V2_STORAGE_KEY, JSON.stringify(migrated.filter(validMediaFavoriteKey)));
  return migrated;
};
