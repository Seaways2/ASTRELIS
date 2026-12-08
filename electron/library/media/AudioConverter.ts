import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Format conversion (playlist right-click → "Convert to"): one local audio file
 * at a time through the bundled ffmpeg, into a folder the user picked. Tags
 * and the embedded cover go along where the target format can hold them. The
 * source is never touched and an existing file is never overwritten.
 */
export const CONVERT_FORMATS = ["mp3", "flac", "wav", "m4a", "ogg", "opus"] as const;
export type ConvertFormat = typeof CONVERT_FORMATS[number];
export const isConvertFormat = (value: unknown): value is ConvertFormat =>
  typeof value === "string" && (CONVERT_FORMATS as readonly string[]).includes(value);

interface FormatSpec { extension: string; muxer: string; lossless: boolean; cover: boolean; extra: string[] }
const SPECS: Record<ConvertFormat, FormatSpec> = {
  mp3: { extension: ".mp3", muxer: "mp3", lossless: false, cover: true, extra: ["-id3v2_version", "3"] },
  flac: { extension: ".flac", muxer: "flac", lossless: true, cover: true, extra: [] },
  wav: { extension: ".wav", muxer: "wav", lossless: true, cover: false, extra: ["-rf64", "auto"] },
  m4a: { extension: ".m4a", muxer: "ipod", lossless: false, cover: true, extra: ["-movflags", "+faststart"] },
  ogg: { extension: ".ogg", muxer: "ogg", lossless: false, cover: false, extra: [] },
  opus: { extension: ".opus", muxer: "opus", lossless: false, cover: false, extra: [] }
};
export const convertExtension = (format: ConvertFormat) => SPECS[format].extension;

export interface SourceInfo {
  codec?: string;
  sampleRate?: number;
  sampleFormat?: string;
  /** Seconds, when the container says. */
  duration?: number;
  /** Input stream index of an embedded JPEG/PNG cover. */
  coverStream?: number;
}

/** Reads ffmpeg's input report (stderr of `ffmpeg -i <file> ...`). */
export function parseSourceReport(report: string): SourceInfo {
  const info: SourceInfo = {};
  const audio = /Stream #0:\d+[^\r\n]*?Audio:\s*([a-z0-9_]+)[^\r\n]*?,\s*(\d+)\s*Hz,\s*[^,\r\n]+,\s*([a-z0-9]+)/i.exec(report);
  if (audio) {
    info.codec = audio[1].toLowerCase();
    info.sampleRate = Number(audio[2]);
    info.sampleFormat = audio[3].toLowerCase();
  }
  const cover = /Stream #0:(\d+)[^\r\n]*?Video:\s*(?:mjpeg|png)\b/i.exec(report);
  if (cover) info.coverStream = Number(cover[1]);
  const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(report);
  if (time) {
    const seconds = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    if (seconds > 0) info.duration = seconds;
  }
  return info;
}

const LOSSY_CODECS = /^(mp3|mp3float|mp2|aac|vorbis|opus|wmav1|wmav2)$/;
/** 16 bits for 16-bit and lossy sources, 24 for everything else (hi-res, float, DSD). */
export function losslessDepth(info: SourceInfo): 16 | 24 {
  if (info.sampleFormat && /^(u8|s16)p?$/.test(info.sampleFormat)) return 16;
  if (info.codec && LOSSY_CODECS.test(info.codec)) return 16;
  return 24;
}

/**
 * The output rate, when the source's must change: lossy targets top out at
 * 48 kHz, lossless at 192 kHz (DSD). The 44.1 kHz family stays in its family.
 */
export function targetSampleRate(rate: number | undefined, lossless: boolean) {
  if (!rate || !Number.isFinite(rate)) return undefined;
  const limit = lossless ? 192000 : 48000;
  if (rate <= limit) return undefined;
  return rate % 44100 === 0 ? (lossless ? 176400 : 44100) : limit;
}

function codecArgs(format: ConvertFormat, info: SourceInfo) {
  const depth = losslessDepth(info);
  switch (format) {
    case "mp3": return ["-c:a", "libmp3lame", "-b:a", "320k"];
    case "flac": return ["-c:a", "flac", "-compression_level", "5",
      ...(depth === 16 ? ["-sample_fmt", "s16"] : ["-sample_fmt", "s32", "-bits_per_raw_sample", "24"])];
    case "wav": return ["-c:a", depth === 16 ? "pcm_s16le" : "pcm_s24le"];
    case "m4a": return ["-c:a", "aac", "-b:a", "256k"];
    case "ogg": return ["-c:a", "libvorbis", "-q:a", "6"];
    case "opus": return ["-c:a", "libopus", "-b:a", "192k"];
  }
}

/** Pass 1: the audio and the tags, with progress on stdout. */
export function encodeArgs(source: string, output: string, format: ConvertFormat, info: SourceInfo) {
  const spec = SPECS[format];
  // Ogg and Opus files keep their tags on the audio stream, not the file.
  const metadata = info.codec === "vorbis" || info.codec === "opus" ? "0:s:a:0" : "0";
  const rate = targetSampleRate(info.sampleRate, spec.lossless);
  return ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", source,
    "-map", "0:a:0", "-map_metadata", metadata, ...codecArgs(format, info),
    ...(rate ? ["-ar", String(rate)] : []), ...spec.extra,
    "-progress", "pipe:1", "-nostats", "-f", spec.muxer, output];
}

/**
 * Pass 2: the source's cover copied in beside the encoded audio. A separate
 * pass because ffmpeg reports no progress while a cover stream is mapped.
 */
export function coverArgs(encoded: string, source: string, output: string, format: ConvertFormat, coverStream: number) {
  const spec = SPECS[format];
  return ["-hide_banner", "-nostdin", "-v", "error", "-y", "-i", encoded, "-i", source,
    "-map", "0:a:0", "-map", `1:${coverStream}`, "-map_metadata", "0", "-c", "copy",
    "-disposition:v:0", "attached_pic", ...spec.extra, "-f", spec.muxer, output];
}

const exists = (file: string) => fs.promises.access(file).then(() => true, () => false);

/** "name.mp3", or "name (1).mp3", "name (2).mp3" … when taken. */
export async function availableName(folder: string, base: string, extension: string, taken: (file: string) => Promise<boolean> = exists) {
  for (let n = 0; n < 1000; n++) {
    const candidate = path.join(folder, n ? `${base} (${n})${extension}` : base + extension);
    if (!await taken(candidate)) return candidate;
  }
  throw new Error("CONVERT_NAME_TAKEN");
}

/** out_time_us from an ffmpeg -progress block, in seconds. */
export function progressSeconds(text: string) {
  let seconds: number | undefined;
  for (const match of text.matchAll(/out_time_us=(\d+)/g)) seconds = Number(match[1]) / 1e6;
  return seconds;
}

export interface ConvertJob {
  source: string;
  folder: string;
  format: ConvertFormat;
  /** The player's duration for the file, used when the container gives none. */
  duration?: number;
}

export interface ConvertState {
  running: boolean;
  /** The file being converted now. */
  active?: { name: string; format: ConvertFormat; progress?: number };
  /** Files this batch: since the queue last went from idle to busy. */
  total: number;
  done: number;
  failed: number;
  cancelled: boolean;
  /** The last failure, for the toast. */
  error?: string;
  /** File name of the last file written. */
  lastOutput?: string;
}

export interface AudioConverterDeps {
  ffmpeg(): string;
  /** Runs ffmpeg; rejects on a non-zero exit (message carries its stderr) or on abort. */
  run(executable: string, args: string[], onStdout: (text: string) => void, signal: AbortSignal): Promise<void>;
  /** ffmpeg's input report for the file (stderr); "" when it cannot be read. */
  probe(source: string): Promise<string>;
  onState(state: ConvertState): void;
  log(message: string): void;
  now?(): number;
}

export class AudioConverter {
  private readonly jobs: ConvertJob[] = [];
  private current?: { job: ConvertJob; abort: AbortController; progress?: number };
  private total = 0;
  private done = 0;
  private failed = 0;
  private cancelled = false;
  private error?: string;
  private lastOutputPath?: string;
  private lastEmit = 0;
  constructor(private readonly deps: AudioConverterDeps) {}

  get lastOutput() { return this.lastOutputPath; }
  get busy() { return Boolean(this.current) || this.jobs.length > 0; }

  state(): ConvertState {
    const current = this.current;
    return {
      running: this.busy,
      active: current ? { name: path.basename(current.job.source), format: current.job.format, progress: current.progress } : undefined,
      total: this.total, done: this.done, failed: this.failed, cancelled: this.cancelled,
      error: this.error, lastOutput: this.lastOutputPath ? path.basename(this.lastOutputPath) : undefined
    };
  }

  enqueue(job: ConvertJob) { this.enqueueMany([job]); }

  /**
   * Queues a batch (one state report for all of it). `rejected` are files the
   * request named that may not be read: counted as failed straight away.
   */
  enqueueMany(jobs: readonly ConvertJob[], rejected: readonly { source: string; error: string }[] = []) {
    if (!jobs.length && !rejected.length) return;
    if (!this.busy) {
      this.total = this.done = this.failed = 0;
      this.cancelled = false;
      this.error = undefined;
    }
    for (const { source, error } of rejected) {
      this.deps.log(`CONVERT_REJECTED ${JSON.stringify({ source, error })}`);
      this.error = error;
    }
    this.failed += rejected.length;
    this.jobs.push(...jobs);
    this.total += jobs.length + rejected.length;
    this.emit();
    void this.pump();
  }

  /** Drops the queued files and stops the one in progress (its partial output is deleted). */
  cancelAll() {
    if (!this.busy) return;
    this.total -= this.jobs.length;
    this.jobs.length = 0;
    this.cancelled = true;
    this.current?.abort.abort();
    this.emit();
  }

  private emit() {
    this.lastEmit = this.deps.now?.() ?? Date.now();
    this.deps.onState(this.state());
  }

  private async pump() {
    if (this.current) return;
    for (let job = this.jobs.shift(); job; job = this.jobs.shift()) {
      const abort = new AbortController();
      this.current = { job, abort };
      this.emit();
      try {
        this.lastOutputPath = await this.convert(job, abort.signal);
        this.done++;
      } catch (error) {
        if (abort.signal.aborted) this.total--;
        else {
          this.failed++;
          this.error = error instanceof Error ? error.message : String(error);
          this.deps.log(`CONVERT_FAILED ${JSON.stringify({ source: job.source, format: job.format, error: this.error.slice(-4000) })}`);
        }
      } finally { this.current = undefined; }
    }
    this.emit();
  }

  private async convert(job: ConvertJob, signal: AbortSignal) {
    const spec = SPECS[job.format];
    const info = parseSourceReport(await this.deps.probe(job.source).catch(() => ""));
    const duration = info.duration ?? (job.duration && job.duration > 0 ? job.duration : undefined);
    const id = crypto.randomUUID();
    const encoded = path.join(job.folder, `.astrelis-convert-${id}.tmp`);
    const covered = path.join(job.folder, `.astrelis-convert-${id}.cover.tmp`);
    try {
      let buffered = "";
      await this.deps.run(this.deps.ffmpeg(), encodeArgs(job.source, encoded, job.format, info), text => {
        buffered = (buffered + text).slice(-2000);
        const seconds = progressSeconds(buffered);
        if (!duration || seconds === undefined || !this.current) return;
        this.current.progress = Math.max(0, Math.min(1, seconds / duration));
        if ((this.deps.now?.() ?? Date.now()) - this.lastEmit >= 250) this.emit();
      }, signal);
      let result = encoded;
      if (spec.cover && info.coverStream !== undefined) {
        try {
          await this.deps.run(this.deps.ffmpeg(), coverArgs(encoded, job.source, covered, job.format, info.coverStream), () => undefined, signal);
          result = covered;
        } catch (error) {
          if (signal.aborted) throw error;
          this.deps.log(`CONVERT_COVER_SKIPPED ${JSON.stringify({ source: job.source, error: String(error).slice(-2000) })}`);
        }
      }
      if (signal.aborted) throw new Error("CONVERT_CANCELLED");
      const base = path.basename(job.source, path.extname(job.source));
      const target = await availableName(job.folder, base, spec.extension);
      await fs.promises.rename(result, target);
      return target;
    } finally {
      await fs.promises.rm(encoded, { force: true }).catch(() => undefined);
      await fs.promises.rm(covered, { force: true }).catch(() => undefined);
    }
  }
}
