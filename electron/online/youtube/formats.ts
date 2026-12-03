/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/ytmApiBridge.cjs (pickAudioFormat) and sources/ytm/main/audio.cjs
 * (parseRangeHeader, the 10 MB pieces).
 *
 * Which audio file of a YouTube Music track is played, and how a byte range of
 * it is fetched. Pure functions: the provider and the tests share them.
 */

/** The fields of a youtubei.js Format this file reads. */
export interface YouTubeAudioFormat {
  itag: number;
  mime_type: string;
  bitrate?: number;
  average_bitrate?: number;
  content_length?: number;
  has_audio: boolean;
  has_video: boolean;
  audio_quality?: string;
  is_drc?: boolean;
  is_dubbed?: boolean;
  is_auto_dubbed?: boolean;
  audio_track?: { audio_is_default?: boolean };
  url?: string;
  signature_cipher?: string;
  cipher?: string;
}

/**
 * A guest is offered four audio formats (folia measured 2026-10-08): itag 249
 * Opus ~48 kbit/s, 250 Opus ~64, 251 Opus ~130, 140 AAC ~130. 774 and 141 are
 * Premium-only (~256 kbit/s); this provider never asks as an account, so they
 * are left out like folia does at its "high" level. Chromium plays both
 * WebM/Opus and MP4/AAC in the media element the player uses.
 */
const PREMIUM_ITAGS = Object.freeze([774, 141]);
export const bitrateOf = (format: YouTubeAudioFormat) => format.average_bitrate || format.bitrate || 0;

/**
 * folia's "high" level: the highest-bitrate audio-only format of the original
 * track (no dub, no loudness-compressed DRC variant, no Premium-only format
 * while another is offered).
 */
export function pickAudioFormat<T extends YouTubeAudioFormat>(formats: readonly T[]): T | undefined {
  const audio = formats.filter(format => format.has_audio && !format.has_video && Number(format.content_length) > 0);
  const original = audio.filter(format => !format.is_dubbed && !format.is_auto_dubbed && !format.is_drc
    && format.audio_track?.audio_is_default !== false);
  const every = original.length > 0 ? original : audio;
  const guests = every.filter(format => !PREMIUM_ITAGS.includes(format.itag));
  const offered = guests.length > 0 ? guests : every;
  return [...offered].sort((left, right) => (right.bitrate || 0) - (left.bitrate || 0))[0];
}

/** "audio/webm; codecs=\"opus\"" → "audio/webm". */
export const mimeOf = (format: YouTubeAudioFormat) => String(format.mime_type).split(";")[0].trim() || "application/octet-stream";

/**
 * The audio servers send one large request at about playback speed (folia: a
 * 52 MB file asked for whole came at 40 KB/s; in pieces of this size each took
 * a third of a second), and open-ended ranges are throttled or refused. So a
 * range is always fetched in closed pieces of at most this size.
 */
export const PIECE_BYTES = 10 * 1024 * 1024;

export type ByteRange = { start: number; end: number };

/**
 * One Range header against a file of `size` bytes: a range, `"invalid"`
 * (answered 416), or null when there is none (answered 200 with the whole file).
 */
export function parseRangeHeader(value: string | null | undefined, size: number): ByteRange | "invalid" | null {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match) return "invalid";
  let start = match[1] ? Number(match[1]) : null;
  let end = match[2] ? Number(match[2]) : null;
  if (start === null) {
    // bytes=-N: the last N bytes.
    if (end === null || end <= 0) return "invalid";
    start = Math.max(size - end, 0);
    end = size - 1;
  } else {
    end = end === null ? size - 1 : Math.min(end, size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) return "invalid";
  return { start, end };
}

/**
 * The next upstream piece from `position` up to `end` (inclusive). The loop
 * that uses it continues from wherever the server's answer actually stopped,
 * so a short answer never leaves a gap.
 */
export const nextPiece = (position: number, end: number, pieceBytes = PIECE_BYTES): ByteRange =>
  ({ start: position, end: Math.min(position + pieceBytes - 1, end) });

/** Every piece of [start, end] when each answer is complete (for tests and logs). */
export function planPieces(start: number, end: number, pieceBytes = PIECE_BYTES): ByteRange[] {
  const pieces: ByteRange[] = [];
  for (let position = start; position <= end;) {
    const piece = nextPiece(position, end, pieceBytes);
    pieces.push(piece);
    position = piece.end + 1;
  }
  return pieces;
}

/**
 * The status and headers for the renderer's request: 206 with Content-Range
 * for a range, 200 for the whole file, 416 for a range that does not fit.
 */
export function rangeAnswer(range: ByteRange | "invalid" | null, total: number, mime: string):
  { status: number; headers: Record<string, string>; span: ByteRange | null } {
  if (range === "invalid") return { status: 416, headers: { "Content-Range": `bytes */${total}` }, span: null };
  const span = range ?? { start: 0, end: total - 1 };
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Content-Length": String(span.end - span.start + 1)
  };
  if (range) headers["Content-Range"] = `bytes ${span.start}-${span.end}/${total}`;
  return { status: range ? 206 : 200, headers, span };
}
