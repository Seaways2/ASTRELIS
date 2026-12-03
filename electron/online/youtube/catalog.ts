/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/catalog.cjs (songFromListItem, thumbnailUrl) and
 * sources/ytm/main/webPages.cjs (signedInMarkOf, readGrid, collectionFromRow, countIn).
 *
 * YouTube Music answers mapped to the provider interface's shapes. Pure
 * functions over plain objects, so the tests feed them trimmed samples.
 */
import type { OnlinePlaylist, OnlineSong } from "../OnlineProvider";

export const isYouTubeVideoId = (id: string) => /^[A-Za-z0-9_-]{11}$/.test(id);
/** Playlist ids without the "VL" page prefix: PL…, OLAK5uy_…, RDCLAK…, LM (liked music). */
export const isYouTubePlaylistId = (id: string) => /^[A-Za-z0-9_-]{2,64}$/.test(id);

const text = (value: unknown) => value == null ? "" : String(value);

/** Search rows carry 60/120 px art; the same image is served at any size named in its suffix. */
const squareArt = (url: string) => url.replace(/=w(\d+)-h(\d+)(-[^=/]*)?$/, (match, width: string, height: string, rest = "") =>
  width === height && Number(width) < 544 ? `=w544-h544${rest}` : match);

type Thumbnail = { url?: unknown; width?: number };

/** Largest thumbnail up to maxWidth; https only (the renderer shows it as an <img>). */
export function thumbnailUrl(thumbnails: unknown, maxWidth = 1200): string {
  const byWidth = (Array.isArray(thumbnails) ? thumbnails as Thumbnail[] : [])
    .filter((item): item is { url: string; width?: number } => typeof item?.url === "string")
    .sort((left, right) => (left.width || 0) - (right.width || 0));
  const fitting = byWidth.filter(item => (item.width || 0) <= maxWidth);
  const url = squareArt((fitting.at(-1) ?? byWidth[0])?.url ?? "");
  return /^https:\/\//i.test(url) ? url : "";
}

type ListItem = {
  id?: unknown;
  title?: unknown;
  artists?: { name?: unknown }[];
  authors?: { name?: unknown }[];
  album?: { name?: unknown };
  duration?: { seconds?: unknown };
  thumbnail?: { contents?: unknown };
  thumbnails?: unknown;
};

/** A song row of a search, an album or a playlist (youtubei.js MusicResponsiveListItem); null for anything else. */
export function songFromListItem(item: unknown): OnlineSong | null {
  const row = item as ListItem | null;
  const id = row?.id;
  if (typeof id !== "string" || !isYouTubeVideoId(id)) return null;
  const name = text(row!.title).trim();
  if (!name) return null;
  const people = Array.isArray(row!.artists) && row!.artists.length ? row!.artists : row!.authors;
  const artist = (Array.isArray(people) ? people : []).map(person => text(person?.name).trim()).filter(Boolean).join(" / ");
  return {
    provider: "youtube-stream",
    id,
    name,
    artist,
    album: text(row!.album?.name).trim(),
    coverUrl: thumbnailUrl(row!.thumbnail?.contents ?? row!.thumbnails),
    duration: Math.max(0, Number(row!.duration?.seconds) || 0)
  };
}

/**
 * Who an InnerTube answer was given to: "1" a signed-in account, "0" a guest.
 * YouTube answers a cookie it no longer accepts with status 200 and a guest's
 * page, so this mark is what tells the two apart.
 */
export function signedInMarkOf(data: unknown): string | undefined {
  const services = (data as { responseContext?: { serviceTrackingParams?: { service?: string; params?: { key?: string; value?: unknown }[] }[] } } | null)
    ?.responseContext?.serviceTrackingParams ?? [];
  const feedback = services.find(service => service?.service === "GFEEDBACK");
  const mark = (feedback?.params ?? []).find(param => param?.key === "logged_in")?.value;
  return typeof mark === "string" ? mark : undefined;
}

type Runs = { simpleText?: unknown; runs?: { text?: unknown }[] };
const textOf = (node: unknown) => {
  const value = node as Runs | null;
  if (typeof value?.simpleText === "string") return value.simpleText;
  return Array.isArray(value?.runs) ? value!.runs.map(run => text(run?.text)).join("") : "";
};

/** The cards of one page of a library tab (raw JSON) and the token of the next page. */
export function readGrid(data: unknown): { rows: Record<string, unknown>[]; continuation?: string } {
  let grid: { items?: unknown[]; continuations?: { nextContinuationData?: { continuation?: unknown } }[] } | undefined;
  const visit = (value: unknown) => {
    if (grid || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, child] of Object.entries(value)) {
      if (key === "gridRenderer" || key === "gridContinuation") grid ??= child as typeof grid;
      else visit(child);
    }
  };
  visit(data);
  const rows = (Array.isArray(grid?.items) ? grid!.items : [])
    .map(item => (item as { musicTwoRowItemRenderer?: Record<string, unknown> } | null)?.musicTwoRowItemRenderer)
    .filter((row): row is Record<string, unknown> => Boolean(row));
  const continuation = grid?.continuations?.[0]?.nextContinuationData?.continuation;
  return { rows, ...(typeof continuation === "string" && continuation ? { continuation } : {}) };
}

/**
 * The song count a card's line names ("Playlist • 1,234 songs", "123 首歌曲"),
 * in the wordings of the app's languages; undefined where it names none.
 */
export const countIn = (line: string): number | undefined => {
  const count = [...String(line).matchAll(/(?<!\d[.,\u00a0\u202f ]?)(\d+(?:[.,\u00a0\u202f ]\d{3})*)\s*(?:首歌曲|首曲目|首|曲|(?:songs?|videos?|tracks?)\b)/gi)].at(-1)?.[1];
  return count ? Number(count.replace(/[.,\u00a0\u202f ]/g, "")) : undefined;
};

/** A playlist card of the library's playlists tab; null for anything else (the "new playlist" card, albums). */
export function playlistFromRow(row: unknown): OnlinePlaylist | null {
  const card = row as {
    navigationEndpoint?: { browseEndpoint?: { browseId?: unknown } };
    title?: unknown;
    subtitle?: { runs?: { text?: unknown }[] };
    thumbnailRenderer?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: unknown } } };
  } | null;
  const browseId = card?.navigationEndpoint?.browseEndpoint?.browseId;
  const name = textOf(card?.title).trim();
  if (typeof browseId !== "string" || !browseId.startsWith("VL") || !name) return null;
  const id = browseId.slice(2);
  if (!isYouTubePlaylistId(id)) return null;
  const runs = Array.isArray(card!.subtitle?.runs) ? card!.subtitle!.runs : [];
  return {
    provider: "youtube-stream",
    id,
    name,
    coverUrl: thumbnailUrl(card!.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails),
    trackCount: countIn(text(runs.at(-1)?.text)) ?? 0,
    liked: id === "LM"
  };
}
