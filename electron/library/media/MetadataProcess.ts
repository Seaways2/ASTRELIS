import path from "node:path";
import { awakeTicks } from "../awakeTicks";
import {
  METADATA_HEARTBEAT_MS, METADATA_MAX_ABANDONED, METADATA_MAX_RUNNING,
  type AudioTagOptions, type AudioTags, type MetadataReader, type MetadataReply, type MetadataRequest
} from "./metadataProtocol";

/** The part of Electron's UtilityProcess used here. */
export interface MetadataChild {
  postMessage(message: MetadataRequest): void;
  on(event: "message", listener: (reply: MetadataReply) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  on(event: "error", listener: (type: string) => void): unknown;
  kill(): unknown;
}

export interface MetadataProcessOptions {
  spawn(): MetadataChild;
  log(message: string): void;
  heartbeatMs?: number;
  /** The process is closed after this long without work. */
  idleMs?: number;
  /** A file is given up on after this long without any data from it. */
  stallMs?: number;
  /** A file is given up on after this long even if data keeps coming. */
  fileLimitMs?: number;
  now?: () => number;
}

interface Job {
  request: MetadataRequest;
  signal?: AbortSignal;
  resolve(tags: AudioTags): void;
  reject(error: Error): void;
  /** Ticks since it was started, and since it last delivered data. */
  ticks: number;
  quiet: number;
  /** It was being read when the process died, so it is read again with nothing beside it. */
  suspect?: boolean;
}

/** Heartbeats missed in a row before the process counts as stuck. */
const MISSED_HEARTBEATS = 6;
/**
 * Longer than Windows itself waits for a network share (60 s), so that its own
 * error, which says more, normally comes first. The size of a file does not
 * matter: a large one on a slow share keeps delivering data.
 */
const STALL_MS = 90_000;
/** Only for a parser that reads on for ever; an MP3 read whole over slow Wi-Fi takes minutes. */
const FILE_LIMIT_MS = 15 * 60_000;

function readError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/**
 * Reads audio tags in a separate process, started on first use. A file that
 * kills or hangs the parser fails alone: files that were being read beside it
 * are read again, one at a time, which also shows which one is at fault.
 *
 * A file that stops delivering data while the process is well is given up on.
 * Its read cannot be taken back and holds a thread until the process closes, so
 * the process is replaced as soon as nothing else is being read in it; after a
 * few such files no new ones are started until then. No other file is
 * interrupted for it.
 */
export class MetadataProcess implements MetadataReader {
  private child?: MetadataChild;
  private readonly running = new Map<number, Job>();
  private readonly waiting: Job[] = [];
  /** Files given up on that the process may still be busy with; their answers are ignored. */
  private readonly abandoned = new Set<number>();
  private nextId = 1;
  private idleTimer?: NodeJS.Timeout;
  private watchdog?: NodeJS.Timeout;
  private missed = 0;
  private disposed = false;

  constructor(private readonly options: MetadataProcessOptions) {}

  parseFile(filePath: string, options?: AudioTagOptions, signal?: AbortSignal): Promise<AudioTags> {
    if (this.disposed) return Promise.reject(readError("METADATA_STOPPED", "Tag reading has stopped"));
    if (signal?.aborted) return Promise.reject(readError("METADATA_CANCELLED", "Tag reading was cancelled"));
    return new Promise((resolve, reject) => {
      const cancel = () => this.cancelAborted();
      const settled = () => signal?.removeEventListener("abort", cancel);
      signal?.addEventListener("abort", cancel);
      this.waiting.push({
        request: { id: this.nextId++, filePath, options }, signal, ticks: 0, quiet: 0,
        resolve: tags => { settled(); resolve(tags); },
        reject: error => { settled(); reject(error); }
      });
      this.pump();
    });
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    const jobs = [...this.running.values(), ...this.waiting.splice(0)];
    this.running.clear();
    this.stopChild();
    for (const job of jobs) job.reject(readError("METADATA_STOPPED", "Tag reading has stopped"));
  }

  private pump() {
    clearTimeout(this.idleTimer);
    if (!this.running.size && this.abandoned.size) this.stopChild();
    while (this.waiting.length && this.mayStart(this.waiting[0])) this.start(this.waiting.shift()!);
    // Whoever waits for a file relies on the watchdog to end a wait that would
    // not end by itself, so it keeps Node running until then, but no longer.
    if (this.running.size) this.watchdog?.ref();
    else if (this.child) {
      this.watchdog?.unref();
      this.idleTimer = setTimeout(() => this.stopChild(), this.options.idleMs ?? 30_000);
      this.idleTimer.unref();
    }
  }

  private mayStart(job: Job) {
    if (this.running.size >= METADATA_MAX_RUNNING || this.abandoned.size >= METADATA_MAX_ABANDONED) return false;
    // A suspect runs alone: nothing beside it, nothing started after it.
    return !(job.suspect && this.running.size) && ![...this.running.values()].some(other => other.suspect);
  }

  private start(job: Job) {
    const { id } = job.request;
    job.ticks = job.quiet = 0;
    try {
      this.child ??= this.spawn();
      this.running.set(id, job);
      this.child.postMessage(job.request);
    } catch (error) {
      this.running.delete(id);
      job.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private spawn() {
    const child = this.options.spawn();
    this.missed = 0;
    this.watchdog = awakeTicks(this.options.heartbeatMs ?? METADATA_HEARTBEAT_MS, () => this.tick(), () => {
      this.missed = 0;
      for (const job of this.running.values()) job.quiet = 0;
    }, this.options.now);
    child.on("message", reply => {
      if (this.child !== child) return;
      this.missed = 0;
      if ("alive" in reply) {
        for (const id of reply.progressed ?? []) {
          const job = this.running.get(id);
          if (job) job.quiet = 0;
        }
        return;
      }
      if (this.abandoned.delete(reply.id)) return this.pump();
      const job = this.running.get(reply.id);
      if (!job) return;
      this.running.delete(reply.id);
      if ("tags" in reply) job.resolve(reply.tags);
      else job.reject(Object.assign(new Error(reply.error.message), { name: reply.error.name, code: reply.error.code }));
      this.pump();
    });
    child.on("exit", code => {
      if (this.child !== child) return;
      this.options.log(`Tag reader exited (${code}) with ${this.running.size} file(s) in progress`);
      this.recover();
    });
    // Reported before a fatal exit; "exit" does the recovery.
    child.on("error", type => this.options.log(`Tag reader failed: ${type}`));
    return child;
  }

  private tick() {
    if (!this.running.size) return;
    if (++this.missed >= MISSED_HEARTBEATS) {
      this.options.log(`Tag reader stopped answering with ${this.running.size} file(s) in progress`);
      return this.recover();
    }
    const tickMs = this.options.heartbeatMs ?? METADATA_HEARTBEAT_MS;
    const stallMs = this.options.stallMs ?? STALL_MS, limitMs = this.options.fileLimitMs ?? FILE_LIMIT_MS;
    let gaveUp = false;
    for (const job of [...this.running.values()]) {
      const stalled = ++job.quiet * tickMs >= stallMs;
      if (++job.ticks * tickMs < limitMs && !stalled) continue;
      const reason = stalled ? `no data arrived for ${stallMs / 1000} s` : `it was not finished after ${limitMs / 1000} s`;
      this.options.log(`Tag reader gave up on "${path.basename(job.request.filePath)}": ${reason}`);
      this.abandon(job, readError("METADATA_TIMEOUT", `The file's tags could not be read: ${reason}`));
      gaveUp = true;
    }
    if (gaveUp) this.pump();
  }

  private abandon(job: Job, error: Error) {
    this.running.delete(job.request.id);
    this.abandoned.add(job.request.id);
    job.reject(error);
  }

  /** All at once, so that none of them is started in the place of another. */
  private cancelAborted() {
    const cancelled = (job: Job) => job.signal?.aborted;
    const error = () => readError("METADATA_CANCELLED", "Tag reading was cancelled");
    for (const job of this.waiting.filter(cancelled)) {
      this.waiting.splice(this.waiting.indexOf(job), 1);
      job.reject(error());
    }
    for (const job of [...this.running.values()].filter(cancelled)) this.abandon(job, error());
    this.pump();
  }

  /** The process is gone or stuck: its files are read again, except one that was alone in it. */
  private recover() {
    const interrupted = [...this.running.values()];
    const alone = interrupted.length === 1 && !this.abandoned.size;
    this.running.clear();
    this.stopChild();
    for (const job of interrupted.reverse()) {
      if (job.suspect || alone)
        job.reject(readError("METADATA_CRASHED", "The file's tags could not be read: it stopped the tag reader"));
      else this.waiting.unshift(Object.assign(job, { suspect: true }));
    }
    this.pump();
  }

  private stopChild() {
    const child = this.child;
    this.child = undefined;
    this.abandoned.clear();
    clearInterval(this.watchdog);
    try { child?.kill(); } catch { /* It has already exited. */ }
  }
}
