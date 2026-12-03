import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  OnlineError,
  isOnlineProviderId,
  type OnlineAccount,
  type OnlineLoginMethod,
  type OnlineLyrics,
  type OnlinePage,
  type OnlinePlaylist,
  type OnlineProvider,
  type OnlineProviderCapabilities,
  type OnlineProviderId,
  type OnlineProviderInfo,
  type OnlineSong,
  type QrLoginPoll,
  type QrLoginTicket,
  type ResolvedStream
} from "./OnlineProvider";
import { NETEASE_CAPABILITIES, createNeteaseProvider } from "./providers/netease";
import { YOUTUBE_CAPABILITIES, createYouTubeProvider, type YouTubeProviderDeps } from "./providers/youtube";
import { YOUTUBE_STREAM_CAPABILITIES, createYouTubeStreamProvider, type YouTubeStreamProviderDeps } from "./providers/youtubeStream";
import { KUGOU_CAPABILITIES, createKugouProvider, type KugouProviderDeps } from "./providers/kugou";
import { QQ_CAPABILITIES, createQqProvider, type QqProviderDeps } from "./providers/qq";

/**
 * A provider as the registry knows it before first use: its capabilities are
 * static, `create` runs only when a request needs the provider, so starting
 * the app never loads an upstream API package.
 */
export interface OnlineProviderDescriptor {
  id: OnlineProviderId;
  capabilities: OnlineProviderCapabilities;
  /** Unofficial sources start disabled and ask for consent first. */
  enabledByDefault: boolean;
  create(): OnlineProvider;
}

export interface OnlineRegistryOptions {
  /** userData/online-sources.json: which sources are switched on. Not secret, no credentials. */
  settingsFile: string;
  /** In display order. */
  descriptors: OnlineProviderDescriptor[];
  now?: () => number;
  createTicket?: () => string;
  loginTimeoutMs?: number;
  requestTimeoutMs?: number;
  /** source:prepare of an openStream provider: its first plan may load a player script and set up BotGuard. */
  prepareTimeoutMs?: number;
  qrLifetimeMs?: number;
}

type QrSession = { ticket: string; provider: OnlineProviderId; key: string; expiresAt: number };

const QR_LIFETIME_MS = 5 * 60_000;

export class OnlineRegistry {
  private readonly descriptors = new Map<OnlineProviderId, OnlineProviderDescriptor>();
  private readonly instances = new Map<OnlineProviderId, OnlineProvider>();
  private enabled: Partial<Record<OnlineProviderId, boolean>> | undefined;
  private readonly qrSessions = new Map<string, QrSession>();
  private readonly loginGeneration = new Map<OnlineProviderId, number>();
  private readonly now: () => number;
  private readonly createTicket: () => string;
  private readonly loginTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly prepareTimeoutMs: number;
  private readonly qrLifetimeMs: number;

  constructor(private readonly options: OnlineRegistryOptions) {
    for (const descriptor of options.descriptors) this.descriptors.set(descriptor.id, descriptor);
    this.now = options.now ?? Date.now;
    this.createTicket = options.createTicket ?? (() => crypto.randomBytes(16).toString("hex"));
    this.loginTimeoutMs = options.loginTimeoutMs ?? 20_000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.prepareTimeoutMs = options.prepareTimeoutMs ?? Math.max(this.requestTimeoutMs, 75_000);
    this.qrLifetimeMs = options.qrLifetimeMs ?? QR_LIFETIME_MS;
  }

  /** Registered ids, in display order. */
  ids(): OnlineProviderId[] { return [...this.descriptors.keys()]; }

  /** Only registered ids pass (ONLINE_PROVIDER_IDS may name ids a registry does not offer). */
  has(id: unknown): id is OnlineProviderId { return isOnlineProviderId(id) && this.descriptors.has(id); }

  private loadEnabled() {
    if (this.enabled) return this.enabled;
    const enabled: Partial<Record<OnlineProviderId, boolean>> = {};
    try {
      const stored = JSON.parse(fs.readFileSync(this.options.settingsFile, "utf8")) as { enabled?: Record<string, unknown> } | null;
      for (const [id, value] of Object.entries(stored?.enabled ?? {}))
        if (this.has(id) && typeof value === "boolean") enabled[id] = value;
    } catch { /* First launch or an unreadable file: defaults. */ }
    return this.enabled = enabled;
  }

  isEnabled(id: OnlineProviderId): boolean {
    const descriptor = this.descriptors.get(id);
    if (!descriptor) return false;
    return this.loadEnabled()[id] ?? descriptor.enabledByDefault;
  }

  list(): OnlineProviderInfo[] {
    return this.ids().map(id => ({ id, capabilities: this.descriptors.get(id)!.capabilities, enabled: this.isEnabled(id) }));
  }

  /**
   * Persists the switch. Turning a source off also ends its pending QR login
   * and disposes its instance: switching off withdraws the consent an
   * unofficial client was started under, so nothing of it (YouTube's hidden
   * sandbox page running BotGuard, cached sessions and signed addresses) may
   * keep running until the app quits. Switched on again, it is created anew.
   */
  setEnabled(id: OnlineProviderId, enabled: boolean): boolean {
    if (!this.descriptors.has(id)) throw new OnlineError("INVALID_INPUT", `unknown provider ${id}`);
    const flags = { ...this.loadEnabled(), [id]: enabled };
    this.enabled = flags;
    if (!enabled) {
      this.endProviderLogins(id);
      const instance = this.instances.get(id);
      this.instances.delete(id);
      void instance?.dispose?.().catch(() => undefined);
    }
    try {
      fs.mkdirSync(path.dirname(this.options.settingsFile), { recursive: true });
      const temporary = `${this.options.settingsFile}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ v: 1, enabled: flags }, null, 2), "utf8");
      fs.renameSync(temporary, this.options.settingsFile);
      return true;
    } catch { return false; /* Applies until the app quits. */ }
  }

  /** The provider instance, created on first use; DISABLED when switched off. */
  provider(id: OnlineProviderId): OnlineProvider {
    const descriptor = this.descriptors.get(id);
    if (!descriptor) throw new OnlineError("INVALID_INPUT", `unknown provider ${id}`);
    if (!this.isEnabled(id)) throw new OnlineError("DISABLED");
    let instance = this.instances.get(id);
    if (!instance) { instance = descriptor.create(); this.instances.set(id, instance); }
    return instance;
  }

  /** For the stream protocol: enabled stream providers only, never throws. */
  streamProvider(id: string): OnlineProvider | undefined {
    if (!this.has(id) || !this.isEnabled(id) || this.descriptors.get(id)!.capabilities.playback !== "stream") return undefined;
    try { return this.provider(id); } catch { return undefined; }
  }

  isValidMediaId(id: OnlineProviderId, mediaId: unknown): mediaId is string {
    return typeof mediaId === "string" && mediaId.length > 0 && mediaId.length <= 200 && this.provider(id).isValidMediaId(mediaId);
  }

  /** Playlist ids: the provider's own check when its playlists are named differently from its tracks. */
  isValidPlaylistId(id: OnlineProviderId, playlistId: unknown): playlistId is string {
    if (typeof playlistId !== "string" || !playlistId.length || playlistId.length > 200) return false;
    const provider = this.provider(id);
    return provider.isValidPlaylistId ? provider.isValidPlaylistId(playlistId) : provider.isValidMediaId(playlistId);
  }

  /** Whether the provider answers stream requests itself (openStream) instead of handing out a CDN URL. */
  opensStreams(id: OnlineProviderId): boolean {
    return typeof this.streamProvider(id)?.openStream === "function";
  }

  /** source:prepare for an openStream provider: plans the track (and fails the same way playback would). */
  async prepareStream(id: OnlineProviderId, mediaId: string): Promise<{ preview: boolean }> {
    const provider = this.streamProvider(id);
    if (!provider?.openStream) throw new OnlineError("UNSUPPORTED", `${id} does not open streams itself`);
    if (!provider.isValidMediaId(mediaId)) throw new OnlineError("INVALID_INPUT", "invalid media id");
    if (!provider.prepareStream) return { preview: false };
    return this.timed(provider.prepareStream(mediaId), this.prepareTimeoutMs);
  }

  private timed<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OnlineError("NETWORK", `timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  private capability<K extends keyof OnlineProvider>(id: OnlineProviderId, method: K): OnlineProvider {
    const provider = this.provider(id);
    if (typeof provider[method] !== "function") throw new OnlineError("UNSUPPORTED", `${id} has no ${String(method)}`);
    return provider;
  }

  async account(id: OnlineProviderId): Promise<OnlineAccount> {
    return this.timed(this.provider(id).account(), this.loginTimeoutMs);
  }

  async startLogin(id: OnlineProviderId, method: OnlineLoginMethod): Promise<QrLoginTicket> {
    const provider = this.capability(id, "startQrLogin");
    if (!provider.capabilities.login.includes(method) || method === "embedded-web" || !provider.pollQrLogin)
      throw new OnlineError("UNSUPPORTED", `${id} has no ${method} login`);
    // One QR login per provider: a new code replaces the one on screen.
    this.cancelProviderLogins(id);
    // Overlapping starts (StrictMode's double mount, a double-clicked refresh)
    // can finish in any order; only the newest may replace the stored session,
    // or an older reply would delete the code the dialog is showing.
    const generation = (this.loginGeneration.get(id) ?? 0) + 1;
    this.loginGeneration.set(id, generation);
    const started = await this.timed(provider.startQrLogin!(method), this.loginTimeoutMs);
    const lifetimeEnd = this.now() + this.qrLifetimeMs;
    const expiresAt = started.expiresAt ? Math.min(started.expiresAt, lifetimeEnd) : lifetimeEnd;
    const ticket = this.createTicket();
    // Superseded (or the source was switched off / logged out meanwhile): the
    // caller has already dropped this request, so hand back a ticket that was
    // never stored; polling it just reports "expired".
    if (this.loginGeneration.get(id) !== generation) return { ticket, method: started.method, expiresAt };
    this.cancelProviderLogins(id);
    this.qrSessions.set(ticket, { ticket, provider: id, key: started.key, expiresAt });
    return { ticket, method: started.method, qrImage: started.qrImage, qrUrl: started.qrUrl, expiresAt };
  }

  async pollLogin(ticket: string): Promise<QrLoginPoll & { provider?: OnlineProviderId }> {
    const session = this.qrSessions.get(ticket);
    if (!session) return { state: "expired" };
    if (session.expiresAt <= this.now()) { this.qrSessions.delete(ticket); return { state: "expired", provider: session.provider }; }
    const provider = this.capability(session.provider, "pollQrLogin");
    const poll = await this.timed(provider.pollQrLogin!(session.key), this.loginTimeoutMs);
    // A finished login (either way) cannot be polled again.
    if (poll.state === "confirmed" || poll.state === "expired" || poll.state === "failed") this.qrSessions.delete(ticket);
    return { ...poll, provider: session.provider };
  }

  cancelLogin(ticket: string) { this.qrSessions.delete(ticket); }

  private cancelProviderLogins(id: OnlineProviderId) {
    for (const [ticket, session] of this.qrSessions) if (session.provider === id) this.qrSessions.delete(ticket);
  }

  /** Ends stored logins and any startLogin still waiting on upstream. */
  private endProviderLogins(id: OnlineProviderId) {
    this.loginGeneration.set(id, (this.loginGeneration.get(id) ?? 0) + 1);
    this.cancelProviderLogins(id);
  }

  async logout(id: OnlineProviderId): Promise<void> {
    const provider = this.capability(id, "logout");
    this.endProviderLogins(id);
    await this.timed(provider.logout!(), this.loginTimeoutMs);
  }

  async search(id: OnlineProviderId, query: string, page: { limit: number; offset: number }): Promise<OnlinePage<OnlineSong>> {
    const provider = this.capability(id, "search");
    return this.timed(provider.search!(query, page), this.requestTimeoutMs);
  }

  async playlists(id: OnlineProviderId): Promise<OnlinePlaylist[]> {
    const provider = this.capability(id, "playlists");
    return this.timed(provider.playlists!(), this.requestTimeoutMs);
  }

  async playlistTracks(id: OnlineProviderId, playlistId: string, page: { limit: number; offset: number }): Promise<OnlinePage<OnlineSong>> {
    const provider = this.capability(id, "playlistTracks");
    return this.timed(provider.playlistTracks!(playlistId, page), this.requestTimeoutMs);
  }

  async resolveStream(id: string, mediaId: string): Promise<ResolvedStream> {
    if (!this.has(id)) throw new OnlineError("INVALID_INPUT", `unknown provider ${id}`);
    const provider = this.capability(id, "resolveStream");
    if (!provider.isValidMediaId(mediaId)) throw new OnlineError("INVALID_INPUT", "invalid media id");
    return this.timed(provider.resolveStream!(mediaId), this.requestTimeoutMs);
  }

  async lyrics(id: OnlineProviderId, mediaId: string): Promise<OnlineLyrics | null> {
    const provider = this.capability(id, "lyrics");
    return this.timed(provider.lyrics!(mediaId), this.requestTimeoutMs);
  }

  /** Created instances only, so nothing is loaded just to be disposed. */
  async dispose() {
    this.qrSessions.clear();
    await Promise.all([...this.instances.values()].map(instance => instance.dispose?.().catch(() => undefined)));
    this.instances.clear();
  }
}

export interface DefaultOnlineRegistryOptions {
  settingsFile: string;
  youtube: YouTubeProviderDeps;
  /**
   * Builds the stream source's Electron pieces (network session, sandbox
   * window) on its first use; until then nothing of it exists.
   */
  youtubeStream?: () => YouTubeStreamProviderDeps;
  /** QQ Music's package loader and encrypted session file, built on its first use. */
  qq?: () => QqProviderDeps;
  /** Kugou's package loader and encrypted session file, built on its first use. */
  kugou?: () => KugouProviderDeps;
}

/**
 * NetEase, YouTube Music (the embedded page), YouTube Music played as a
 * stream, QQ Music, then Kugou. The last three are unofficial clients: off
 * until the user accepts the risk.
 */
export function createDefaultOnlineRegistry({ settingsFile, youtube, youtubeStream, qq, kugou }: DefaultOnlineRegistryOptions) {
  return new OnlineRegistry({
    settingsFile,
    descriptors: [
      { id: "netease", capabilities: NETEASE_CAPABILITIES, enabledByDefault: true, create: () => createNeteaseProvider() },
      { id: "youtube", capabilities: YOUTUBE_CAPABILITIES, enabledByDefault: true, create: () => createYouTubeProvider(youtube) },
      {
        id: "youtube-stream", capabilities: YOUTUBE_STREAM_CAPABILITIES, enabledByDefault: false,
        create: () => {
          if (!youtubeStream) throw new OnlineError("UNSUPPORTED", "the YouTube stream source is not wired in this process");
          return createYouTubeStreamProvider(youtubeStream());
        }
      },
      {
        id: "qq", capabilities: QQ_CAPABILITIES, enabledByDefault: false,
        create: () => {
          if (!qq) throw new OnlineError("UNSUPPORTED", "the QQ Music source is not wired in this process");
          return createQqProvider(qq());
        }
      },
      {
        id: "kugou", capabilities: KUGOU_CAPABILITIES, enabledByDefault: false,
        create: () => {
          if (!kugou) throw new OnlineError("UNSUPPORTED", "the Kugou source is not wired in this process");
          return createKugouProvider(kugou());
        }
      }
    ]
  });
}
