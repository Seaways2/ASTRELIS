import type { Track } from "../../types/audio";
import { isVideoTrack } from "../../utils/videoTrack";

// Episodes of a series share a folder and their file names sort naturally
// (S01E02 before S01E10). Only names with an episode marker form a run, so a
// folder of unrelated films is never queued as a series.
const EPISODE_MARKER = /(?:^|[^a-z0-9])(?:s\d{1,2}[\s._-]*e\d{1,4}|ep?[\s._-]?\d{1,4}|第\s*\d{1,4}\s*[集话話])(?!\d)|\[\d{1,3}(?:v\d)?\]|\s-\s\d{1,3}(?:v\d)?(?=[\s[(.]|$)/i;
const splitMediaPath = (path: string) => {
  const normal = path.replace(/\//g, "\\");
  const cut = normal.lastIndexOf("\\");
  return { folder: normal.slice(0, cut + 1).toLowerCase(), name: normal.slice(cut + 1) };
};
const episodeOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** The series name before the episode marker ("Breaking.Bad.S01E02" -> "breakingbad"), or null without a marker. */
const seriesName = (name: string) => {
  const marker = EPISODE_MARKER.exec(name);
  return marker ? name.slice(0, marker.index).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") : null;
};
/** The episode and the ones after it of the same series in its folder; just the item when it is not an episode. */
export const followingEpisodes = (source: Track, library: Track[]) => {
  if (!source.sourcePath) return [source];
  const origin = splitMediaPath(source.sourcePath);
  // A folder such as Downloads can hold several series side by side.
  const series = seriesName(origin.name);
  if (series === null) return [source];
  const season = library
    .filter(track => track.sourcePath && isVideoTrack(track))
    .map(track => ({ track, path: splitMediaPath(track.sourcePath!) }))
    .filter(({ path }) => path.folder === origin.folder && seriesName(path.name) === series)
    .sort((a, b) => episodeOrder.compare(a.path.name, b.path.name))
    .map(({ track }) => track);
  const start = season.findIndex(track => track.id === source.id);
  return start < 0 ? [source] : season.slice(start);
};
/** Puts the entries `ids` together in that order where the first one was queued, or at the end. */
export const placeRun = (list: Track[], ids: string[]) => {
  const wanted = new Set(ids);
  const run = ids.flatMap(id => list.filter(track => track.id === id));
  const at = list.findIndex(track => track.id === ids[0]);
  const rest = list.filter(track => !wanted.has(track.id));
  const insertAt = at < 0 ? rest.length : list.slice(0, at).filter(track => !wanted.has(track.id)).length;
  return [...rest.slice(0, insertAt), ...run, ...rest.slice(insertAt)];
};
