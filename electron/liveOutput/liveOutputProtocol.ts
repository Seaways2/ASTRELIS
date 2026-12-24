// Live output (docs/notes/LIVE-OUTPUT-PLAN.md): what the player window sends main, and
// what main passes on to the OBS pages as Server-Sent Events. Main never
// trusts the renderer's shapes: frames are rebuilt from checked numbers and a
// scene must parse as one JSON object.

export const LIVE_OUTPUT_DEFAULT_PORT = 41800;
/** AudioEngine.getFrequencyData always returns this many bins. */
export const LIVE_FREQUENCY_BINS = 256;
/** A scene is a few KB of JSON (the visualizer options); far larger is not one. */
export const LIVE_SCENE_MAX_CHARS = 64 * 1024;

export interface LiveMeters {
  left: number; right: number; peak: number; rms: number;
  low: number; mid: number; high: number; sampleRate: number;
  leftRms?: number; rightRms?: number; stopped?: boolean;
  tubeBands?: { left: [number, number, number]; right: [number, number, number] };
}

/** One analysis frame on the wire: f is the 256 bins in base64, id the player's frameId. */
export interface LiveAudioEvent { f: string; id: number; m: LiveMeters }

const METER_KEYS = ["left", "right", "peak", "rms", "low", "mid", "high", "sampleRate"] as const;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const plainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value);

function bandsOf(value: unknown): [number, number, number] | undefined {
  return Array.isArray(value) && value.length === 3 && value.every(finite) ? [value[0], value[1], value[2]] : undefined;
}

function metersOf(value: unknown): LiveMeters | undefined {
  if (!plainObject(value)) return undefined;
  const meters = {} as LiveMeters;
  for (const key of METER_KEYS) {
    const item = value[key];
    if (!finite(item)) return undefined;
    meters[key] = item;
  }
  if (finite(value.leftRms)) meters.leftRms = value.leftRms;
  if (finite(value.rightRms)) meters.rightRms = value.rightRms;
  if (value.stopped === true) meters.stopped = true;
  if (plainObject(value.tubeBands)) {
    const left = bandsOf(value.tubeBands.left), right = bandsOf(value.tubeBands.right);
    if (left && right) meters.tubeBands = { left, right };
  }
  return meters;
}

/** The SSE data for one frame from the player ({ frequency: Uint8Array(256), frameId, meters }), or undefined. */
export function liveAudioData(value: unknown): string | undefined {
  if (!plainObject(value)) return undefined;
  const { frequency, frameId } = value;
  if (!(frequency instanceof Uint8Array) || frequency.length !== LIVE_FREQUENCY_BINS || !finite(frameId)) return undefined;
  const meters = metersOf(value.meters);
  if (!meters) return undefined;
  const event: LiveAudioEvent = {
    f: Buffer.from(frequency.buffer, frequency.byteOffset, frequency.byteLength).toString("base64"),
    id: frameId,
    m: meters
  };
  return JSON.stringify(event);
}

/** The SSE data for a scene (the player's visualizer options as JSON text), or undefined. */
export function liveSceneData(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > LIVE_SCENE_MAX_CHARS) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return undefined; }
  if (!plainObject(parsed) || typeof parsed.mode !== "string" || !/^[A-Za-z]{1,40}$/.test(parsed.mode)) return undefined;
  // Re-serialised: one line, whatever whitespace the sender used (an SSE data line ends at a newline).
  return JSON.stringify(parsed);
}

// ---- LO-2: the song card and the lyrics (all JSON.stringify'd: one SSE line) ----

/** A key names the queue entry (lyricsKeyOf / the online page's title): long paths fit. */
export const LIVE_KEY_MAX_CHARS = 2048;
const LIVE_TEXT_MAX_CHARS = 500;
/** Same as utils/lrc.ts MAX_LYRIC_LINES: no song has more. */
export const LIVE_LYRIC_MAX_LINES = 2000;
/** Covers are a few hundred KB at most; far larger is refused rather than kept in memory. */
export const LIVE_COVER_MAX_BYTES = 8 * 1024 * 1024;

const text = (value: unknown, max = LIVE_TEXT_MAX_CHARS) => typeof value === "string" ? value.slice(0, max) : undefined;
const keyOf = (value: unknown) => typeof value === "string" && value.length <= LIVE_KEY_MAX_CHARS ? value : undefined;

/** The pages' colours: the player's accent, as #rrggbb. */
export function liveStyleData(value: unknown): string | undefined {
  if (!plainObject(value) || typeof value.accent !== "string" || !/^#[0-9a-f]{6}$/i.test(value.accent)) return undefined;
  return JSON.stringify({ accent: value.accent.toLowerCase() });
}

/** What the player says about the current song; the cover is main's to add (liveTrackEvent). */
export interface LiveTrackInfo {
  key: string;
  title?: string;
  artist?: string;
  album?: string;
  /** An online cover the page may load itself (https, a music service's image host). */
  coverUrl?: string;
  /** The player will send this song's cover image (live-output:cover). */
  coverPending: boolean;
  /** Names that image; the same for songs with the same one. Stays in main. */
  coverId?: string;
}

/**
 * The music services' image hosts (and their subdomains), the only covers a
 * page loads itself. Same list as src/live/liveConstants.ts LIVE_COVER_HOSTS.
 * Any other cover (local files, other sites) goes through the player as bytes.
 */
export const LIVE_COVER_HOSTS: readonly string[] = [
  "music.126.net", "kgimg.com", "kugou.com", "gtimg.cn", "qq.com", "qpic.cn", "qlogo.cn",
  "googleusercontent.com", "ggpht.com", "ytimg.com"
];

/** An https cover on one of LIVE_COVER_HOSTS, as a URL; undefined for anything else. */
export function liveCoverUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > LIVE_KEY_MAX_CHARS) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
    const host = url.hostname.toLowerCase();
    return LIVE_COVER_HOSTS.some(allowed => host === allowed || host.endsWith(`.${allowed}`)) ? url.toString() : undefined;
  } catch { return undefined; }
}

/** Names a cover image: the player's random id for it. */
const pictureIdOf = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value) ? value : undefined;

/** The song from the player ({ key, title?, artist?, album?, coverUrl?, coverPending?, coverId? }), or undefined. */
export function liveTrackInfo(value: unknown): LiveTrackInfo | undefined {
  if (!plainObject(value)) return undefined;
  const key = keyOf(value.key);
  if (key === undefined) return undefined;
  const coverUrl = liveCoverUrl(value.coverUrl);
  const coverId = pictureIdOf(value.coverId);
  const coverPending = !coverUrl && value.coverPending === true && coverId !== undefined;
  return {
    key,
    title: text(value.title), artist: text(value.artist), album: text(value.album),
    coverUrl,
    coverPending, ...(coverPending ? { coverId } : {})
  };
}

/** The SSE data for the song card: `cover` is a URL the page loads, or null; `pending` while the image is on its way. */
export function liveTrackEvent(info: LiveTrackInfo, coverPath?: string): string {
  const cover = coverPath ?? info.coverUrl ?? null;
  return JSON.stringify({
    key: info.key, title: info.title ?? "", artist: info.artist ?? "", album: info.album ?? "",
    cover, ...(!cover && info.coverPending ? { pending: true } : {})
  });
}

/** The lyrics of one song ({ key, lines: [{ time, text, translation? }] }), as the page's compact [time, text, translation?] rows. */
export function liveLyricsData(value: unknown): string | undefined {
  if (!plainObject(value)) return undefined;
  const key = keyOf(value.key);
  if (key === undefined || !Array.isArray(value.lines) || value.lines.length > LIVE_LYRIC_MAX_LINES) return undefined;
  const rows: Array<[number, string] | [number, string, string]> = [];
  for (const line of value.lines) {
    if (!plainObject(line) || !finite(line.time) || line.time < 0 || typeof line.text !== "string") return undefined;
    const translation = text(line.translation);
    rows.push(translation ? [line.time, line.text.slice(0, LIVE_TEXT_MAX_CHARS), translation] : [line.time, line.text.slice(0, LIVE_TEXT_MAX_CHARS)]);
  }
  return JSON.stringify({ key, lines: rows });
}

/**
 * The playback clock ({ key, position, at, playing, waiting? }): the position
 * in seconds at wall-clock time `at` (Date.now() ms, the same clock in every
 * process on this machine). Pages move it on themselves while playing;
 * waiting: the player plays, but its sound is still loading.
 */
export function liveClockData(value: unknown): string | undefined {
  if (!plainObject(value)) return undefined;
  const key = keyOf(value.key);
  if (key === undefined || !finite(value.position) || value.position < 0 || !finite(value.at) || typeof value.playing !== "boolean") return undefined;
  return JSON.stringify({ key, position: value.position, at: value.at, playing: value.playing, ...(value.waiting === true && !value.playing ? { waiting: true } : {}) });
}

/** The image type of cover bytes by their signature (never by what the sender says), or undefined for anything else. */
export function liveCoverType(bytes: Uint8Array): string | undefined {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (bytes.length < 12) return undefined;
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (starts(0x42, 0x4d)) return "image/bmp";
  // ISO-BMFF: ....ftypavif / avis
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return undefined;
}

/** The cover image from the player ({ id, bytes: Uint8Array }), checked, or undefined. */
export function liveCoverOf(value: unknown): { id: string; body: Buffer; type: string } | undefined {
  if (!plainObject(value)) return undefined;
  const id = pictureIdOf(value.id);
  const bytes = value.bytes;
  if (id === undefined || !(bytes instanceof Uint8Array) || bytes.byteLength > LIVE_COVER_MAX_BYTES) return undefined;
  const type = liveCoverType(bytes);
  if (!type) return undefined;
  // A copy: only the image itself is kept, never a larger buffer it may view.
  return { id, body: Buffer.from(bytes), type };
}
