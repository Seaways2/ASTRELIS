/**
 * QQ Music through @yakult-green-tea/qq-music-api 3.3.9 (MIT; unofficial: off
 * until the user accepts the risk). Only the package's serverless entry runs,
 * in this process: each call is one in-process `handleRequest`, no port. Its
 * route names, the sealed-session rules (x-qq-session header, POST
 * /login/refresh inside the last six hours, 30 days at most from the scan),
 * the QR states 801/802/803/800 and the play-URL entry form are the package's.
 *
 * The package derives one Android device identity from QQ_SESSION_SECRET
 * (serverless/derivedDevice.js). A new secret is a new device, and QQ limits
 * how many devices an account may sign in from (error 20279), so the secret is
 * made once, kept with the sealed token in userData/online-sessions/qq.bin
 * (safeStorage) and reused for good; a sign-out drops only the token. Secret
 * and token stay in this process; the renderer only gets the objects built in
 * ../qq/normalize.ts.
 */
import crypto from "node:crypto";
import {
  OnlineError,
  onlineErrorCode,
  type OnlineAccount,
  type OnlineErrorCode,
  type OnlinePage,
  type OnlinePlaylist,
  type OnlineProvider,
  type OnlineProviderCapabilities,
  type OnlineSong,
  type ResolvedStream
} from "../OnlineProvider";
import { callQq, qqFailure, type QqHandleRequest } from "../qq/loader";
import {
  QQ_LIKED_PLAYLIST_ID,
  isQqPlaylistId,
  isQqSongId,
  parseQqSongId,
  qqLyrics,
  qqPlayEntry,
  qqPlaylists,
  qqProfile,
  qqSongListRows,
  qqSongs,
  qqVip,
  type QqPlayEntry
} from "../qq/normalize";
import { redactOnlineCredentials } from "../redact";

export const QQ_CAPABILITIES: OnlineProviderCapabilities = Object.freeze({
  playback: "stream",
  // WeChat and mobile QQ (ptlogin over plain HTTP). The QQ Music app's own
  // channel needs an MQTT relay this runtime does not have.
  login: Object.freeze(["qr-wechat", "qr-qq"] as const),
  search: true,
  searchPaging: true,
  // Checked on 2026-12-04: /search answers without a session (the package
  // uses QQ Music Lite's anonymous identity then).
  searchRequiresLogin: false,
  library: true,
  playlistTracks: true,
  lyrics: true
});

/** What qq.bin holds. */
export interface QqSession {
  /** QQ_SESSION_SECRET: the device identity and the key the token is sealed with. */
  secret: string;
  /** The sealed session token ("qq1.a.…"). */
  token?: string;
  /** When the token stops opening (ms), as /login/refresh reports it. */
  expiresAt?: number;
  /** When the QR scan happened; renewal ends 30 days later. */
  signedInAt?: number;
}

const SECRET = /^[A-Za-z0-9_-]{43,128}$/;
// sealToken's form: prefix, purpose tag, key id, IV, ciphertext (base64url).
const AUTH_TOKEN = /^qq1\.a\.[A-Za-z0-9_-]{4,32}\.[A-Za-z0-9_-]{12,32}\.[A-Za-z0-9_-]{16,16384}$/;
const QR_KEY = /^qq1\.q\.[A-Za-z0-9_-]{4,32}\.[A-Za-z0-9_-]{12,32}\.[A-Za-z0-9_-]{16,24000}$/;
const QR_IMAGE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const timeOf = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** For EncryptedSessionFile: a session with a usable secret, its other fields only when well-formed. */
export const validateQqSession = (raw: unknown): QqSession | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.secret !== "string" || !SECRET.test(value.secret)) return null;
  const session: QqSession = { secret: value.secret };
  if (typeof value.token === "string" && AUTH_TOKEN.test(value.token)) {
    session.token = value.token;
    const expiresAt = timeOf(value.expiresAt), signedInAt = timeOf(value.signedInAt);
    if (expiresAt) session.expiresAt = expiresAt;
    if (signedInAt) session.signedInAt = signedInAt;
  }
  return session;
};

/** 256 random bits, once per install. */
export const createQqSecret = () => crypto.randomBytes(32).toString("base64url");

export interface QqProviderDeps {
  loadApi(): QqHandleRequest;
  session: { load(): QqSession | null; save(value: QqSession): boolean; clear(): void };
  writeLog?(level: string, message: string): void;
  now?: () => number;
  /** For tests; the default is an unref'd setTimeout. */
  schedule?(run: () => void, delayMs: number): { cancel(): void };
}

/** The package's routes this provider calls; anything else is refused. */
const ROUTES = new Set([
  "/login/qr/key", "/login/qr/create", "/login/qr/check", "/login/refresh", "/user/detail", "/user/vip",
  "/user/playlist", "/user/playlist-detail", "/search", "/getLyric", "/getMusicPlay/:songmid", "/getSongListDetail/:disstid"
]);

// The package renews a sealed token only in its last six hours
// (sessionState.js AUTH_REFRESH_EARLY_MS); asking a little later than that
// keeps both clocks agreeing that the window is open.
export const QQ_REFRESH_LEAD_MS = 6 * 60 * 60_000 - 10 * 60_000;
// After a failed renewal (the package waits 5 minutes itself), or an
// unchanged token inside the window (the 30-day cap): ask again later.
const REFRESH_FAILED_RETRY_MS = 5 * 60_000;
const REFRESH_UNCHANGED_RETRY_MS = 60 * 60_000;
const SCHEDULE_MIN_MS = 60_000;
const SCHEDULE_MAX_MS = 12 * 60 * 60_000;
// A WeChat QR check long-polls for up to 15 s (serverless/qrRuntime.js
// CHECK_BUDGET_MS), then may still exchange the credential. Cutting it short
// loses a confirmation (each check starts again from "waiting"), so it gets
// all of the registry's 20 s login budget but a margin: pollQrLogin does no
// network work after it.
const QR_CHECK_TIMEOUT_MS = 19_000;
// QR lifetimes: WeChat 3 minutes (qrService.js QR_TTL_MS), mobile QQ 120 s (ptlogin.js).
const QR_LIFETIME_MS = { wechat: 3 * 60_000, qq: 2 * 60_000 } as const;
// The package pages search by 1-based page numbers, at most 20 rows (search.js MAX_LIMIT).
const SEARCH_PAGE_MAX = 20;
const PLAYLIST_PAGE_MAX = 100;
const KEYWORD_MAX = 60;
const PUBLIC_LIST_CACHE_MS = 5 * 60_000;

const signedOut: OnlineAccount = { loggedIn: false, userId: "", nickname: "", avatarUrl: "" };
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/**
 * Rows the renderer counted (its offset) are mapped back to the upstream
 * position that comes next, since rows without a usable songmid are dropped.
 */
class PositionCursor {
  private readonly next = new Map<string, number>();
  position(scope: string, offset: number, fallback: number) {
    return offset === 0 ? fallback : this.next.get(`${scope}\u0000${offset}`) ?? fallback;
  }
  remember(scope: string, offsetAfter: number, position: number) {
    const key = `${scope}\u0000${offsetAfter}`;
    this.next.delete(key);
    this.next.set(key, position);
    while (this.next.size > 64) this.next.delete(this.next.keys().next().value as string);
  }
}

// Why /getMusicPlay gave no address. In 3.3.9 restriction.key is always
// "url_unavailable" (protocol/playbackRestriction.js has no rules yet); the
// reason it can name is restriction.hint.key (protocol/playbackHints.js),
// looked up only for signed-in M4A/128 requests, i.e. the best/m4a attempts.
// "preview-missing" / "preview-unavailable" say the song has no preview,
// which is not PREVIEW_ONLY, so they stay unmapped.
const HINT_CODES: Record<string, OnlineErrorCode> = {
  "playback.maybe-membership": "VIP_REQUIRED", "playback.maybe-music-pack": "VIP_REQUIRED",
  "playback.maybe-region-restricted": "REGION_BLOCKED"
};
// Kept for a later package version that fills its restriction rules.
const RESTRICTION_CODES: Record<string, OnlineErrorCode> = {
  membership_required: "VIP_REQUIRED", purchase_required: "VIP_REQUIRED", entitlement_required: "VIP_REQUIRED",
  preview_only: "PREVIEW_ONLY", region_restricted: "REGION_BLOCKED"
};
// The package hands out http play addresses (QQ's sip, or its defaults
// http://sjy6. / http://dl.stream.qqmusic.qq.com/ in services/auth/playback.js),
// and their query carries the signed-in uin and the file's vkey. These hosts
// also answer https with a valid *.stream.qqmusic.qq.com / *.tc.qq.com
// certificate (checked 2026-12-04), so the proxy gets the https address and
// keeps the http one only as the fallback it tries if https fails.
const HTTPS_STREAM_HOST = /\.(stream\.qqmusic\.qq\.com|tc\.qq\.com)$/i;
export const qqStreamAddress = (url: string): { url: string; fallbackUrl?: string } => {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { url }; }
  if (parsed.protocol !== "http:" || parsed.port || !HTTPS_STREAM_HOST.test(parsed.hostname)) return { url };
  parsed.protocol = "https:";
  return { url: parsed.toString(), fallbackUrl: url };
};

// Failures every other quality would meet the same way.
const STOP_CODES = new Set<OnlineErrorCode>(["LOGIN_REQUIRED", "DEVICE_VERIFY", "RATE_LIMITED", "NETWORK", "DISABLED"]);

const defaultSchedule = (run: () => void, delayMs: number) => {
  const timer = setTimeout(run, delayMs);
  timer.unref?.();
  return { cancel: () => clearTimeout(timer) };
};

export function createQqProvider(deps: QqProviderDeps): OnlineProvider {
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? defaultSchedule;
  const log = (level: string, message: string) => deps.writeLog?.(level, redactOnlineCredentials(message));
  const cursor = new PositionCursor();
  const publicLists = new Map<string, { rows: unknown[]; until: number }>();
  let state: QqSession | undefined;
  // Bumped by every sign-in and sign-out: an answer to a request of an older
  // session is not written into the new one.
  let generation = 0;
  let disposed = false;
  let refreshing: { generation: number; done: Promise<void> } | null = null;
  let refreshRetryAt = 0;
  let timer: { cancel(): void } | undefined;

  const persist = () => { if (state && !disposed) deps.session.save(state); };
  const session = (): QqSession => {
    if (state) return state;
    const stored = deps.session.load();
    // The one place a secret is made: only when no stored one exists.
    state = stored ?? { secret: createQqSecret() };
    if (!stored) persist();
    else scheduleRefresh();
    return state;
  };
  const signedIn = () => {
    const current = session();
    return Boolean(current.token) && (current.expiresAt === undefined || current.expiresAt > now());
  };
  const dropAccount = () => {
    generation++;
    const current = session();
    delete current.token;
    delete current.expiresAt;
    delete current.signedInAt;
    refreshRetryAt = 0;
    timer?.cancel();
    timer = undefined;
    persist();
  };

  /** One allow-listed route with the secret (always) and the token (when asked for). */
  const call = async (route: string, options: { param?: string; query?: Record<string, string | number | undefined>; method?: "GET" | "POST"; token?: string; timeoutMs?: number } = {}) => {
    if (disposed) throw new OnlineError("DISABLED");
    if (!ROUTES.has(route)) throw new OnlineError("UNSUPPORTED", `QQ route ${route} is not allowed`);
    let handle: QqHandleRequest;
    try { handle = deps.loadApi(); }
    catch (error) { throw new OnlineError("UNSUPPORTED", `the QQ Music library did not load: ${error instanceof Error ? error.message : String(error)}`); }
    const path = options.param !== undefined ? route.replace(/\/:[a-z]+$/, `/${options.param}`) : route;
    return callQq(handle, { path, query: options.query, method: options.method, token: options.token, secret: session().secret, timeoutMs: options.timeoutMs });
  };

  // ---- Session renewal --------------------------------------------------------

  function scheduleRefresh() {
    timer?.cancel();
    timer = undefined;
    const current = state;
    if (disposed || !current?.token) return;
    // An unknown expiry is learnt at once, but a failed attempt still waits its retry time.
    const due = Math.max(current.expiresAt === undefined ? now() : current.expiresAt - QQ_REFRESH_LEAD_MS, refreshRetryAt);
    const delay = Math.min(Math.max(due - now(), SCHEDULE_MIN_MS), SCHEDULE_MAX_MS);
    timer = schedule(() => { timer = undefined; void ensureFresh().catch(() => undefined).finally(() => { if (!timer) scheduleRefresh(); }); }, delay);
  }

  /**
   * POST /login/refresh: outside the window it answers the same token and its
   * expiry without asking QQ; inside it the package renews the credential and
   * seals a new token, which replaces the stored one. The old token keeps
   * working until it expires, so a failed renewal only waits and retries.
   */
  const refresh = async () => {
    const current = session();
    const token = current.token;
    if (!token) return;
    const startedIn = generation;
    let body: Record<string, unknown>;
    try { body = await call("/login/refresh", { method: "POST", token }); }
    catch (error) {
      if (startedIn !== generation || session().token !== token) return;
      if (onlineErrorCode(error) === "LOGIN_REQUIRED") { log("INFO", "QQ Music: the sign-in has ended (refresh refused)"); dropAccount(); return; }
      refreshRetryAt = now() + REFRESH_FAILED_RETRY_MS;
      log("INFO", `QQ Music session renewal failed: ${onlineErrorCode(error)} ${error instanceof Error ? error.message : ""}`);
      return;
    }
    if (startedIn !== generation || session().token !== token || disposed) return;
    const data = record(body.data);
    const renewed = typeof data.token === "string" && AUTH_TOKEN.test(data.token) ? data.token : undefined;
    const expiresAt = timeOf(data.expiresAt);
    if (!expiresAt) { refreshRetryAt = now() + REFRESH_FAILED_RETRY_MS; return; }
    if (data.rotated === true && renewed) current.token = renewed;
    const previous = current.expiresAt;
    current.expiresAt = expiresAt;
    // Inside the window and not renewed (the 30-day cap, or QQ said no): do not ask every minute.
    refreshRetryAt = data.rotated !== true && now() >= expiresAt - QQ_REFRESH_LEAD_MS ? now() + REFRESH_UNCHANGED_RETRY_MS : 0;
    if (data.rotated === true || previous !== expiresAt) persist();
    if (data.rotated === true) log("INFO", "QQ Music: the session was renewed");
  };

  /** Before a signed-in call: learn the expiry once, renew inside the window, end a dead session. */
  const ensureFresh = async () => {
    const current = session();
    if (!current.token) return;
    if (current.expiresAt !== undefined && current.expiresAt <= now()) { log("INFO", "QQ Music: the sign-in has expired"); dropAccount(); return; }
    // refreshRetryAt holds for an unknown expiry too: a failing /login/refresh
    // must not run (up to 15 s) before every signed-in call.
    const due = now() >= refreshRetryAt && (current.expiresAt === undefined || now() >= current.expiresAt - QQ_REFRESH_LEAD_MS);
    if (!due) return;
    if (!refreshing || refreshing.generation !== generation) {
      const entry = { generation, done: refresh().catch(() => undefined) };
      refreshing = entry;
      void entry.done.then(() => { if (refreshing === entry) refreshing = null; scheduleRefresh(); });
    }
    await refreshing.done;
  };

  /**
   * A call with the session: renewed first if due; QQ refusing the credential
   * (401) signs out here too, so the page asks for a new QR login.
   */
  const authed = async (route: string, options: Parameters<typeof call>[1] = {}) => {
    await ensureFresh();
    const token = session().token;
    if (!token) throw new OnlineError("LOGIN_REQUIRED");
    const startedIn = generation;
    try { return await call(route, { ...options, token }); }
    catch (error) {
      if (onlineErrorCode(error) === "LOGIN_REQUIRED" && startedIn === generation && session().token === token) {
        log("INFO", `QQ Music ${route}: the sign-in has ended`);
        dropAccount();
      }
      throw error;
    }
  };
  /** Signed in: with the session; otherwise anonymous (search). */
  const optionalAuthed = async (route: string, options: Parameters<typeof call>[1] = {}) => {
    await ensureFresh();
    return signedIn() ? authed(route, options) : call(route, options);
  };
  const requireSignedIn = () => { if (!signedIn()) throw new OnlineError("LOGIN_REQUIRED"); };
  const requireSong = (id: string) => {
    const ref = parseQqSongId(id);
    if (!ref) throw new OnlineError("INVALID_INPUT", "invalid QQ song id");
    return ref;
  };

  const account = async (): Promise<OnlineAccount> => {
    if (!signedIn()) return signedOut;
    await ensureFresh();
    if (!signedIn()) return signedOut;
    const [detail, vip] = await Promise.allSettled([authed("/user/detail"), authed("/user/vip")]);
    if (!signedIn()) return signedOut;
    if (detail.status === "rejected") {
      // Signed in as far as this session knows; the profile could not be read now.
      log("INFO", `QQ Music account: ${onlineErrorCode(detail.reason)}`);
      return { loggedIn: true, userId: "", nickname: "", avatarUrl: "" };
    }
    const profile = qqProfile(detail.value);
    const isVip = vip.status === "fulfilled" ? qqVip(vip.value) : null;
    return { loggedIn: true, ...profile, ...(isVip === null ? {} : { vip: isVip }) };
  };

  /** One /getMusicPlay; a failure every other attempt would meet the same way is thrown. */
  const playEntry = async (mid: string, mediaMid: string, query: { quality?: string; preview?: string }): Promise<QqPlayEntry | null> => {
    try {
      return qqPlayEntry(await authed("/getMusicPlay/:songmid", { param: mid, query: { ...query, mediaId: mediaMid || undefined } }), mid);
    } catch (error) {
      const code = onlineErrorCode(error);
      log("INFO", `QQ Music ${mid}: ${JSON.stringify(query)} failed: ${code}`);
      if (STOP_CODES.has(code)) throw error;
      return null;
    }
  };

  /** A playlist the account can read by tid, or the public CGI for one it cannot (algorithmic lists). */
  const publicListRows = async (id: string) => {
    const cached = publicLists.get(id);
    if (cached && cached.until > now()) return cached.rows;
    const rows = qqSongListRows(await optionalAuthed("/getSongListDetail/:disstid", { param: id }));
    publicLists.set(id, { rows, until: now() + PUBLIC_LIST_CACHE_MS });
    while (publicLists.size > 8) publicLists.delete(publicLists.keys().next().value as string);
    return rows;
  };

  return {
    id: "qq",
    capabilities: QQ_CAPABILITIES,
    isValidMediaId: isQqSongId,
    isValidPlaylistId: isQqPlaylistId,
    // QQ's stream CDN (dl / sjy6 / ws / isure .stream.qqmusic.qq.com, *.tc.qq.com),
    // listed over https (see qqStreamAddress). Log-only, like Kugou: the http
    // fallback, and hosts QQ's sip may name that are not listed yet, still play.
    allowStreamHost: host => /\.(qqmusic\.qq\.com|tc\.qq\.com)$/i.test(host),
    streamHostPolicy: "log",
    account,
    async startQrLogin(method) {
      const channel = method === "qr-wechat" ? "wechat" : method === "qr-qq" ? "qq" : undefined;
      if (!channel) throw new OnlineError("UNSUPPORTED", `QQ Music has no ${method} login`);
      // The package creates the code with /login/qr/key and seals its state into the key.
      const key = record((await call("/login/qr/key", { query: { channel } })).data).unikey;
      if (typeof key !== "string" || !QR_KEY.test(key)) throw new OnlineError("UPSTREAM", "QQ /login/qr/key: no key");
      const image = record((await call("/login/qr/create", { query: { key } })).data).qrimg;
      if (typeof image !== "string" || image.length > 400_000 || !QR_IMAGE.test(image)) throw new OnlineError("UPSTREAM", "QQ /login/qr/create: no image");
      return { key, method, qrImage: image, expiresAt: now() + QR_LIFETIME_MS[channel] };
    },
    async pollQrLogin(key) {
      if (!QR_KEY.test(key)) return { state: "expired" };
      // A sign-out (or another login) while QQ was answering ends this one.
      const startedIn = generation;
      const body = await call("/login/qr/check", { query: { key }, timeoutMs: QR_CHECK_TIMEOUT_MS });
      if (startedIn !== generation || disposed) return { state: "expired" };
      const code = Number(body.code);
      if (code === 801) return { state: "waiting" };
      if (code === 802) return { state: "scanned" };
      if (code === 800) {
        if (body.message === "QR code expired") return { state: "expired" };
        // A device limit (20279) or a rate refusal says so; the rest is a plain failure.
        const failure = qqFailure("/login/qr/check", 200, body).code;
        log("INFO", `QQ Music QR login failed: ${String(record(body.failureHint).key ?? body.failureReason ?? "unknown")}`);
        return failure === "DEVICE_VERIFY" || failure === "RATE_LIMITED" ? { state: "failed", message: failure } : { state: "failed" };
      }
      if (code !== 803) return { state: "failed", message: "UPSTREAM" };
      // Who is signed in changes only here, and only with a well-formed token.
      const token = typeof body.cookie === "string" ? /(?:^|;\s*)qqmusic_session=([^;\s]+)/.exec(body.cookie)?.[1] : undefined;
      if (!token || !AUTH_TOKEN.test(token)) return { state: "failed", message: "UPSTREAM" };
      dropAccount();
      Object.assign(session(), { token, signedInAt: now() });
      persist();
      // Answered at once: the check alone can use most of the registry's 20 s
      // login budget, and a timeout now would show a failure for a sign-in
      // that is already stored (and the sealed QR key cannot confirm again).
      // The page reads the profile itself right after (refreshAccount); the
      // token's expiry is learnt meanwhile (no request to QQ outside the
      // renewal window).
      void ensureFresh().catch(() => undefined);
      return { state: "confirmed", account: { loggedIn: true, userId: "", nickname: "", avatarUrl: "" } };
    },
    async logout() {
      // Sealed tokens are not revoked upstream: dropping it here is the sign-out.
      // The secret (the device QQ knows) stays, so the next sign-in is not a new device.
      dropAccount();
    },
    async search(query, { limit, offset }): Promise<OnlinePage<OnlineSong>> {
      // search.js refuses keyword.length > 60, i.e. UTF-16 units: an emoji
      // counts two. Cut by units without splitting a surrogate pair.
      let keyword = "";
      for (const char of query.trim()) {
        if (keyword.length + char.length > KEYWORD_MAX) break;
        keyword += char;
      }
      keyword = keyword.trim();
      const pageSize = Math.min(Math.max(1, limit), SEARCH_PAGE_MAX);
      const scope = `search:${keyword}`;
      const page = cursor.position(scope, offset, Math.floor(offset / pageSize) + 1);
      const body = await optionalAuthed("/search", { query: { keyword, type: "song", page, limit: pageSize } });
      const { songs, rawCount } = qqSongs(body.items);
      cursor.remember(scope, offset + songs.length, page + 1);
      return { items: songs, offset, hasMore: rawCount > 0 && body.more === true };
    },
    async playlists(): Promise<OnlinePlaylist[]> {
      requireSignedIn();
      return qqPlaylists((await authed("/user/playlist")).playlist);
    },
    async playlistTracks(id, { limit, offset }): Promise<OnlinePage<OnlineSong>> {
      if (!isQqPlaylistId(id)) throw new OnlineError("INVALID_INPUT", "invalid QQ playlist id");
      requireSignedIn();
      const pageSize = Math.min(Math.max(1, limit), PLAYLIST_PAGE_MAX);
      const scope = `playlist:${id}`;
      const start = cursor.position(scope, offset, offset);
      const query = id === QQ_LIKED_PLAYLIST_ID ? { dirid: 201, offset: start, limit: pageSize } : { tid: id, offset: start, limit: pageSize };
      let body: Record<string, unknown> | undefined;
      // A list that fell back to the public read on its first page stays there: the owned route
      // would answer its later pages empty too.
      const publicPaging = start > 0 && publicLists.has(id);
      if (!publicPaging) try { body = await authed("/user/playlist-detail", { query }); }
      catch (error) {
        if (id === QQ_LIKED_PLAYLIST_ID || STOP_CODES.has(onlineErrorCode(error))) throw error;
        log("INFO", `QQ Music playlist ${id}: owned read failed (${onlineErrorCode(error)}), trying the public one`);
      }
      // A collected official list (每日30首, 百万收藏) can come back empty here; the public CGI reads it whole.
      if (publicPaging || !body || (id !== QQ_LIKED_PLAYLIST_ID && start === 0 && !(Array.isArray(body.songs) && body.songs.length))) {
        const rows = await publicListRows(id);
        const slice = rows.slice(start, start + pageSize);
        const { songs } = qqSongs(slice);
        cursor.remember(scope, offset + songs.length, start + slice.length);
        return { items: songs, offset, hasMore: start + slice.length < rows.length };
      }
      const rows = Array.isArray(body.songs) ? body.songs : [];
      const { songs, rawCount } = qqSongs(rows);
      cursor.remember(scope, offset + songs.length, start + rawCount);
      return { items: songs, offset, hasMore: rawCount > 0 && body.more === true };
    },
    /**
     * The best plain file this account gets (the package's quality=best: FLAC,
     * then 320, then 128 kbps MP3, each only when the song has that file),
     * then the 96 kbps M4A, then the preview clip (preview: true, as Kugou
     * reports one). Encrypted containers are never asked for; an address of
     * one would not pass qqPlayEntry.
     */
    async resolveStream(id): Promise<ResolvedStream> {
      const { mid, mediaMid } = requireSong(id);
      requireSignedIn();
      let restriction: string | undefined;
      let hint: string | undefined;
      for (const query of [{ quality: "best" }, { quality: "m4a" }, { preview: "1" }] as { quality?: string; preview?: string }[]) {
        const entry = await playEntry(mid, mediaMid, query);
        if (entry?.url) {
          if (query.preview && !entry.preview) log("INFO", `QQ Music ${mid}: a preview request answered a full file`);
          return { ...qqStreamAddress(entry.url), preview: entry.preview || Boolean(query.preview), quality: entry.preview ? undefined : entry.quality ?? query.quality };
        }
        restriction ??= entry?.restriction;
        // The preview attempt only ever says it has no preview: not why the song is closed.
        if (!query.preview) hint ??= entry?.hint;
      }
      if (disposed) throw new OnlineError("DISABLED");
      const code = (hint ? HINT_CODES[hint] : undefined) ?? (restriction ? RESTRICTION_CODES[restriction] : undefined);
      const why = [restriction, hint].filter(Boolean).join(", ");
      throw new OnlineError(code ?? "UPSTREAM", `QQ Music ${mid}: no playable address${why ? ` (${why})` : ""}`);
    },
    async lyrics(id) {
      const { mid } = requireSong(id);
      return qqLyrics(await call("/getLyric", { query: { songmid: mid, trans: 1 } }));
    },
    async dispose() {
      disposed = true;
      timer?.cancel();
      timer = undefined;
    }
  };
}

