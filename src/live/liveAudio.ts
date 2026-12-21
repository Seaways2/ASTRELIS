import type { MeterSnapshot } from "../types/audio";
import type { VisualizerAudioSource } from "../visualizers/visualizerScene";

/** AudioEngine's output size; the stream carries exactly this many bins. */
export const LIVE_FREQUENCY_BINS = 256;

const silentMeters = (sampleRate = 48000): MeterSnapshot => ({
  left: 0, right: 0, peak: 0, rms: 0, low: 0, mid: 0, high: 0, sampleRate, leftRms: 0, rightRms: 0, stopped: true
});

function bytesOf(base64: string): Uint8Array | undefined {
  let binary: string;
  try { binary = atob(base64); } catch { return undefined; }
  if (binary.length !== LIVE_FREQUENCY_BINS) return undefined;
  const bytes = new Uint8Array(LIVE_FREQUENCY_BINS);
  for (let index = 0; index < LIVE_FREQUENCY_BINS; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * The output page's analysis source: the latest frame from the player.
 * frameId is the player's own, so the scenes see a new frame exactly when
 * the player had one (musicDynamics treats a stale id as silence).
 */
export class LiveAudioSource implements Required<VisualizerAudioSource> {
  private frequency = new Uint8Array(LIVE_FREQUENCY_BINS);
  private id = 0;
  private meter: MeterSnapshot = silentMeters();

  frameId() { return this.id; }
  getFrequencyData() { return this.frequency; }
  meters() { return this.meter; }

  /** One "audio" event's data ({ f: base64 bins, id, m: meters }); false when it is not one. */
  receive(text: string): boolean {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return false; }
    if (!value || typeof value !== "object") return false;
    const { f, id, m } = value as { f?: unknown; id?: unknown; m?: unknown };
    if (typeof f !== "string" || typeof id !== "number" || !Number.isFinite(id) || !m || typeof m !== "object") return false;
    const bytes = bytesOf(f);
    if (!bytes) return false;
    this.frequency = bytes;
    this.id = id;
    this.meter = m as MeterSnapshot;
    return true;
  }

  /** The player went away: nothing plays until it is back. */
  silence() {
    this.frequency = new Uint8Array(LIVE_FREQUENCY_BINS);
    this.id = -1;
    this.meter = silentMeters(this.meter.sampleRate);
  }
}
