/**
 * The contract every online music source implements. The renderer only ever
 * sees objects built from these types: upstream bodies, cookies and signed
 * CDN URLs stay in the main process.
 *
 * This file has no runtime dependencies so the renderer can import its types.
 */

export type OnlineProviderId = "netease" | "youtube" | "qq" | "kugou";
/** Every id the type allows. Only the ones the registry registers are offered or accepted. */
export const ONLINE_PROVIDER_IDS: readonly OnlineProviderId[] = ["netease", "youtube", "qq", "kugou"];
export const isOnlineProviderId = (value: unknown): value is OnlineProviderId =>
  typeof value === "string" && (ONLINE_PROVIDER_IDS as readonly string[]).includes(value);

/**
 * stream: the main process resolves the audio and serves it through
 * auralis-online:// into the app's own Web Audio pipeline.
 * embedded: an embedded web page plays the audio itself (YouTube Music).
 */
export type OnlinePlaybackMode = "stream" | "embedded";
export type OnlineLoginMethod = "qr" | "qr-wechat" | "qr-qq" | "embedded-web";
export const ONLINE_LOGIN_METHODS: readonly OnlineLoginMethod[] = ["qr", "qr-wechat", "qr-qq", "embedded-web"];

export interface OnlineProviderCapabilities {
  playback: OnlinePlaybackMode;
  /** Empty: no login needed. */
  login: readonly OnlineLoginMethod[];
  search: boolean;
  searchPaging: boolean;
  searchRequiresLogin: boolean;
  /** The signed-in user's own playlists. */
  library: boolean;
  playlistTracks: boolean;
  lyrics: boolean;
}

export interface OnlineAccount {
  loggedIn: boolean;
  userId: string;
  nickname: string;
  avatarUrl: string;
  vip?: boolean | null;
}

export type QrLoginState = "waiting" | "scanned" | "confirmed" | "expired" | "failed";
/** `ticket` is a random opaque id from the registry; the platform's own QR key never leaves main. */
export interface QrLoginTicket {
  ticket: string;
  method: OnlineLoginMethod;
  /** data: URL */
  qrImage?: string;
  qrUrl?: string;
  expiresAt?: number;
}
export interface QrLoginPoll {
  state: QrLoginState;
  message?: OnlineErrorCode;
  account?: OnlineAccount;
}

export type OnlinePlayability = "full" | "preview" | "unavailable" | "unknown";
export interface OnlineSong {
  provider: OnlineProviderId;
  /** Always a string, NetEase's numeric ids included. */
  id: string;
  name: string;
  artist: string;
  album: string;
  coverUrl: string;
  /** Seconds. */
  duration: number;
  playability?: OnlinePlayability;
}
export interface OnlinePlaylist {
  provider: OnlineProviderId;
  id: string;
  name: string;
  coverUrl: string;
  trackCount: number;
  liked: boolean;
}
export interface OnlinePage<T> {
  items: T[];
  offset: number;
  hasMore: boolean;
  /** An embedded provider showed the result in its own page instead of returning items. */
  embedded?: boolean;
}

export interface ResolvedStream {
  /** Used only inside the main process; never handed to the renderer. */
  url: string;
  /** Referer / User-Agent the CDN expects. */
  headers?: Record<string, string>;
  /** Without it the stream cache uses its default lifetime. */
  expiresAt?: number;
  /** A trial clip rather than the full song. */
  preview: boolean;
  quality?: string;
  mime?: string;
}

export interface OnlineLyrics {
  lrc: string;
  translated?: string;
}

export const ONLINE_ERROR_CODES = [
  "UNTRUSTED_SENDER", "DISABLED", "UNSUPPORTED", "INVALID_INPUT",
  "LOGIN_REQUIRED", "VIP_REQUIRED", "PREVIEW_ONLY", "ENCRYPTED_FORMAT", "REGION_BLOCKED",
  "RATE_LIMITED", "DEVICE_VERIFY", "NETWORK", "UPSTREAM"
] as const;
export type OnlineErrorCode = typeof ONLINE_ERROR_CODES[number];
export const isOnlineErrorCode = (value: unknown): value is OnlineErrorCode =>
  typeof value === "string" && (ONLINE_ERROR_CODES as readonly string[]).includes(value);

/** A failure with a stable code for the renderer; `message` is detail for the (redacted) log only. */
export class OnlineError extends Error {
  readonly code: OnlineErrorCode;
  constructor(code: OnlineErrorCode, detail?: string) {
    super(detail || code);
    this.name = "OnlineError";
    this.code = code;
  }
}

/** The code the renderer may see for any thrown value; anything unexpected is UPSTREAM. */
export const onlineErrorCode = (error: unknown): OnlineErrorCode =>
  error instanceof OnlineError ? error.code
    : isOnlineErrorCode((error as { code?: unknown } | null)?.code) ? (error as { code: OnlineErrorCode }).code
      : "UPSTREAM";

/**
 * Whether the CDN host of a stream is accepted. "enforce" refuses other hosts;
 * "log" only records them, for a provider whose CDN list is not yet known well
 * enough to block on.
 */
export type StreamHostPolicy = "enforce" | "log";

export interface OnlineProvider {
  readonly id: OnlineProviderId;
  readonly capabilities: OnlineProviderCapabilities;
  /** Shared by the IPC validators and the stream protocol. */
  isValidMediaId(id: string): boolean;
  /** CDN allow-list, checked on the first request and on every redirect. */
  allowStreamHost?(host: string): boolean;
  readonly streamHostPolicy?: StreamHostPolicy;
  account(): Promise<OnlineAccount>;
  startQrLogin?(method: OnlineLoginMethod): Promise<Omit<QrLoginTicket, "ticket"> & { key: string }>;
  pollQrLogin?(key: string): Promise<QrLoginPoll>;
  logout?(): Promise<void>;
  search?(query: string, page: { limit: number; offset: number }): Promise<OnlinePage<OnlineSong>>;
  playlists?(): Promise<OnlinePlaylist[]>;
  playlistTracks?(id: string, page: { limit: number; offset: number }): Promise<OnlinePage<OnlineSong>>;
  resolveStream?(id: string): Promise<ResolvedStream>;
  lyrics?(id: string): Promise<OnlineLyrics | null>;
  dispose?(): Promise<void>;
}

/** What `source:list` reports per provider. */
export interface OnlineProviderInfo {
  id: OnlineProviderId;
  capabilities: OnlineProviderCapabilities;
  enabled: boolean;
}
