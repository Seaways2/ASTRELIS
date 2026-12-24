import type { Track } from "../../types/audio";

export const extension = (name: string) => name.split(".").pop()?.toUpperCase() ?? "AUDIO";
// Audio the player accepts: electron/library/media/audioFormats.ts AUDIO_EXTENSIONS.
export const AUDIO_FILE_PATTERN = /\.(mp3|wav|flac|aac|ogg|m4a|ape|dsf|aiff|aif|opus|wma|dts|ac3|eac3|wv|tta)$/i;
// Audio Chromium cannot play, which library.prepare decodes with ffmpeg first
// (electron/audioSources.ts prepareLocalSource): FFMPEG_DECODED_AUDIO_EXTENSIONS plus AIFF.
export const WEB_DECODED_AUDIO_PATTERN = /\.(ape|dsf|wma|dts|ac3|eac3|wv|tta|aiff|aif)$/i;
/**
 * A queued entry of such a format whose playable source is still the original
 * file: it became current without playTrack (a restored queue, an entry added
 * to an empty queue, the next entry after removing the current one), so it was
 * never prepared. Chromium cannot play it; prepared entries point at the
 * decoded cache file instead (nativePath is that file, not sourcePath).
 */
export const awaitsDecodedSource = (track: Track | undefined) => Boolean(track?.sourcePath
  && WEB_DECODED_AUDIO_PATTERN.test(track.sourcePath)
  && (!track.nativePath || track.nativePath === track.sourcePath));
/**
 * A saved entry that was prepared (an APE…) points at last session's decoded
 * cache file, which may be gone by now (the audio cache was cleared while it
 * was not current). Restored unprepared, Play prepares it again; the keyed cache
 * hands back a file that is still there at once (2.19.0 review: the stale path
 * failed on every launch, since the refresh leaves unchanged files alone).
 */
export const withoutDecodedSource = (track: Track): Track => track.sourcePath && track.nativePath
  && track.nativePath !== track.sourcePath && WEB_DECODED_AUDIO_PATTERN.test(track.sourcePath)
  ? { ...track, nativePath: undefined } : track;
export const cleanName = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
