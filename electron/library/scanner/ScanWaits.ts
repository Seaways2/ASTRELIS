import { awakeTicks } from "../awakeTicks";

const TICK_MS = 5_000;
/** Longer than Windows itself waits for a network share (60 s), so that its own error normally comes first. */
export const STORAGE_STALL_MS = 90_000;

function waitError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/**
 * The waits of one scan. A disk or share that has stopped answering can leave a
 * file operation open for ever, and Node cannot take it back; the scan only
 * stops waiting for it, after a limit or when it is cancelled.
 */
export class ScanWaits {
  private readonly open = new Set<{ ticks: number; limit: number; reject(error: Error): void }>();
  private readonly ticker: NodeJS.Timeout;

  constructor(private readonly signal?: AbortSignal, private readonly stallMs = STORAGE_STALL_MS, tickMs = TICK_MS, now?: () => number) {
    this.ticker = awakeTicks(tickMs, () => {
      for (const wait of [...this.open]) if (++wait.ticks * tickMs >= wait.limit)
        wait.reject(waitError("SCAN_TIMEOUT", `The storage did not answer for ${wait.limit / 1000} s`));
    }, () => { for (const wait of this.open) wait.ticks = 0; }, now);
    signal?.addEventListener("abort", this.cancel);
  }

  /** The operation's own result, SCAN_TIMEOUT or SCAN_CANCELLED, whichever comes first. */
  run<T>(operation: Promise<T>, limit = this.stallMs): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const wait = { ticks: 0, limit, reject: (error: unknown) => { this.open.delete(wait); reject(error); } };
      this.open.add(wait);
      operation.then(value => { this.open.delete(wait); resolve(value); }, wait.reject);
      if (this.signal?.aborted) this.cancel();
    });
  }

  close() {
    clearInterval(this.ticker);
    this.signal?.removeEventListener("abort", this.cancel);
  }

  private readonly cancel = () => {
    for (const wait of [...this.open]) wait.reject(waitError("SCAN_CANCELLED", "The scan was cancelled"));
  };
}
