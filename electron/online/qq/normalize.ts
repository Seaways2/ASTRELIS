/**
 * QQ Music's answers (as @yakult-green-tea/qq-music-api 3.3.9 hands them on,
 * MIT) as the app's own objects. Pure functions, no I/O: every field the
 * renderer sees is built here from upstream bodies, so nothing else of an
 * answer (the package's credential-free but verbose song rows, CDN hints,
 * full lyrics in search rows) travels further.
 *
 * Field knowledge from the package: the cover address form
 * (services/songLists/officialPlaylist.js albumCoverUrlOf), the 14-character
 * media ids (protocol/previewFile.js), the playlist fields
 * (services/auth/authenticatedReads.js) and the play-URL entries
 * (protocol/playbackSource.js publicPlayEntryOf).
 */
import type { OnlineAccount, OnlinePlaylist, OnlineSong } from "../OnlineProvider";

type Raw = unknown;
const record = (value: Raw): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const field = (value: Raw, ...keys: string[]): unknown => {
  const object = record(value);
  if (!object) return undefined;
  for (const key of keys) if (object[key] !== undefined && object[key] !== null) return object[key];
  return undefined;
};
const text = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
const finite = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d{1,15}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
};

// ---- Ids ------------------------------------------------------------------------

/** A songmid or media mid: 14 letters and digits (QQ's own form, as the package checks media ids). */
const MID = /^[0-9A-Za-z]{14}$/;
/**
 * A QQ track as one id: `<songmid>` or `<songmid>_<media mid>`. The full-quality
 * file names are `<prefix><songmid><media mid>.<ext>`; without the media mid the
 * package repeats the songmid, which QQ's CDN often refuses with 403. It travels
 * in auralis-online://qq/<id>, so only letters, digits and one underscore.
 */
const SONG_ID = /^([0-9A-Za-z]{14})(?:_([0-9A-Za-z]{14}))?$/;
export const isQqSongId = (id: string) => SONG_ID.test(id);
export interface QqSongRef { mid: string; mediaMid: string }
export const parseQqSongId = (id: string): QqSongRef | null => {
  const match = SONG_ID.exec(id);
  return match ? { mid: match[1], mediaMid: match[2] ?? "" } : null;
};
export const qqSongId = (mid: string, mediaMid: unknown) => {
  const media = text(mediaMid);
  return MID.test(media) && media !== mid ? `${mid}_${media}` : mid;
};

/** "liked" (the account's 我喜欢, dirid 201) or a numeric playlist id (tid / disstid). */
export const QQ_LIKED_PLAYLIST_ID = "liked";
export const isQqPlaylistId = (id: string) => id === QQ_LIKED_PLAYLIST_ID || /^[1-9]\d{0,19}$/.test(id);

// ---- Covers ---------------------------------------------------------------------

/** The album picture as the package and QQ's own pages build it (T002 is the album kind). */
export const qqAlbumCover = (albumMid: unknown) => {
  const mid = text(albumMid);
  return /^[0-9A-Za-z]{1,32}$/.test(mid) ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${mid}.jpg` : "";
};

/** An https picture of QQ's own hosts (http ones are moved to https), or "". */
export const qqImage = (value: unknown) => {
  const raw = text(value);
  if (!raw) return "";
  const secure = raw.startsWith("//") ? `https:${raw}` : raw.replace(/^http:/i, "https:");
  try {
    const url = new URL(secure);
    return url.protocol === "https:" && /(^|\.)(qq\.com|gtimg\.cn|qlogo\.cn|qpic\.cn)$/i.test(url.hostname) ? url.href : "";
  } catch { return ""; }
};

// ---- Songs ------------------------------------------------------------------------

const artistsOf = (raw: Raw) => {
  const singers = field(raw, "singer", "singers");
  if (Array.isArray(singers)) return singers.map(singer => text(field(singer, "name", "title"))).filter(Boolean);
  return text(field(raw, "singername", "singerName")).split(/[、,/]/).map(name => name.trim()).filter(Boolean);
};

/**
 * One song row: search items and playlist rows share this form (mid, name,
 * singer[], album{mid,name}, interval in seconds, file{media_mid}). Older
 * playlist rows nest it under `data` / `songInfo` or use songmid / songname.
 */
export function qqSong(raw: Raw): OnlineSong | null {
  const item = record(field(raw, "songInfo", "data")) ?? record(raw);
  if (!item) return null;
  const mid = text(field(item, "mid", "songmid"));
  if (!MID.test(mid)) return null;
  const album = record(item.album);
  const albumMid = text(field(album, "mid") ?? field(item, "albummid"));
  const duration = finite(field(item, "interval", "duration")) ?? 0;
  return {
    provider: "qq",
    id: qqSongId(mid, field(record(item.file), "media_mid") ?? field(item, "strMediaMid", "media_mid")),
    name: text(field(item, "name", "title", "songname")),
    artist: artistsOf(item).join(" / "),
    album: text(field(album, "name", "title") ?? field(item, "albumname")),
    coverUrl: qqAlbumCover(albumMid),
    duration: duration > 0 && duration < 100_000 ? Math.round(duration) : 0
  };
}

/** Songs in the answer's order; rows without a usable songmid are left out. */
export const qqSongs = (rows: unknown): { songs: OnlineSong[]; rawCount: number } => {
  const list = Array.isArray(rows) ? rows : [];
  return { songs: list.map(qqSong).filter((song): song is OnlineSong => Boolean(song)), rawCount: list.length };
};

// ---- Playlists ------------------------------------------------------------------

const LIKED_DIRID = 201;

/**
 * /user/playlist: the account's own playlists (GetPlaylistByUin: tid, dirId,
 * dirName, songNum, picUrl/bigpicUrl), then the ones it collected
 * (CgiGetPlaylistFavInfo: tid, name, songnum, logo, with the package's
 * bigpicUrl/picUrl added). dirId 201 is 我喜欢, read by dirid rather than tid.
 * The liked list always comes first, also when the answer does not list it.
 */
export function qqPlaylists(rows: unknown): OnlinePlaylist[] {
  const seen = new Set<string>();
  const playlists: OnlinePlaylist[] = [];
  for (const item of Array.isArray(rows) ? rows : []) {
    const liked = finite(field(item, "dirId", "dirid")) === LIKED_DIRID;
    const id = liked ? QQ_LIKED_PLAYLIST_ID : text(field(item, "tid", "dissid", "disstid", "id"));
    if (!isQqPlaylistId(id) || seen.has(id)) continue;
    seen.add(id);
    const count = finite(field(item, "songNum", "songnum", "song_cnt", "songCount", "total"));
    playlists.push({
      provider: "qq",
      id,
      name: text(field(item, "dirName", "dirname", "name", "title", "diss_name", "dissname")),
      coverUrl: qqImage(field(item, "bigpicUrl", "picUrl", "picurl", "coverUrl", "logo")),
      trackCount: count !== undefined && count >= 0 ? count : 0,
      liked
    });
  }
  if (!seen.has(QQ_LIKED_PLAYLIST_ID)) playlists.unshift({ provider: "qq", id: QQ_LIKED_PLAYLIST_ID, name: "我喜欢", coverUrl: "", trackCount: 0, liked: true });
  else playlists.sort((a, b) => Number(b.liked) - Number(a.liked));
  return playlists;
}

/** /getSongListDetail (the anonymous CGI, new_format): the first cdlist entry's songs. */
export const qqSongListRows = (body: Raw): unknown[] => {
  const cdlist = field(field(body, "response"), "cdlist");
  const rows = field(Array.isArray(cdlist) ? cdlist[0] : undefined, "songlist");
  return Array.isArray(rows) ? rows : [];
};

// ---- Account ----------------------------------------------------------------------

/**
 * /user/detail's profile: the credential's public fields (musicid / str_musicid,
 * nickname, avatarUrl) under GetLoginUserInfo's own `info` (nick, logo).
 */
export const qqProfile = (body: Raw): Pick<OnlineAccount, "userId" | "nickname" | "avatarUrl"> => {
  const profile = record(field(body, "profile")) ?? {};
  const info = record(profile.info) ?? {};
  const userId = text(field(profile, "str_musicid", "musicid"));
  return {
    userId: /^\d{1,24}$/.test(userId) ? userId : "",
    nickname: text(field(info, "nick", "nickname") ?? field(profile, "nickname", "nick")),
    avatarUrl: qqImage(field(info, "logo", "avatarUrl") ?? field(profile, "avatarUrl", "logo"))
  };
};

/** /user/vip: `isVip` (green diamond or super), anything else unknown. */
export const qqVip = (body: Raw): boolean | null => {
  const level = field(body, "vipLevel");
  if (level === "green" || level === "super") return true;
  if (level === "free") return false;
  return typeof field(body, "isVip") === "boolean" && level !== "unknown" ? field(body, "isVip") as boolean : null;
};

// ---- Audio addresses ------------------------------------------------------------

/** What one /getMusicPlay entry allows: a plain file, a preview clip, or why there is none. */
export interface QqPlayEntry {
  url?: string;
  preview: boolean;
  quality?: string;
  /** restriction.key: 3.3.9 has no rules behind it yet, so it is always "url_unavailable". */
  restriction?: string;
  /** restriction.hint.key (protocol/playbackHints.js), the package's best guess at why: "playback.maybe-membership", … */
  hint?: string;
}

/** The file kinds the player decodes: QQ's encrypted containers (mgg, mflac, …) and APE are not among them. */
const PLAYABLE_EXTENSIONS = new Set(["mp3", "m4a", "flac"]);
// The file name prefixes of QQ's plain files (protocol/playbackFiles.js) and what they are.
const PREFIX_QUALITY: Record<string, string> = { C400: "m4a", M500: "128", M800: "320", F000: "flac", RS02: "preview" };

const fileNameOf = (url: string) => {
  try { return new URL(url).pathname.split("/").pop() ?? ""; } catch { return ""; }
};
export const isPlayableQqFile = (url: string) => {
  const name = fileNameOf(url);
  const dot = name.lastIndexOf(".");
  return dot > 0 && PLAYABLE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

/**
 * `body.data.playUrl[songmid]`: `{ url, error: false, preview?, quality?, source? }`
 * when QQ gave an address, `{ url: "", restriction: { key } }` when not. A
 * preview is what the package asked for as one (RS02 file, source.kind
 * "preview", `preview: true`); the file name tells the quality actually
 * delivered, which can be lower than the one asked for.
 */
export function qqPlayEntry(body: Raw, mid: string): QqPlayEntry {
  const playUrl = record(field(field(body, "data"), "playUrl"));
  const entry = record(playUrl && Object.hasOwn(playUrl, mid) ? playUrl[mid] : undefined) ?? {};
  const source = record(entry.source) ?? {};
  const restriction = text(field(entry.restriction, "key"));
  const hint = text(field(field(entry.restriction, "hint"), "key"));
  const raw = text(entry.url);
  let url: string | undefined;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && isPlayableQqFile(raw)) url = raw;
  } catch { /* No address. */ }
  const name = url ? fileNameOf(url) : "";
  const fromName = PREFIX_QUALITY[name.slice(0, 4)];
  const preview = entry.preview === true || source.kind === "preview" || source.protocol === "preview-rs02" || fromName === "preview";
  const quality = preview ? undefined : fromName ?? (text(source.quality) || text(entry.quality) || undefined);
  return { url, preview, quality, restriction: restriction || undefined, hint: hint || undefined };
}

// ---- Lyrics ---------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
/** QQ's lyric texts can carry HTML entities (&#58; for ":", &apos; …). */
export const decodeQqEntities = (value: string) => value
  .replace(/&#(\d{1,7});/g, (match, code: string) => { const point = Number(code); return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match; })
  .replace(/&#x([0-9a-f]{1,6});/gi, (match, code: string) => { const point = parseInt(code, 16); return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match; })
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name: string) => ENTITIES[name]);

/** The translation may still be base64 (the package decodes only the lyric itself). */
const lyricText = (value: unknown) => {
  let lyric = typeof value === "string" ? value.trim() : "";
  if (lyric && !lyric.includes("[") && /^[A-Za-z0-9+/]+={0,2}$/.test(lyric) && lyric.length % 4 === 0) {
    try { lyric = Buffer.from(lyric, "base64").toString("utf8").trim(); } catch { lyric = ""; }
  }
  return decodeQqEntities(lyric);
};

/** /getLyric: `{ response: { code, lyric, trans } }`; an empty lyric is none. */
export function qqLyrics(body: Raw): { lrc: string; translated?: string } | null {
  const response = record(field(body, "response")) ?? {};
  const lrc = lyricText(response.lyric);
  if (!lrc || !/\[\d{1,3}:\d{1,2}/.test(lrc)) return null;
  const translated = lyricText(response.trans);
  return translated && /\[\d{1,3}:\d{1,2}/.test(translated) ? { lrc, translated } : { lrc };
}
