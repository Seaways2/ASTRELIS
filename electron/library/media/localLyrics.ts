import fs from "node:fs/promises";
import path from "node:path";

/** Lyrics files are small; anything larger is not a lyrics file. */
export const LYRICS_FILE_LIMIT = 512 * 1024;

export interface LocalLyrics {
  /** LRC text: every shown line starts with a [mm:ss.xx] time. */
  lrc: string;
  source: "sidecar" | "embedded";
}

/** The parts of music-metadata's ILyricsTag that are read here. */
export interface EmbeddedLyricsTag {
  text?: string;
  /** 2 = milliseconds (music-metadata's TimestampFormat.milliseconds). */
  timeStampFormat?: number;
  syncText?: Array<{ text?: string; timestamp?: number }>;
}

const TIMESTAMP = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;
const MILLISECONDS = 2;

/** True when the text has at least one LRC time tag. */
export const hasLrcTimestamps = (text: string) => TIMESTAMP.test(text);

/** The .lrc beside an audio file: same folder, same name. */
export function sidecarLyricsPaths(audioPath: string, platform: NodeJS.Platform = process.platform) {
  const parsed = path.parse(audioPath);
  const base = path.join(parsed.dir, parsed.name);
  // Windows names ignore case; elsewhere both spellings are common.
  return platform === "win32" ? [`${base}.lrc`] : [`${base}.lrc`, `${base}.LRC`];
}

/**
 * Text of a lyrics file: UTF-8 (with or without BOM), UTF-16 with a BOM, or,
 * when the bytes are not valid UTF-8, GB18030 (older Chinese LRC files).
 */
export function decodeLyricsText(bytes: Uint8Array) {
  let text: string;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) text = new TextDecoder("utf-8").decode(bytes.subarray(3));
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le").decode(bytes.subarray(2));
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    text = new TextDecoder("utf-16le").decode(swapped);
  } else {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch {
      try { text = new TextDecoder("gb18030").decode(bytes); }
      catch { text = new TextDecoder("utf-8").decode(bytes); }
    }
  }
  return text.replace(/\0/g, "");
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");
/** [mm:ss.xx] for a time in milliseconds. */
export function lrcTime(milliseconds: number) {
  const total = Math.max(0, Math.round(milliseconds / 10));
  return `[${pad(Math.floor(total / 6000), 2)}:${pad(Math.floor(total / 100) % 60, 2)}.${pad(total % 100, 2)}]`;
}

/**
 * LRC from tags inside the audio file: synchronised lyrics (ID3 SYLT and the
 * like, in milliseconds) become LRC lines; a plain lyrics tag counts only when
 * it already holds LRC (FLAC and MP4 lyrics often do). Unsynchronised lyrics
 * are left out: there is no time to follow.
 */
export function embeddedLyricsToLrc(tags: readonly EmbeddedLyricsTag[] | undefined) {
  // Not Array.isArray: on a readonly array type it narrows to any[].
  if (!tags || typeof tags.length !== "number") return null;
  for (const tag of tags) {
    type SyncedLine = { text: string; timestamp: number };
    const synced: SyncedLine[] = Array.isArray(tag?.syncText) && tag.timeStampFormat === MILLISECONDS
      ? tag.syncText.filter((line): line is SyncedLine => Number.isFinite(line?.timestamp) && typeof line.text === "string")
      : [];
    if (synced.length) return synced.map(line => `${lrcTime(line.timestamp)}${line.text.replace(/[\r\n]+/g, " ").trim()}`).join("\n");
  }
  for (const tag of tags) {
    if (typeof tag?.text === "string" && hasLrcTimestamps(tag.text)) return tag.text.slice(0, LYRICS_FILE_LIMIT);
  }
  return null;
}

async function readSidecar(candidate: string) {
  try {
    const stat = await fs.stat(candidate);
    if (!stat.isFile() || stat.size === 0 || stat.size > LYRICS_FILE_LIMIT) return null;
    const text = decodeLyricsText(await fs.readFile(candidate));
    return hasLrcTimestamps(text) ? text : null;
  } catch { return null; }
}

/**
 * Synchronised lyrics for a local audio file: the .lrc beside it first, then
 * lyrics embedded in its tags (read only when there is no usable sidecar).
 * The caller has already checked that the audio file may be read.
 */
export async function readLocalLyrics(audioPath: string, readEmbedded: () => Promise<readonly EmbeddedLyricsTag[] | undefined>): Promise<LocalLyrics | null> {
  for (const candidate of sidecarLyricsPaths(audioPath)) {
    const lrc = await readSidecar(candidate);
    if (lrc) return { lrc, source: "sidecar" };
  }
  try {
    const lrc = embeddedLyricsToLrc(await readEmbedded());
    return lrc ? { lrc, source: "embedded" } : null;
  } catch { return null; }
}
