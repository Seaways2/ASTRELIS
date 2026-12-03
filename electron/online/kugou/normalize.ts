/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/kugou/core/kugouProvider.ts (valueOf, audioUrlOf, listOf, coverOf,
 * hashOf, normalizeArtists, normalizeKugouSong, the preview and encrypted
 * format checks, the user-library filters) and sources/kugou/core/kugouRequests.ts
 * (the legacy play-info address).
 *
 * KuGou's answers as the app's own objects. Pure functions, no I/O: every
 * field the renderer sees is built here from upstream bodies, so a token or
 * device id in an answer never travels further.
 */
import type { OnlinePlaylist, OnlineSong } from "../OnlineProvider";

type Raw = unknown;
const record = (value: Raw): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** The first of `keys` that is present (not undefined or null). */
export const valueOf = (raw: Raw, ...keys: string[]): unknown => {
  const object = record(raw);
  if (!object) return undefined;
  for (const key of keys) if (object[key] !== undefined && object[key] !== null) return object[key];
  return undefined;
};

const text = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
const finite = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
};

export const dataOf = (raw: Raw): unknown => {
  const object = record(raw);
  const body = record(object?.body);
  return object?.data ?? body?.data ?? object?.body ?? raw;
};

const LIST_KEYS = ["lists", "list", "info", "songs", "song_list", "songlist", "songList", "audios", "data", "result"];
/** The first array in KuGou's nested envelopes (breadth first). */
export const listOf = (raw: Raw): unknown[] => {
  const queue: unknown[] = [dataOf(raw)];
  const visited = new Set<object>();
  while (queue.length) {
    const current = queue.shift();
    if (Array.isArray(current)) return current;
    const object = record(current);
    if (!object || visited.has(object)) continue;
    visited.add(object);
    for (const key of LIST_KEYS) {
      const value = object[key];
      if (Array.isArray(value)) return value;
      if (record(value)) queue.push(value);
    }
  }
  return [];
};

/** KuGou's numbers for "how many": the answer's total, when it gives one. */
export const totalOf = (raw: Raw): number | undefined => {
  const data = dataOf(raw);
  for (const value of [valueOf(data, "total", "list_count", "total_count", "count"), valueOf(raw, "total")]) {
    const number = finite(value);
    if (number !== undefined && number >= 0) return number;
  }
  return undefined;
};

// ---- Song ids -------------------------------------------------------------

/**
 * A KuGou track as one id: `<hash>_<albumId>_<albumAudioId>`. The hash alone
 * names the file; the album ids help /song/url find the licensed copy (0 when
 * unknown). It travels in auralis-online://kugou/<id>, so only letters,
 * digits and underscores.
 */
const SONG_ID = /^([0-9A-Za-z]{8,64})(?:_(\d{1,20})_(\d{1,20}))?$/;
export const isKugouSongId = (id: string) => SONG_ID.test(id);
export interface KugouSongRef { hash: string; albumId: string; albumAudioId: string }
export const parseKugouSongId = (id: string): KugouSongRef | null => {
  const match = SONG_ID.exec(id);
  if (!match) return null;
  return { hash: match[1].toUpperCase(), albumId: match[2] && match[2] !== "0" ? match[2] : "", albumAudioId: match[3] && match[3] !== "0" ? match[3] : "" };
};
const idDigits = (value: unknown) => {
  const digits = text(value);
  return /^\d{1,20}$/.test(digits) ? digits : "0";
};
export const kugouSongId = (hash: string, albumId: unknown, albumAudioId: unknown) => {
  const ids = [idDigits(albumId), idDigits(albumAudioId)];
  return ids.every(id => id === "0") ? hash : `${hash}_${ids[0]}_${ids[1]}`;
};

/** global_collection_id ("collection_3_…_0"), or a numeric list id. */
export const isKugouPlaylistId = (id: string) => /^[0-9A-Za-z_]{1,100}$/.test(id);

// ---- Songs ------------------------------------------------------------------

const COVER_SIZE = 480;
/** An https cover address at a fixed size, or "". */
export const coverOf = (raw: Raw): string => {
  const item = record(raw);
  const value = valueOf(item?.album_info, "sizable_cover", "cover")
    ?? valueOf(record(item?.audio_info)?.trans_param, "union_cover")
    ?? valueOf(item?.trans_param, "union_cover")
    ?? valueOf(raw, "sizable_cover", "Image", "image", "img", "pic", "imgurl", "cover", "sizable_avatar");
  const cover = text(value).replace("{size}", String(COVER_SIZE));
  if (!cover) return "";
  if (/^\d{8,}\.(?:jpe?g|png|webp)$/i.test(cover)) return `https://c1.kgimg.com/stdmusic/${COVER_SIZE}/${cover.slice(0, 8)}/${cover}`;
  const secure = cover.startsWith("//") ? `https:${cover}` : cover.replace(/^http:/i, "https:");
  try { return new URL(secure).protocol === "https:" ? secure : ""; } catch { return ""; }
};

export const hashOf = (raw: Raw): string => {
  const value = valueOf(raw, "FileHash", "fileHash", "hash", "Hash", "audio_hash")
    ?? valueOf(record(raw)?.audio_info, "hash", "hash_128");
  const hash = text(value).toUpperCase();
  return /^[0-9A-Z]{8,64}$/.test(hash) ? hash : "";
};

const artistsOf = (raw: Raw): string[] => {
  const singers = valueOf(raw, "Singers", "singers", "singerinfo", "authors");
  if (Array.isArray(singers)) {
    const names = singers.map(singer => text(valueOf(valueOf(singer, "base") ?? singer, "name", "author_name", "singername"))).filter(Boolean);
    if (names.length) return names;
  }
  return text(valueOf(raw, "SingerName", "singername", "author_name", "Singer")).split(/[、,&/]/).map(name => name.trim()).filter(Boolean);
};

/** "Artist - Title" (playlist rows name the file this way) when no artist list came with it. */
const splitTitle = (rawTitle: string, artists: string[]) => {
  const combined = /^(.+?)\s+-\s+(.+)$/u.exec(rawTitle);
  if (!combined || artists.length) return { title: rawTitle, artists };
  return { title: combined[2].trim(), artists: combined[1].split(/[、,&/]/).map(name => name.trim()).filter(Boolean) };
};

export function kugouSong(raw: Raw): OnlineSong | null {
  const hash = hashOf(raw);
  if (!hash) return null;
  const item = record(raw) ?? {};
  const base = record(item.base) ?? {};
  const audioInfo = record(item.audio_info) ?? {};
  const album = record(valueOf(item, "album_info", "albuminfo")) ?? {};
  const rawTitle = text(valueOf(item, "SongName", "songname", "songName", "OriSongName", "FileName", "filename", "name", "audio_name")
    ?? valueOf(audioInfo, "ori_audio_name", "audio_name") ?? valueOf(base, "audio_name", "songname"));
  const { title, artists } = splitTitle(rawTitle, artistsOf(item));
  const durationValue = finite(valueOf(item, "Duration", "duration", "timelen", "timelength", "time_length")
    ?? valueOf(audioInfo, "duration", "timelength", "duration_128")) ?? 0;
  // Search answers give seconds, playlist rows milliseconds.
  const duration = durationValue > 10_000 ? Math.round(durationValue / 1000) : Math.round(durationValue);
  const albumId = valueOf(item, "AlbumID", "album_id", "albumId") ?? valueOf(album, "album_id") ?? valueOf(base, "album_id");
  // MixSongID is the same number as album_audio_id in the answers seen so far.
  const albumAudioId = valueOf(item, "album_audio_id", "MixSongID", "mixsongid", "add_mixsongid") ?? valueOf(base, "album_audio_id", "mixsongid");
  return {
    provider: "kugou",
    id: kugouSongId(hash, albumId, albumAudioId),
    name: title,
    artist: artists.join(" / "),
    album: text(valueOf(item, "AlbumName", "album_name", "albumname") ?? valueOf(album, "album_name", "name") ?? valueOf(base, "album_name")),
    coverUrl: coverOf(item),
    duration: duration > 0 && duration < 100_000 ? duration : 0
  };
}

/** Songs in the answer's order; rows without a usable hash are left out. */
export const kugouSongs = (raw: Raw): { songs: OnlineSong[]; rawCount: number } => {
  const rows = listOf(raw);
  return { songs: rows.map(kugouSong).filter((song): song is OnlineSong => Boolean(song)), rawCount: rows.length };
};

// ---- The signed-in user's playlists ----------------------------------------

/** user_playlist mixes the account's playlists with the albums it saved (source 2 / musiclib_id). */
const isSavedAlbum = (raw: Raw) => Number(valueOf(raw, "source")) === 2 || valueOf(raw, "musiclib_id") !== undefined;
const isLikedList = (raw: Raw) => {
  const name = text(valueOf(raw, "name", "listname"));
  return name === "我喜欢" || name === "我喜欢的音乐" || Number(valueOf(raw, "listid", "list_id")) === 2;
};

export function kugouPlaylists(raw: Raw): OnlinePlaylist[] {
  return listOf(raw).flatMap(item => {
    if (isSavedAlbum(item)) return [];
    const id = text(valueOf(item, "global_collection_id", "specialid", "listid"));
    if (!isKugouPlaylistId(id)) return [];
    const count = finite(valueOf(item, "count", "song_count", "total"));
    return [{
      provider: "kugou" as const,
      id,
      name: text(valueOf(item, "name", "listname", "specialname")),
      coverUrl: coverOf(item),
      trackCount: count !== undefined && count >= 0 ? count : 0,
      liked: isLikedList(item)
    }];
  });
}

// ---- Account ----------------------------------------------------------------

export const kugouProfile = (raw: Raw) => {
  const data = dataOf(raw);
  const profile = valueOf(data, "user_info", "userinfo", "profile") ?? data;
  const vip = finite(valueOf(profile, "vip_type", "is_vip"));
  return {
    nickname: text(valueOf(profile, "nickname", "nick_name", "username")),
    avatarUrl: coverOf(profile) || (() => {
      const pic = text(valueOf(profile, "pic", "avatar")).replace(/^http:/i, "https:");
      return pic.startsWith("https://") ? pic : "";
    })(),
    vip: vip === undefined ? null : vip > 0
  };
};

// ---- Audio addresses ----------------------------------------------------------

/** One http(s) address; KuGou sometimes answers with an array or a comma-joined list of mirrors. */
export const audioUrlOf = (raw: unknown): string | undefined => {
  const values = Array.isArray(raw) ? raw : [raw];
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const candidate of value.split(/,\s*(?=https?:\/\/)/i)) {
      try {
        const protocol = new URL(candidate.trim()).protocol;
        if (protocol === "http:" || protocol === "https:") return candidate.trim();
      } catch { /* Not an address. */ }
    }
  }
  return undefined;
};

/**
 * A preview is a 30-60 s clip: about 0.5-1 MB at 128 kbps (and about the size
 * of a 30 s clip at 320 kbps). A full song is rarely under a minute, so 1 MB
 * is the line when the answer gives a size only.
 */
const PREVIEW_MAX_BYTES = 1_000_000;
// Below 64 kbps for the length the answer states: the file is shorter than the song (KuGou's lowest quality is 128 kbps).
const PREVIEW_MAX_BYTES_PER_SECOND = 8_000;
const tooSmall = (payload: Raw) => {
  const size = finite(valueOf(payload, "fileSize", "file_size", "filesize"));
  if (size === undefined || size <= 0) return false;
  if (size < PREVIEW_MAX_BYTES) return true;
  const length = finite(valueOf(payload, "timeLength", "time_length", "timelength"));
  // Lengths over 10000 are milliseconds, as in KuGou's track rows.
  const seconds = length !== undefined && length > 0 ? (length > 10_000 ? length / 1000 : length) : undefined;
  return seconds !== undefined && size / seconds < PREVIEW_MAX_BYTES_PER_SECOND;
};
const failProcess = (payload: Raw) => {
  const value = valueOf(payload, "fail_process");
  return Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
};
/** /song/url/new: only a positive priv_status with nothing marking a preview is the full track. */
export const isPrivilegedFullTrack = (payload: Raw) =>
  (finite(valueOf(payload, "priv_status")) ?? 0) > 0 && failProcess(payload).length === 0 && !tooSmall(payload);
/** /song/url: a purchase preview is marked "buy", or too small to be the track. */
export const isPurchasePreview = (payload: Raw) => failProcess(payload).includes("buy") || tooSmall(payload);

/**
 * The quality an answer really carries: KuGou silently answers a FLAC request
 * with an MP3 when that is all it gives this account. Its extension and bit
 * rate first, then the one asked for.
 */
export const actualQuality = (payload: Raw, url: string, requested: string) => {
  const extension = (text(valueOf(payload, "extName", "extname")) || (url.split(/[?#]/)[0] ?? "").split(".").pop() || "").toLowerCase();
  if (extension === "flac") return "flac";
  let bitrate = finite(valueOf(payload, "bitRate", "bitrate", "bit_rate"));
  if (bitrate !== undefined && bitrate >= 1000) bitrate /= 1000;
  if (bitrate !== undefined && bitrate > 0) return bitrate > 200 ? "320" : "128";
  return extension === "mp3" && requested === "flac" ? "320" : requested;
};

/** KuGou's encrypted containers, which the player cannot decode. */
const ENCRYPTED_EXTENSIONS = new Set(["kgm", "kgma", "vpr", "mflac", "mgg"]);
export const isEncryptedAudio = (url: string, payload?: Raw) => {
  const extension = text(valueOf(payload, "extName", "extname")).toLowerCase();
  if (ENCRYPTED_EXTENSIONS.has(extension)) return true;
  const pathname = url.split(/[?#]/)[0] ?? "";
  const dot = pathname.lastIndexOf(".");
  return dot >= 0 && ENCRYPTED_EXTENSIONS.has(pathname.slice(dot + 1).toLowerCase());
};

/** KuGou's old public mobile endpoint, asked last when /song/url refuses a hash. */
export const legacyPlayInfoUrl = (hash: string) =>
  `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`;
