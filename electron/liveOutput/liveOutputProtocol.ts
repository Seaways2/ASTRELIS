// Live output (LIVE-OUTPUT-PLAN.md): what the player window sends main, and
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
