import { METADATA_HEARTBEAT_MS, type AudioTagOptions, type AudioTags, type MetadataReader, type MetadataReply, type MetadataRequest } from "./metadataProtocol";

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
}

interface Job {
  request: MetadataRequest;
  resolve(tags: AudioTags): void;
  reject(error: Error): void;
  /** It was being read when the process died, so it is read again with nothing beside it. */
  suspect?: boolean;
}

/** Heartbeats missed in a row before the process counts as stuck. */
const MISSED_HEARTBEATS = 6;

function readError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/**
 * Reads audio tags in a separate process, started on first use. A file that
 * kills or hangs the parser fails alone: files that were being read beside it
 * are read again, one at a time, which also shows which one is at fault.
 */
export class MetadataProcess implements MetadataReader {
  private child?: MetadataChild;
  private readonly running = new Map<number, Job>();
  private readonly waiting: Job[] = [];
  private nextId = 1;
  private idleTimer?: NodeJS.Timeout;
  private watchdog?: NodeJS.Timeout;
  private missed = 0;
  private disposed = false;

  constructor(private readonly options: MetadataProcessOptions) {}

  parseFile(filePath: string, options?: AudioTagOptions): Promise<AudioTags> {
    if (this.disposed) return Promise.reject(readError("METADATA_STOPPED", "Tag reading has stopped"));
    return new Promise((resolve, reject) => {
      this.waiting.push({ request: { id: this.nextId++, filePath, options }, resolve, reject });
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
    while (this.waiting.length) {
      // A suspect runs alone: nothing beside it, nothing started after it.
      const suspectRunning = [...this.running.values()].some(job => job.suspect);
      if (suspectRunning || (this.waiting[0].suspect && this.running.size)) return;
      this.start(this.waiting.shift()!);
    }
    if (!this.running.size && this.child) {
      this.idleTimer = setTimeout(() => this.stopChild(), this.options.idleMs ?? 30_000);
      this.idleTimer.unref();
    }
  }

  private start(job: Job) {
    const { id } = job.request;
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
    // Counted in ticks rather than by the clock: after the computer sleeps, a
    // deadline would have passed before the process had a chance to answer.
    this.watchdog = setInterval(() => {
      if (this.running.size && ++this.missed >= MISSED_HEARTBEATS) this.stuck();
    }, this.options.heartbeatMs ?? METADATA_HEARTBEAT_MS);
    this.watchdog.unref();
    child.on("message", reply => {
      if (this.child !== child) return;
      this.missed = 0;
      if ("alive" in reply) return;
      const job = this.running.get(reply.id);
      if (!job) return;
      this.running.delete(reply.id);
      if ("tags" in reply) job.resolve(reply.tags);
      else job.reject(Object.assign(new Error(reply.error.message), { name: reply.error.name, code: reply.error.code }));
      this.pump();
    });
    child.on("exit", code => {
      if (this.child !== child) return;
      this.stopChild();
      this.options.log(`Tag reader exited (${code}) with ${this.running.size} file(s) in progress`);
      this.recover();
    });
    // Reported before a fatal exit; "exit" does the recovery.
    child.on("error", type => this.options.log(`Tag reader failed: ${type}`));
    return child;
  }

  private stuck() {
    this.options.log(`Tag reader stopped answering with ${this.running.size} file(s) in progress`);
    this.stopChild();
    this.recover();
  }

  /** The process is gone: its files are read again, except one that was alone in it. */
  private recover() {
    const interrupted = [...this.running.values()];
    this.running.clear();
    for (const job of interrupted.reverse()) {
      if (job.suspect || interrupted.length === 1)
        job.reject(readError("METADATA_CRASHED", "The file's tags could not be read: it stopped the tag reader"));
      else this.waiting.unshift(Object.assign(job, { suspect: true }));
    }
    this.pump();
  }

  private stopChild() {
    const child = this.child;
    this.child = undefined;
    clearInterval(this.watchdog);
    try { child?.kill(); } catch { /* It has already exited. */ }
  }
}
