import type { ResolvedStream } from "./OnlineProvider";

export interface StreamUrlCacheOptions {
  /** Lifetime when the provider gives no expiry. NetEase's real signature lifetime is unknown: 5 minutes is conservative. */
  defaultTtlMs?: number;
  /** A URL is dropped this long before the expiry the provider reported. */
  expiryMarginMs?: number;
  maxEntries?: number;
  now?: () => number;
}

type Entry = { stream: ResolvedStream; expiresAt: number };

/**
 * Signed CDN URLs per (provider, id). The media element issues a new Range
 * request on every seek; without this each one re-ran the whole resolve chain
 * (up to six API calls for NetEase). Concurrent requests for the same track
 * share one resolve, and a failed resolve is never cached.
 */
export class StreamUrlCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<ResolvedStream>>();
  private readonly defaultTtlMs: number;
  private readonly expiryMarginMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(private readonly resolve: (provider: string, id: string) => Promise<ResolvedStream>, options: StreamUrlCacheOptions = {}) {
    this.defaultTtlMs = options.defaultTtlMs ?? 5 * 60_000;
    this.expiryMarginMs = options.expiryMarginMs ?? 30_000;
    this.maxEntries = options.maxEntries ?? 200;
    this.now = options.now ?? Date.now;
  }

  private static key(provider: string, id: string) { return `${provider}\u0000${id}`; }

  get(provider: string, id: string): Promise<ResolvedStream> {
    const key = StreamUrlCache.key(provider, id);
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > this.now()) return Promise.resolve(cached.stream);
    if (cached) this.entries.delete(key);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const request = this.resolve(provider, id).then(stream => {
      // invalidate() during the resolve means this answer is already stale.
      if (this.pending.get(key) === request) {
        const expiresAt = stream.expiresAt ? stream.expiresAt - this.expiryMarginMs : this.now() + this.defaultTtlMs;
        if (expiresAt > this.now()) this.store(key, { stream, expiresAt });
      }
      return stream;
    }).finally(() => {
      if (this.pending.get(key) === request) this.pending.delete(key);
    });
    this.pending.set(key, request);
    return request;
  }

  private store(key: string, entry: Entry) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    // Oldest first: Map iteration follows insertion order.
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value as string);
  }

  /** After the CDN refused a URL (403/404/410) the next get() resolves again. */
  invalidate(provider: string, id: string) {
    const key = StreamUrlCache.key(provider, id);
    this.entries.delete(key);
    this.pending.delete(key);
  }

  /** Logging out or disabling a provider makes its signed URLs meaningless. */
  clear(provider?: string) {
    if (!provider) { this.entries.clear(); this.pending.clear(); return; }
    const prefix = `${provider}\u0000`;
    for (const key of [...this.entries.keys()]) if (key.startsWith(prefix)) this.entries.delete(key);
    for (const key of [...this.pending.keys()]) if (key.startsWith(prefix)) this.pending.delete(key);
  }

  get size() { return this.entries.size; }
}
