import type { BrowserWindow } from "electron";

export interface ExternalOpenQueueDeps {
  getMainWindow(): BrowserWindow | null;
  showMainWindow(): void;
  /** Lets the player read a file it was asked to open. */
  authorizeFile(file: string): void;
  sendToMainWindow(channel: string, ...args: unknown[]): void;
  writeLog(level: string, message: string): void;
}

/** Audio files opened from Explorer or the command line, held until the page can take them. */
export class ExternalOpenQueue {
  private timer: NodeJS.Timeout | undefined;
  private rendererAccepts = false;

  constructor(private pending: string[], private readonly deps: ExternalOpenQueueDeps) {}

  /** The page listens now; it gets what was opened before. */
  rendererReady() {
    this.rendererAccepts = true;
    this.flush();
  }

  /** The page is (re)loading and cannot take files until it reports ready again. */
  rendererLoading() {
    this.rendererAccepts = false;
  }

  queue(files: string[]) {
    if (!files.length) return;
    const combined = new Map(this.pending.map(file => [file.toLocaleLowerCase(), file]));
    for (const file of files) combined.set(file.toLocaleLowerCase(), file);
    this.pending = [...combined.values()];
    if (this.deps.getMainWindow()) this.deps.showMainWindow();
    if (this.timer) clearTimeout(this.timer);
    // Explorer can start one secondary process per selected file. A short batch
    // window keeps that operation ordered and starts playback from the first one.
    this.timer = setTimeout(() => this.flush(), 120);
  }

  private flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const mainWindow = this.deps.getMainWindow();
    if (!this.rendererAccepts || !mainWindow || mainWindow.isDestroyed() || !this.pending.length) return;
    const files = this.pending;
    this.pending = [];
    files.forEach(file => this.deps.authorizeFile(file));
    this.deps.writeLog("INFO", `External open dispatched: ${files.length} audio file(s)`);
    this.deps.sendToMainWindow("external-open-files", files);
  }
}
