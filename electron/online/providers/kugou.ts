/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/kugou/main/kugouApiBridge.cjs (device cookies, the operation
 * allow-list, register_dev and the 20028 retry, the confirmed-sign-in rule,
 * the login_token VIP renewal and its retry times) and
 * sources/kugou/core/kugouProvider.ts (QR states, the order audio addresses
 * are asked in: /song/url/new, /song/url by quality, the legacy endpoint).
 *
 * Kugou Music through KuGouMusicApi (unofficial: off until the user accepts
 * the risk). The package's functions are called in this process; its HTTP
 * server is never started. Device ids, token, VIP token and dfid stay here,
 * encrypted on disk (userData/online-sessions/kugou.bin); the renderer only
 * gets the objects built in ../kugou/normalize.ts.
 */
import crypto from "node:crypto";
import {
  OnlineError,
  onlineErrorCode,
  type OnlineAccount,
  type OnlinePage,
  type OnlinePlaylist,
  type OnlineProvider,
  type OnlineProviderCapabilities,
  type OnlineSong,
  type QrLoginPoll,
  type ResolvedStream
} from "../OnlineProvider";
import type { KugouApi } from "../kugou/loader";
import {
  actualQuality,
  audioUrlOf,
  dataOf,
  isEncryptedAudio,
  isKugouPlaylistId,
  isKugouSongId,
  isPrivilegedFullTrack,
  isPurchasePreview,
  kugouPlaylists,
  kugouProfile,
  kugouSongs,
  legacyPlayInfoUrl,
  listOf,
  parseKugouSongId,
  totalOf,
  valueOf
} from "../kugou/normalize";
import { redactOnlineCredentials } from "../redact";

export const KUGOU_CAPABILITIES: OnlineProviderCapabilities = Object.freeze({
  playback: "stream",
  login: Object.freeze(["qr"] as const),
  search: true,
  searchPaging: true,
  // KuGou answers a search without a signed-in token with error_code 152.
  searchRequiresLogin: true,
  library: true,
  playlistTracks: true,
  lyrics: true
});

/** What the session file holds: KuGouMusicApi's cookie object, these keys only. */
export type KugouSession = Record<string, string>;
const DEVICE_KEYS = ["KUGOU_API_PLATFORM", "KUGOU_API_GUID", "KUGOU_API_MID", "KUGOU_API_DEV", "KUGOU_API_MAC", "KUGOU_API_WEBGL"] as const;
const ACCOUNT_KEYS = ["token", "userid", "vip_token", "vip_type", "t1"] as const;
const SESSION_KEYS = new Set<string>([...DEVICE_KEYS, "dfid", ...ACCOUNT_KEYS]);

/** For EncryptedSessionFile: an object of the known keys with string values, else nothing. */
export const validateKugouSession = (raw: unknown): KugouSession | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const session: KugouSession = {};
  for (const [key, value] of Object.entries(raw)) {
    if (SESSION_KEYS.has(key) && typeof value === "string" && value.length <= 4096) session[key] = value;
  }
  return DEVICE_KEYS.every(key => session[key]) ? session : null;
};

export interface KugouProviderDeps {
  loadApi(): KugouApi;
  session: { load(): KugouSession | null; save(value: KugouSession): boolean; clear(): void };
  /** GET of KuGou's legacy play-info endpoint: https, no redirects, JSON body. */
  fetchJson?(url: string): Promise<unknown>;
  writeLog?(level: string, message: string): void;
  now?: () => number;
}

/** The KuGouMusicApi functions this provider calls; anything else is refused. */
const OPERATIONS = new Set([
  "register_dev", "login_qr_key", "login_qr_create", "login_qr_check", "login_token", "user_detail",
  "user_playlist", "playlist_track_all", "search", "song_url", "song_url_new", "search_lyric", "lyric"
]);

// login_token is asked once per run, then every 6 hours (sooner after a refusal or no answer).
const VIP_RENEW_MS = 6 * 60 * 60_000;
const VIP_REFUSED_RETRY_MS = 10 * 60_000;
const VIP_UNANSWERED_RETRY_MS = 60_000;
const VIP_TIMEOUT_MS = 8_000;
const REGISTER_RETRY_MS = 10 * 60_000;
// The loader gives each HTTP request a 10 s timeout; a module may send more
// than one, so a whole call gets a little more before it counts as no answer.
const CALL_TIMEOUT_MS = 15_000;

// KuGou's error codes (KuGouMusicApi docs/ERRORCODES.md): signed-in state gone,
// risk control asking for verification, too many logins from this network.
const EXPIRED_CODES = new Set([20017, 20018]);
const LOGIN_CODES = new Set([152, 20017, 20018]);
const VERIFY_CODES = new Set([20028, 34139]);
const RATE_CODES = new Set([20014, 30706]);

const QR_STATES: Record<number, QrLoginPoll["state"]> = { 0: "expired", 1: "waiting", 2: "scanned", 3: "scanned", 4: "confirmed" };

// The quality names /song/url takes, best first; FLAC is decoded by Chromium.
const QUALITIES = ["flac", "320", "128"] as const;
// /song/url/new answers one address per asked quality, in this order: 128, 320, flac, high, …
const PRIVILEGED_FLAC_INDEX = 2;

const signedOut: OnlineAccount = { loggedIn: false, userId: "", nickname: "", avatarUrl: "" };
const randomUpperHex = (bytes: number) => crypto.randomBytes(bytes).toString("hex").toUpperCase();
const md5 = (text: string) => crypto.createHash("md5").update(text).digest("hex");
const present = (value: unknown) => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return text && !["undefined", "null"].includes(text) ? text : "";
};

const DEV_ALPHABET = "1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/**
 * A new device of KuGou's concept (lite) client, in exactly the form
 * KuGouMusicApi's server gives one (server.js: md5 of a random GUID,
 * calculateMid of that, a 10-character DEV, Android's 02:00:00:00:00:00 MAC,
 * a random 64-bit WebGL hash). Checked on 2026-12-03: register_dev gives such
 * a device a dfid, while one with an upper-case GUID and a random MAC (as
 * folia-major makes them) got an empty answer.
 */
export function createKugouDevice(): KugouSession {
  const guid = md5(crypto.randomUUID());
  const dev = Array.from(crypto.randomBytes(10), byte => DEV_ALPHABET[byte % DEV_ALPHABET.length]).join("");
  return {
    KUGOU_API_PLATFORM: "lite",
    KUGOU_API_GUID: guid,
    KUGOU_API_MID: BigInt(`0x${md5(guid)}`).toString(10),
    KUGOU_API_DEV: dev,
    KUGOU_API_MAC: "02:00:00:00:00:00",
    KUGOU_API_WEBGL: BigInt(`0x${randomUpperHex(8)}`).toString(10)
  };
}

/** KuGouMusicApi resolves `{ status, body, cookie }`; its QR image helper resolves `{ code, body }`. */
const bodyOf = (answer: unknown): unknown => (answer && typeof answer === "object" && "body" in answer) ? (answer as { body: unknown }).body : answer;

/** A failure as the renderer may see it, plus KuGou's own code for this file's decisions. */
interface KugouFailure { error: OnlineError; upstreamCode?: number }

/**
 * KuGouMusicApi rejects with its whole answer object (cookies included), or
 * `{ status: 502, body: { status: 0, msg: <Error> } }` when the request itself
 * failed. Only the operation, status and error code go into the message.
 */
export function kugouFailure(operation: string, failure: unknown): KugouFailure {
  if (failure instanceof OnlineError) return { error: failure };
  if (failure instanceof Error) return { error: new OnlineError("UPSTREAM", `KuGou ${operation}: ${failure.message}`) };
  const answer = failure && typeof failure === "object" ? failure as { status?: unknown; body?: unknown } : {};
  const body = answer.body && typeof answer.body === "object" ? answer.body as Record<string, unknown> : {};
  if (body.msg instanceof Error) {
    const cause = body.msg as Error & { code?: unknown };
    return { error: new OnlineError("NETWORK", `KuGou ${operation}: ${typeof cause.code === "string" ? cause.code : cause.name}`) };
  }
  const rawCode = body.error_code ?? body.errcode ?? valueOf(body.data, "error_code", "errcode");
  const code = Number(rawCode);
  const upstreamCode = Number.isFinite(code) && code !== 0 ? code : undefined;
  const detail = `KuGou ${operation}: status=${String(answer.status ?? "?")}${upstreamCode ? ` error_code=${upstreamCode}` : ""}`;
  const kind = upstreamCode === undefined ? "UPSTREAM"
    : LOGIN_CODES.has(upstreamCode) ? "LOGIN_REQUIRED"
      : VERIFY_CODES.has(upstreamCode) ? "DEVICE_VERIFY"
        : RATE_CODES.has(upstreamCode) ? "RATE_LIMITED" : "UPSTREAM";
  return { error: new OnlineError(kind, detail), upstreamCode };
}

/**
 * KuGou pages by page number, the renderer by item offset; rows without a
 * usable hash are dropped, so an offset is mapped back to the page that comes
 * next rather than computed from it.
 */
class PageCursor {
  private readonly next = new Map<string, number>();
  page(scope: string, offset: number, limit: number) {
    if (offset === 0) return 1;
    return this.next.get(`${scope}\u0000${offset}`) ?? Math.floor(offset / limit) + 1;
  }
  remember(scope: string, offsetAfter: number, page: number) {
    const key = `${scope}\u0000${offsetAfter}`;
    this.next.delete(key);
    this.next.set(key, page + 1);
    while (this.next.size > 64) this.next.delete(this.next.keys().next().value as string);
  }
}

const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36";
/** The legacy endpoint over https with no redirects; anything else is refused. */
async function fetchLegacyJson(url: string): Promise<unknown> {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.hostname !== "m.kugou.com") throw new OnlineError("INVALID_INPUT", "not KuGou's play-info endpoint");
  const response = await fetch(target, { redirect: "error", headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new OnlineError("UPSTREAM", `KuGou legacy play info: HTTP ${response.status}`);
  try { return JSON.parse(await response.text()) as unknown; }
  catch { throw new OnlineError("UPSTREAM", "KuGou legacy play info: not JSON"); }
}

export function createKugouProvider(deps: KugouProviderDeps): OnlineProvider {
  const now = deps.now ?? Date.now;
  const fetchJson = deps.fetchJson ?? fetchLegacyJson;
  const log = (level: string, message: string) => deps.writeLog?.(level, redactOnlineCredentials(message));
  const cursor = new PageCursor();
  let cookies: KugouSession | undefined;
  // Bumped by every sign-in and sign-out: an answer to a request of an older
  // session (a renewal still on its way) is not written into the new one.
  let generation = 0;
  let registering: Promise<void> | null = null;
  // The renewal on its way and the session (generation) it was started for.
  let renewing: { generation: number; done: Promise<void> } | null = null;
  let vipChecked = { token: "", until: 0 };
  // Set when the source is switched off: an answer still on its way to this
  // instance must not write the session file a new instance now owns.
  let disposed = false;

  const persist = () => { if (cookies && !disposed) deps.session.save(cookies); };
  const session = (): KugouSession => {
    if (cookies) return cookies;
    const stored = deps.session.load();
    cookies = stored ?? createKugouDevice();
    if (!stored) persist();
    return cookies;
  };
  const signedIn = () => { const current = session(); return Boolean(current.token && current.userid); };
  const dropAccount = () => {
    generation++;
    const current = session();
    for (const key of ACCOUNT_KEYS) delete current[key];
    vipChecked = { token: "", until: 0 };
    persist();
  };

  /** One allow-listed KuGouMusicApi call with a copy of the session (the package rewrites what it is given). */
  const call = async (operation: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    if (disposed) throw new OnlineError("DISABLED");
    if (!OPERATIONS.has(operation)) throw new OnlineError("UNSUPPORTED", `KuGou operation ${operation} is not allowed`);
    let api: KugouApi;
    try { api = deps.loadApi(); }
    catch (error) { throw new OnlineError("UNSUPPORTED", `KuGouMusicApi did not load: ${error instanceof Error ? error.message : String(error)}`); }
    const module = api[operation];
    if (typeof module !== "function") throw new OnlineError("UNSUPPORTED", `KuGouMusicApi has no ${operation}`);
    // A call that never settles would hold registration (and every request waiting on it) for good.
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        module({ ...params, cookie: { ...session() } }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OnlineError("NETWORK", `KuGou ${operation} timed out`)), CALL_TIMEOUT_MS); })
      ]);
    } catch (failure) {
      throw failure instanceof OnlineError ? failure : Object.assign(new Error("kugou"), { kugou: kugouFailure(operation, failure) });
    } finally { clearTimeout(timer); }
  };
  const failureOf = (error: unknown): KugouFailure =>
    (error as { kugou?: KugouFailure } | null)?.kugou ?? (error instanceof OnlineError ? { error } : kugouFailure("?", error));

  /**
   * A device id (dfid) first: without one KuGou may answer /song/url and
   * others with "needs verification". On 2026-12-03 register_dev answered
   * status 1 with an empty data array for new devices (lite and standard
   * alike), so a missing dfid is not fatal: requests go on with the package's
   * own fallback ("-", or a random one for /song/url) and registration is
   * tried again after REGISTER_RETRY_MS.
   */
  let registerTriedAt = -Infinity;
  const ensureRegistered = (force = false): Promise<void> => {
    if (registering) return registering;
    if (!force && (session().dfid || now() - registerTriedAt < REGISTER_RETRY_MS)) return Promise.resolve();
    registering = (async () => {
      registerTriedAt = now();
      try {
        const answer = await call("register_dev");
        const dfid = present(valueOf(dataOf(bodyOf(answer)), "dfid"));
        if (!/^[0-9A-Za-z_-]{1,64}$/.test(dfid)) { log("INFO", "KuGou register_dev: no dfid in the answer; going on without one"); return; }
        session().dfid = dfid;
        persist();
      } catch (error) {
        const { error: failure } = failureOf(error);
        log("INFO", `KuGou register_dev failed: ${failure.code} ${failure.message}`);
      } finally { registering = null; }
    })();
    return registering;
  };

  /** A call with the device registered; risk control (20028) gets one fresh registration and one retry. */
  const request = async (operation: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    await ensureRegistered();
    const startedIn = generation;
    for (let attempt = 0; ; attempt++) {
      try { return await call(operation, params); }
      catch (error) {
        const { error: failure, upstreamCode } = failureOf(error);
        if (failure.code === "DEVICE_VERIFY" && attempt === 0) { await ensureRegistered(true); continue; }
        // KuGou says the token is gone: sign out here too, so the page asks for a new QR login.
        if (upstreamCode !== undefined && EXPIRED_CODES.has(upstreamCode) && startedIn === generation && signedIn()) {
          log("INFO", `KuGou ${operation}: the sign-in has ended (error_code ${upstreamCode})`);
          dropAccount();
        }
        throw failure;
      }
    }
  };

  /**
   * The VIP credential (vip_token) only /song/url/new uses. QR login does not
   * give it; login_token (renewing the session) does, for a VIP account.
   */
  const renewVip = async () => {
    const current = session();
    const { token, userid } = current;
    if (!token || !userid) return;
    if (vipChecked.token === token && now() < vipChecked.until) return;
    const startedIn = generation;
    let timer: NodeJS.Timeout | undefined;
    let answer: unknown;
    try {
      answer = await Promise.race([
        call("login_token"),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OnlineError("NETWORK", "login_token timed out")), VIP_TIMEOUT_MS); })
      ]);
    } catch (error) {
      const { error: failure } = failureOf(error);
      vipChecked = { token, until: now() + (failure.code === "NETWORK" ? VIP_UNANSWERED_RETRY_MS : VIP_REFUSED_RETRY_MS) };
      log("INFO", `KuGou VIP renewal: ${failure.code} ${failure.message}`);
      return;
    } finally { clearTimeout(timer); }
    vipChecked = { token, until: now() + VIP_RENEW_MS };
    if (startedIn !== generation || session().token !== token) return;
    const body = bodyOf(answer);
    const data = valueOf(body, "data");
    if (Number(valueOf(body, "status")) !== 1 || !data || typeof data !== "object") return;
    const answeredFor = present(valueOf(data, "userid", "user_id"));
    if (answeredFor && answeredFor !== userid) return;
    const renewedToken = present(valueOf(data, "token"));
    const t1 = present(valueOf(data, "t1"));
    const vipToken = present(valueOf(data, "vip_token"));
    const vipType = present(valueOf(data, "vip_type"));
    if (renewedToken) current.token = renewedToken;
    if (t1) current.t1 = t1;
    if (vipToken) current.vip_token = vipToken; else delete current.vip_token;
    if (vipType && vipType !== "0") current.vip_type = vipType; else delete current.vip_type;
    vipChecked = { token: current.token, until: vipChecked.until };
    persist();
  };
  /**
   * One renewal at a time per session. A stored VIP token is used while it
   * renews; without one playback waits for it. A renewal still running for
   * the account before a sign-in is not waited on: it would write nothing for
   * this one.
   */
  const ensureVip = async () => {
    if (!renewing || renewing.generation !== generation) {
      const entry = { generation, done: renewVip().catch(() => undefined) };
      renewing = entry;
      void entry.done.then(() => { if (renewing === entry) renewing = null; });
    }
    if (!session().vip_token) await renewing.done;
  };

  const requireSignedIn = () => { if (!signedIn()) throw new OnlineError("LOGIN_REQUIRED"); };
  const requireSong = (id: string) => {
    const ref = parseKugouSongId(id);
    if (!ref) throw new OnlineError("INVALID_INPUT", "invalid KuGou song id");
    return ref;
  };

  const account = async (): Promise<OnlineAccount> => {
    if (!signedIn()) return signedOut;
    const userId = session().userid;
    try {
      const profile = kugouProfile(bodyOf(await request("user_detail")));
      return { loggedIn: true, userId, nickname: profile.nickname, avatarUrl: profile.avatarUrl, vip: profile.vip };
    } catch (error) {
      if (!signedIn()) return signedOut;
      // Signed in as far as this session knows; the profile could not be read now.
      log("INFO", `KuGou account: ${onlineErrorCode(error)}`);
      return { loggedIn: true, userId, nickname: "", avatarUrl: "" };
    }
  };

  /** The privileged address for a VIP account: the best decodable quality up to FLAC, full tracks only. */
  const privilegedStream = async (hash: string, albumId: string, albumAudioId: string): Promise<ResolvedStream | null> => {
    // login_token reads the device's dfid too.
    await ensureRegistered();
    await ensureVip();
    if (!session().vip_token) return null;
    try {
      const data = dataOf(bodyOf(await request("song_url_new", { hash: hash.toLowerCase(), album_id: albumId, album_audio_id: albumAudioId })));
      const payload = Array.isArray(data) ? data[0] : data;
      const urls = valueOf(payload, "url", "play_url");
      const list = Array.isArray(urls) ? urls : [urls];
      const indexed = list.length > 1;
      const playable = (index: number) => {
        const url = audioUrlOf(list[index]);
        return url && !isEncryptedAudio(url, indexed ? undefined : payload) ? url : undefined;
      };
      let index = indexed ? Math.min(PRIVILEGED_FLAC_INDEX, list.length - 1) : 0;
      while (indexed && index > 0 && !playable(index)) index--;
      const url = playable(index);
      if (url && isPrivilegedFullTrack(payload)) return { url, preview: false, quality: indexed ? ["128", "320", "flac"][index] : undefined };
      log("INFO", `KuGou ${hash}: no privileged full track (priv_status ${String(valueOf(payload, "priv_status") ?? "none")})`);
    } catch (error) {
      log("INFO", `KuGou ${hash}: song_url_new failed: ${onlineErrorCode(error)}`);
    }
    return null;
  };

  return {
    id: "kugou",
    capabilities: KUGOU_CAPABILITIES,
    isValidMediaId: isKugouSongId,
    isValidPlaylistId: isKugouPlaylistId,
    // KuGou's CDN (fs.*.kugou.com and others) often answers over plain http,
    // which this source plays as it is given, like NetEase: log-only.
    allowStreamHost: host => /(^|\.)(kugou\.com|kgimg\.com)$/i.test(host),
    streamHostPolicy: "log",
    account,
    async startQrLogin(method) {
      if (method !== "qr") throw new OnlineError("UNSUPPORTED", `KuGou has no ${method} login`);
      const key = present(valueOf(dataOf(bodyOf(await request("login_qr_key"))), "qrcode", "qrkey", "key"));
      if (!/^[0-9A-Za-z_-]{6,128}$/.test(key)) throw new OnlineError("UPSTREAM", "KuGou login_qr_key: no key");
      // The package draws the QR code locally (qrcode); no request goes out for it.
      const data = dataOf(bodyOf(await request("login_qr_create", { key, qrimg: true })));
      const image = present(valueOf(data, "base64"));
      const url = present(valueOf(data, "url"));
      return {
        key,
        method,
        qrImage: image.startsWith("data:image/png;base64,") ? image : undefined,
        qrUrl: url.startsWith("https://") ? url : undefined
      };
    },
    async pollQrLogin(key) {
      // A sign-out (or another login) while KuGou was answering ends this one.
      const startedIn = generation;
      const data = dataOf(bodyOf(await request("login_qr_check", { key })));
      if (startedIn !== generation || disposed) return { state: "expired" };
      const status = Number(valueOf(data, "status"));
      const state = QR_STATES[status];
      if (!state) return { state: "failed", message: "UPSTREAM" };
      if (state !== "confirmed") return { state };
      // Who is signed in changes only here, and only as a whole pair.
      const token = present(valueOf(data, "token"));
      const userid = present(valueOf(data, "userid", "user_id"));
      if (!token || !/^\d{1,20}$/.test(userid)) return { state: "failed", message: "UPSTREAM" };
      dropAccount();
      Object.assign(session(), { token, userid });
      persist();
      const signedInAccount = await account().catch(() => null);
      return { state, account: signedInAccount?.loggedIn ? signedInAccount : { loggedIn: true, userId: userid, nickname: "", avatarUrl: "" } };
    },
    async logout() {
      // Only this session's account goes; the device stays, as KuGou's own app keeps it.
      dropAccount();
    },
    async search(query, { limit, offset }): Promise<OnlinePage<OnlineSong>> {
      requireSignedIn();
      const scope = `search:${query}`;
      const page = cursor.page(scope, offset, limit);
      const body = bodyOf(await request("search", { keyword: query, keywords: query, type: "song", page, pagesize: limit }));
      const { songs, rawCount } = kugouSongs(body);
      const total = totalOf(body);
      cursor.remember(scope, offset + songs.length, page);
      return { items: songs, offset, hasMore: rawCount > 0 && (total !== undefined ? page * limit < total : rawCount >= limit) };
    },
    async playlists(): Promise<OnlinePlaylist[]> {
      requireSignedIn();
      const all: OnlinePlaylist[] = [];
      const seen = new Set<string>();
      const pageSize = 100;
      for (let page = 1; page <= 5; page++) {
        const body = bodyOf(await request("user_playlist", { page, pagesize: pageSize }));
        for (const playlist of kugouPlaylists(body)) if (!seen.has(playlist.id)) { seen.add(playlist.id); all.push(playlist); }
        const total = totalOf(body);
        if (listOf(body).length < pageSize || (total !== undefined && page * pageSize >= total)) break;
      }
      return all;
    },
    async playlistTracks(id, { limit, offset }): Promise<OnlinePage<OnlineSong>> {
      if (!isKugouPlaylistId(id)) throw new OnlineError("INVALID_INPUT", "invalid KuGou playlist id");
      const pageSize = Math.min(Math.max(1, limit), 100);
      const scope = `playlist:${id}`;
      const page = cursor.page(scope, offset, pageSize);
      const body = bodyOf(await request("playlist_track_all", { id, page, pagesize: pageSize }));
      const { songs, rawCount } = kugouSongs(body);
      const total = totalOf(body);
      cursor.remember(scope, offset + songs.length, page);
      return { items: songs, offset, hasMore: rawCount > 0 && (total !== undefined ? page * pageSize < total : rawCount >= pageSize) };
    },
    async resolveStream(id): Promise<ResolvedStream> {
      const { hash, albumId, albumAudioId } = requireSong(id);
      if (signedIn()) {
        const privileged = await privilegedStream(hash, albumId, albumAudioId);
        if (privileged) return privileged;
      }
      // /song/url from the best quality down. Search answers can carry album
      // ids that are not this hash's, so each quality is asked by hash alone too.
      let previewUrl: string | undefined;
      let stopped = false;
      // A refusal of the session or device: the legacy endpoint uses neither, so it is still tried.
      let refusal: unknown;
      const variants = albumId || albumAudioId ? [{ album_id: albumId, album_audio_id: albumAudioId }, { album_id: "", album_audio_id: "" }] : [{ album_id: "", album_audio_id: "" }];
      for (const quality of QUALITIES) {
        if (stopped) break;
        for (const variant of variants) {
          try {
            const data = dataOf(bodyOf(await request("song_url", { hash, quality, ...variant })));
            const payload = Array.isArray(data) ? data[0] : data;
            const url = audioUrlOf(valueOf(payload, "play_url", "playUrl", "url"));
            if (!url || isEncryptedAudio(url, payload)) continue;
            // A purchase preview here: a lower quality may still be the full track.
            if (isPurchasePreview(payload)) { if (quality === "128") previewUrl ??= url; break; }
            return { url, preview: false, quality: actualQuality(payload, url, quality) };
          } catch (error) {
            const code = onlineErrorCode(error);
            log("INFO", `KuGou ${hash}: song_url ${quality} failed: ${code}`);
            // Every other quality would be refused the same way, or wait as long.
            if (code === "LOGIN_REQUIRED" || code === "DEVICE_VERIFY" || code === "RATE_LIMITED") { refusal = error; stopped = true; break; }
            if (code === "NETWORK" || code === "DISABLED") { stopped = true; break; }
          }
        }
      }
      // KuGou's old public mobile endpoint still plays some hashes /song/url marks unavailable.
      if (disposed) throw new OnlineError("DISABLED");
      try {
        const answer = await fetchJson(legacyPlayInfoUrl(hash));
        const url = audioUrlOf(valueOf(answer, "url") ?? valueOf(dataOf(answer), "url")) ?? audioUrlOf(valueOf(answer, "backup_url"));
        if (url && !isEncryptedAudio(url, answer)) {
          if (!isPurchasePreview(answer)) return { url, preview: false, quality: "128" };
          previewUrl ??= url;
        }
      } catch (error) {
        log("INFO", `KuGou ${hash}: legacy play info failed: ${onlineErrorCode(error)}`);
      }
      if (previewUrl) return { url: previewUrl, preview: true, quality: "128" };
      // The page can then ask for a new login or say that KuGou wants verification.
      if (refusal) throw refusal;
      throw new OnlineError("UPSTREAM", `KuGou ${hash}: no playable address`);
    },
    async dispose() {
      disposed = true;
    },
    async lyrics(id) {
      const { hash, albumAudioId } = requireSong(id);
      const candidates = valueOf(bodyOf(await request("search_lyric", { hash, album_audio_id: albumAudioId || 0, man: "no" })), "candidates");
      const candidate = Array.isArray(candidates) ? candidates[0] : undefined;
      const lyricId = present(valueOf(candidate, "id"));
      const accessKey = present(valueOf(candidate, "accesskey"));
      if (!lyricId || !accessKey) return null;
      const decoded = valueOf(bodyOf(await request("lyric", { id: lyricId, accesskey: accessKey, fmt: "lrc", decode: true })), "decodeContent");
      return typeof decoded === "string" && decoded.trim() ? { lrc: decoded } : null;
    }
  };
}
