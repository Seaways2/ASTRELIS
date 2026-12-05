/**
 * ONLINE-RACK-DEMO (online music in the rack; how it fits together: README.md in this folder).
 *
 * Turns an online track (provider, id) into a local float32 WAV the native
 * host plays like any local file: the whole track is downloaded first, then
 * decoded by the bundled ffmpeg, so nothing is ever pushed from the renderer
 * and no second clock exists (the old renderer-PCM path crackled whenever the
 * window was hidden or covered).
 *
 * Results live in userData/decoded-audio under a 40-hex sha1 name, so the
 * existing cache maintenance lists and clears them and the media policy
 * already allows that directory. This demo keeps its own small index
 * (userData/online-rack-demo/index.json) to cap how many of its files stay.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { completeFloatWav } from "../../library/media/DecodedAudioCache";
import { OnlineError } from "../OnlineProvider";
import { redactOnlineCredentials } from "../redact";

export interface OnlineRackDemoPrepared {
  /** The decoded WAV in decoded-audio. */
  path: string;
  /** The provider served a trial clip rather than the full song. */
  preview: boolean;
}

export interface OnlineRackDemoCacheOptions {
  /** userData/decoded-audio: where the WAVs go (shared with DecodedAudioCache). */
  directory: string;
  /** userData/online-rack-demo: this demo's index and its download scratch folder. */
  workDirectory: string;
  /** Downloads the whole track into `destination`; reports whether it is a trial clip. Stops when `signal` aborts. */
  download(provider: string, id: string, destination: string, signal: AbortSignal): Promise<{ preview: boolean }>;
  /** Decodes `input` to a float32 WAV/RF64 at `output`; `signal` kills the decoder. */
  decode(input: string, output: string, signal: AbortSignal): Promise<unknown>;
  /**
   * The decoder's output limit (ffmpeg -fs). A WAV that reached it was cut
   * short (ffmpeg still ends it cleanly), so it is refused, not cached.
   */
  maxWavBytes?: number;
  /** All demo WAVs together: beyond this the oldest unpinned ones go, like the entry cap. */
  maxTotalBytes?: number;
  /** Files a player still holds (AudioCacheMaintenance pins); never evicted. */
  isProtected(file: string): boolean;
  /** AudioCacheMaintenance.use: a cache clear waits while a prepare runs. */
  guard<T>(operation: () => Promise<T>): Promise<T>;
  writeLog(level: string, message: string): void;
  /** How many demo WAVs stay before the oldest unpinned one is deleted. */
  maxEntries?: number;
  now?: () => number;
}

type IndexEntry = { preview: boolean; usedAt: number };
const KEY = /^[a-f0-9]{40}$/;
export const ONLINE_RACK_DEMO_MAX_ENTRIES = 12;
export const ONLINE_RACK_DEMO_MAX_TOTAL_BYTES = 16 * 1024 ** 3;
/**
 * Largest decoded WAV (about 6 hours of 48 kHz stereo float; ffmpeg -fs in
 * index.ts). A small remote file can declare hours of audio, so the decode
 * stops there, and a WAV that reached it is refused: ffmpeg ends a cut-short
 * file cleanly, so it would otherwise look complete.
 */
export const ONLINE_RACK_DEMO_MAX_WAV_BYTES = 4 * 1024 ** 3;

/** Every requester gave the track up before it was ready (the renderer moved on). */
export class OnlineRackDemoCancelled extends Error {
  readonly code = "CANCELLED";
  constructor() { super("cancelled"); this.name = "OnlineRackDemoCancelled"; }
}

/** One requester's wait for a prepare; release() gives it up (the job stops when nobody waits). */
export interface OnlineRackDemoRequest {
  result: Promise<OnlineRackDemoPrepared>;
  release(): void;
}

type Job = { promise: Promise<OnlineRackDemoPrepared>; controller: AbortController; waiters: number; settled: boolean };

/** sha1 of "online-rack|provider|id": a name DecodedAudioCache never produces for a local file. */
export const onlineRackDemoKey = (provider: string, id: string) =>
  crypto.createHash("sha1").update(`online-rack|${provider}|${id}`).digest("hex");

export class OnlineRackDemoCache {
  private readonly pending = new Map<string, Job>();
  private index: Map<string, IndexEntry> | undefined;
  private sweeping: Promise<void> | undefined;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxWavBytes: number;
  private readonly now: () => number;

  constructor(private readonly options: OnlineRackDemoCacheOptions) {
    this.maxEntries = Math.max(1, options.maxEntries ?? ONLINE_RACK_DEMO_MAX_ENTRIES);
    this.maxTotalBytes = Math.max(1, options.maxTotalBytes ?? ONLINE_RACK_DEMO_MAX_TOTAL_BYTES);
    this.maxWavBytes = Math.max(1, options.maxWavBytes ?? ONLINE_RACK_DEMO_MAX_WAV_BYTES);
    this.now = options.now ?? Date.now;
  }

  private get indexFile() { return path.join(this.options.workDirectory, "index.json"); }
  private get downloads() { return path.join(this.options.workDirectory, "downloads"); }
  private fileOf(key: string) { return path.join(this.options.directory, `${key}.wav`); }

  private loadIndex() {
    if (this.index) return this.index;
    const index = new Map<string, IndexEntry>();
    try {
      const stored = JSON.parse(fs.readFileSync(this.indexFile, "utf8")) as { entries?: Record<string, unknown> } | null;
      for (const [key, value] of Object.entries(stored?.entries ?? {})) {
        const entry = value as Partial<IndexEntry> | null;
        // Only names this cache makes: a hand-edited index can never point it at another file.
        if (KEY.test(key) && entry && typeof entry.usedAt === "number" && Number.isFinite(entry.usedAt))
          index.set(key, { preview: entry.preview === true, usedAt: entry.usedAt });
      }
    } catch { /* First use or unreadable: start empty. */ }
    return this.index = index;
  }

  private saveIndex() {
    const index = this.loadIndex();
    try {
      fs.mkdirSync(this.options.workDirectory, { recursive: true });
      const temporary = `${this.indexFile}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ v: 1, entries: Object.fromEntries(index) }, null, 2), "utf8");
      fs.renameSync(temporary, this.indexFile);
    } catch (error) {
      this.options.writeLog("ERROR", `Online rack demo: index not saved: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Downloads left behind by a crash: nothing is downloading before the first prepare of a run. */
  private sweepDownloads() {
    // Every prepare waits for the one sweep: a second prepare that started while the
    // first one's rm was still running wrote into the folder that rm then deleted (2.19.0 review).
    return this.sweeping ??= fs.promises.rm(this.downloads, { recursive: true, force: true }).then(() => undefined, () => undefined);
  }

  /**
   * Drops index entries whose file is gone (a cache clear), then deletes the
   * oldest demo files while there are more than maxEntries of them or they
   * take more than maxTotalBytes together. Files a player pins, files being
   * prepared and `keep` are never deleted.
   */
  private async evict(keep: string) {
    const index = this.loadIndex();
    const sizes = new Map<string, number>();
    for (const key of [...index.keys()]) {
      const size = await fs.promises.stat(this.fileOf(key)).then(stat => stat.isFile() ? stat.size : -1, () => -1);
      if (size >= 0) sizes.set(key, size);
      else if (key !== keep && !this.pending.has(key)) index.delete(key);
    }
    const oldestFirst = [...index.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
    let total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
    for (const [key] of oldestFirst) {
      if (index.size <= this.maxEntries && total <= this.maxTotalBytes) break;
      if (key === keep || this.pending.has(key) || this.options.isProtected(this.fileOf(key))) continue;
      try {
        await fs.promises.rm(this.fileOf(key), { force: true });
        index.delete(key);
        total -= sizes.get(key) ?? 0;
      } catch { /* Locked by another reader: try again after the next prepare. */ }
    }
  }

  /** Concurrent prepares of one track share one download and one decode. This wait is never given up. */
  prepare(provider: string, id: string): Promise<OnlineRackDemoPrepared> {
    const job = this.job(provider, id);
    job.waiters++;
    return job.promise;
  }

  /**
   * Like prepare, for a requester that may give the track up (the renderer
   * moved on to another song, or paused): when every requester has released
   * it before it is ready, the download and the decode stop and nothing is
   * cached or evicted. A later prepare of the same track starts a new job.
   */
  acquire(provider: string, id: string): OnlineRackDemoRequest {
    const job = this.job(provider, id);
    job.waiters++;
    let released = false, giveUp: (error: Error) => void = () => undefined;
    const result = new Promise<OnlineRackDemoPrepared>((resolve, reject) => {
      giveUp = reject;
      job.promise.then(resolve, reject);
    });
    return {
      result,
      release: () => {
        if (released || job.settled) return;
        released = true;
        giveUp(new OnlineRackDemoCancelled());
        if (--job.waiters > 0) return;
        const key = onlineRackDemoKey(provider, id);
        if (this.pending.get(key) === job) this.pending.delete(key);
        job.controller.abort();
      }
    };
  }

  private job(provider: string, id: string): Job {
    const key = onlineRackDemoKey(provider, id);
    const current = this.pending.get(key);
    if (current) return current;
    const controller = new AbortController();
    const job: Job = { promise: this.options.guard(() => this.run(provider, id, key, controller.signal)), controller, waiters: 0, settled: false };
    this.pending.set(key, job);
    const clear = () => { job.settled = true; if (this.pending.get(key) === job) this.pending.delete(key); };
    job.promise.then(clear, clear);
    return job;
  }

  private async run(provider: string, id: string, key: string, signal: AbortSignal): Promise<OnlineRackDemoPrepared> {
    const stopIfCancelled = () => { if (signal.aborted) throw new OnlineRackDemoCancelled(); };
    stopIfCancelled();
    const label = `${provider}/${id}`;
    const destination = this.fileOf(key);
    const index = this.loadIndex();
    await this.sweepDownloads();
    const known = index.get(key);
    const complete = await completeFloatWav(destination);
    // A full track decoded before is used again. A trial clip is fetched
    // again (a login may have made the whole song available) unless a player
    // is holding it right now: Windows cannot replace a file that is open.
    if (complete && known && (!known.preview || this.options.isProtected(destination))) {
      index.set(key, { preview: known.preview, usedAt: this.now() });
      this.saveIndex();
      this.options.writeLog("INFO", `Online rack demo ${label}: cached WAV reused${known.preview ? " (preview)" : ""}`);
      return { path: destination, preview: known.preview };
    }
    if (complete && this.options.isProtected(destination)) return { path: destination, preview: known?.preview ?? false };
    await fs.promises.mkdir(this.downloads, { recursive: true });
    await fs.promises.mkdir(this.options.directory, { recursive: true });
    const unique = crypto.randomUUID();
    const downloaded = path.join(this.downloads, `${key}.${unique}.part`);
    // Named like DecodedAudioCache's temporaries, so a cache clear also removes a leftover one.
    const decoding = path.join(this.options.directory, `${key}.${unique}.tmp.wav`);
    const started = this.now();
    try {
      let preview: boolean;
      try { ({ preview } = await this.options.download(provider, id, downloaded, signal)); }
      catch (error) { stopIfCancelled(); throw error; }
      stopIfCancelled();
      const fetchedAt = this.now();
      try { await this.options.decode(downloaded, decoding, signal); }
      catch (error) {
        stopIfCancelled();
        this.options.writeLog("ERROR", redactOnlineCredentials(`Online rack demo ${label}: ffmpeg failed: ${String((error as { stderr?: unknown })?.stderr || (error as Error)?.message || error).slice(-2000)}`));
        throw new OnlineError("UPSTREAM", "decode failed");
      }
      stopIfCancelled();
      const size = await fs.promises.stat(decoding).then(stat => stat.size, () => 0);
      // ffmpeg's -fs stop still writes a valid trailer: a WAV that reached the
      // limit is a cut-off track (or a decompression bomb), never cached.
      if (size >= this.maxWavBytes) throw new OnlineError("UPSTREAM", `decoded track is too long (${size} bytes)`);
      if (!await completeFloatWav(decoding)) throw new OnlineError("UPSTREAM", "decoded WAV is incomplete");
      stopIfCancelled();
      await fs.promises.rename(decoding, destination);
      index.set(key, { preview, usedAt: this.now() });
      await this.evict(key);
      this.saveIndex();
      this.options.writeLog("INFO", `Online rack demo ${label}: ready (download ${fetchedAt - started} ms, decode ${this.now() - fetchedAt} ms)${preview ? " (preview)" : ""}`);
      return { path: destination, preview };
    } finally {
      // Retried: a decoder that was just stopped may still hold them for a moment on Windows.
      await fs.promises.rm(downloaded, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
      await fs.promises.rm(decoding, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
    }
  }
}
