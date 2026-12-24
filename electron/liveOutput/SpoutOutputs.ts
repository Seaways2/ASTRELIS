import { LIVE_PAGES, type LivePage } from "./LiveOutputServer";

// The Spout2 outputs (docs/notes/LIVE-OUTPUT-PLAN.md, section 6): up to three senders,
// each an output page drawn by a hidden window (spoutPage.ts) whose frames go
// to a Spout sender (native-window/spout_output.cpp). No Electron import: the
// tests run it with fake windows and a fake module.

/** Drawn at these sizes; receivers scale them. The same sizes as recommended for the OBS browser sources. */
export const SPOUT_SIZES: Record<LivePage, { width: number; height: number }> = {
  visualizer: { width: 1920, height: 1080 },
  lyrics: { width: 1280, height: 360 },
  nowplaying: { width: 800, height: 200 }
};
/** The names receivers list (Spout adds _1 when another program already uses one). */
export const SPOUT_NAMES: Record<LivePage, string> = {
  visualizer: "ASTRELIS - Visualizer",
  lyrics: "ASTRELIS - Lyrics",
  nowplaying: "ASTRELIS - Now Playing"
};

export interface SpoutModule {
  /** Copies one frame to the sender, on a worker thread; the frame may be released once it settles. */
  send(name: string, handle: Buffer, width: number, height: number): Promise<{
    /** As receivers list it. */
    name: string;
    /** Set when this frame (re)opened the graphics card: the other senders have no picture until their next frame. */
    adapter?: string;
  }>;
  /** Announces the last frame again, also on a worker thread: receivers opened later fetch it only then. */
  repeat(name: string): Promise<unknown>;
  close(name: string): void;
}

export interface SpoutFrame {
  handle: Buffer;
  /** Chromium has few frame textures: each must come back soon. */
  release(): void;
}

export interface SpoutPageOptions {
  page: LivePage;
  url: string;
  width: number;
  height: number;
  /** Undefined: the frame came without a texture (Chromium is not drawing on the graphics card). */
  onFrame(frame: SpoutFrame | undefined): void;
  /** The page is gone (crashed, not loaded); it is closed already. */
  onLost(reason: string): void;
}

export interface SpoutPage {
  /** Draw the page again, also when nothing on it changed. */
  repaint(): void;
  close(): void;
}

/**
 * MODULE: the native module is missing or does not load; NO_GPU: frames without textures; LIST: no way into
 * Spout's sender list, as when OBS runs as administrator and was first; FAILED: see the log.
 */
export type SpoutError = "MODULE" | "NO_GPU" | "LIST" | "FAILED";
export interface SpoutState {
  status: "off" | "starting" | "sending" | "failed";
  /** While sending: the name in the receivers' lists. */
  name?: string;
  error?: SpoutError;
}
export type SpoutStates = Record<LivePage, SpoutState>;

export interface SpoutOutputsOptions {
  load(): SpoutModule;
  openPage(options: SpoutPageOptions): SpoutPage;
  onState(): void;
  log(message: string): void;
  /** A lost page opens again after this long (default 2 s). */
  reopenMs?: number;
  /** Without graphics acceleration a page is tried again this rarely (default 30 s). */
  noGpuMs?: number;
  /** After a failed frame the page is drawn again after this long: a still page sends no other (default 250 ms). */
  retryMs?: number;
  /** A page that stands still has its last frame announced again this often (default 250 ms). */
  repeatMs?: number;
}

/** So many failed frames in a row are shown as a failure; fewer are a busy receiver. */
const FAILURES_SHOWN = 8;

class Sender {
  private view?: SpoutPage;
  private reopen?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private still?: NodeJS.Timeout;
  private sending?: Promise<void>;
  /** The newest frame that came while another was being sent. Older ones are skipped. */
  private next?: SpoutFrame;
  private failures = 0;
  private closed = false;
  state: SpoutState = { status: "starting" };

  constructor(private readonly page: LivePage, private readonly url: string, private readonly module: SpoutModule,
    private readonly options: SpoutOutputsOptions, private readonly repaintOthers: () => void) {
    this.open();
  }

  repaint() { this.view?.repaint(); }

  async close() {
    this.closed = true;
    clearTimeout(this.reopen);
    clearTimeout(this.retry);
    clearTimeout(this.still);
    this.view?.close();
    this.view = undefined;
    this.next?.release();
    this.next = undefined;
    // The module's lock is taken while a frame is on its way: never wait for it on this thread.
    await this.sending;
    this.module.close(SPOUT_NAMES[this.page]);
  }

  private open() {
    try {
      this.view = this.options.openPage({
        page: this.page, url: this.url, ...SPOUT_SIZES[this.page],
        onFrame: frame => this.frame(frame),
        onLost: reason => this.lost(reason)
      });
    } catch (error) { this.lost(message(error)); }
  }

  private lost(reason: string) {
    this.view = undefined;
    if (this.closed) return;
    this.options.log(`Spout ${this.page}: ${reason}`);
    this.show({ status: "failed", error: "FAILED" });
    this.openLater(this.options.reopenMs ?? 2000);
  }

  /** Chromium does not draw on the graphics card: the page would only cost processor time, for nobody. */
  private noGpu() {
    this.view?.close();
    this.view = undefined;
    this.next?.release();
    this.next = undefined;
    this.show({ status: "failed", error: "NO_GPU" });
    this.openLater(this.options.noGpuMs ?? 30_000);
  }

  private openLater(ms: number) {
    clearTimeout(this.reopen);
    this.reopen = setTimeout(() => { if (!this.closed) this.open(); }, ms);
  }

  private frame(frame: SpoutFrame | undefined) {
    if (this.closed) return frame?.release();
    if (!frame) return this.noGpu();
    if (this.sending) {
      this.next?.release();
      this.next = frame;
      return;
    }
    this.sending = this.send(frame);
  }

  /** Sends the frame and any newer one that comes meanwhile; without one, announces the last again. */
  private async send(first?: SpoutFrame) {
    clearTimeout(this.still);
    // Ends after "sending" is set, even when the module refuses the frame at once.
    await null;
    if (!first) {
      try { await this.module.repeat(SPOUT_NAMES[this.page]); }
      catch { /* The next frame tells what is wrong. */ }
    }
    for (let frame = first ?? this.next; frame; frame = this.next) {
      if (frame === this.next) this.next = undefined;
      const { width, height } = SPOUT_SIZES[this.page];
      try {
        const sent = await this.module.send(SPOUT_NAMES[this.page], frame.handle, width, height);
        this.failures = 0;
        clearTimeout(this.retry);
        if (sent.adapter) {
          this.options.log(`Spout sends on ${sent.adapter}`);
          this.repaintOthers();
        }
        // Not for the last frame of a page that is gone meanwhile.
        if (!this.closed && this.view) this.show({ status: "sending", name: sent.name });
      } catch (error) {
        this.failed(message(error));
      } finally {
        frame.release();
      }
    }
    this.sending = undefined;
    if (this.closed || this.state.status !== "sending") return;
    this.still = setTimeout(() => { if (!this.sending) this.sending = this.send(); }, this.options.repeatMs ?? 250);
  }

  private failed(reason: string) {
    if (this.closed) return;
    if (++this.failures === FAILURES_SHOWN) this.options.log(`Spout ${this.page}: frames not sent: ${reason}`);
    if (this.failures >= FAILURES_SHOWN) this.show({ status: "failed", error: reason.startsWith("sender list") ? "LIST" : "FAILED" });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.repaint(), this.options.retryMs ?? 250);
  }

  private show(next: SpoutState) {
    if (next.status === this.state.status && next.name === this.state.name && next.error === this.state.error) return;
    this.state = next;
    this.options.onState();
  }
}

export class SpoutOutputs {
  private readonly senders = new Map<LivePage, Sender>();
  private module?: SpoutModule;
  private moduleFailed = false;
  private wanted: ReadonlySet<LivePage> = new Set();
  private base?: string;

  constructor(private readonly options: SpoutOutputsOptions) {}

  get states(): SpoutStates {
    const of = (page: LivePage): SpoutState => {
      if (!this.wanted.has(page)) return { status: "off" };
      return this.senders.get(page)?.state ?? { status: "failed", error: this.moduleFailed ? "MODULE" : "FAILED" };
    };
    return { visualizer: of("visualizer"), lyrics: of("lyrics"), nowplaying: of("nowplaying") };
  }

  /** Sends exactly these pages, served at base (http://127.0.0.1:port; undefined: none can be served). */
  async show(pages: readonly LivePage[], base: string | undefined) {
    const moved = base !== this.base;
    this.wanted = new Set(pages);
    this.base = base;
    const closing: Promise<void>[] = [];
    for (const [page, sender] of this.senders) {
      if (this.wanted.has(page) && !moved) continue;
      this.senders.delete(page);
      closing.push(sender.close());
    }
    await Promise.all(closing);
    if (!pages.length || base === undefined) return;
    const module = this.loaded();
    if (!module) return;
    for (const page of LIVE_PAGES) {
      if (!this.wanted.has(page) || this.senders.has(page)) continue;
      this.senders.set(page, new Sender(page, `${base}/live/${page}`, module, this.options, () => {
        for (const [other, sender] of this.senders) if (other !== page) sender.repaint();
      }));
    }
  }

  private loaded() {
    if (this.module) return this.module;
    try {
      this.module = this.options.load();
      this.moduleFailed = false;
    } catch (error) {
      this.moduleFailed = true;
      this.options.log(`Spout module not loaded: ${message(error)}`);
    }
    return this.module;
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
