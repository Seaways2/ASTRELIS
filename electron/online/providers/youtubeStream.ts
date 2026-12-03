/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/ytmApiBridge.cjs (the lazy sessions, Platform.shim.eval in the
 * sandbox, planAs, the pieced download, the web session's library reads) and
 * sources/ytm/main/audio.cjs (stall and plan limits).
 *
 * YouTube Music played through the app's own pipeline: search and the
 * signed-in library come from youtubei.js, the audio from googlevideo.com via
 * auralis-online://youtube-stream/<videoId> (openStream). This is an
 * unofficial client: it is off until the user accepts the risk, and the
 * embedded web player ("youtube") stays as it is.
 *
 * Nothing here loads youtubei.js or bgutils-js before the first request, and
 * no YouTube or BotGuard script ever runs in this process: youtubei.js's
 * Platform.shim.eval is pointed at the sandbox page.
 */
import type { NativeHttpResponse, NativeStreamOptions } from "../../nativeHttpStream";
import {
  OnlineError,
  type OnlineAccount,
  type OnlinePage,
  type OnlinePlaylist,
  type OnlineProvider,
  type OnlineProviderCapabilities,
  type OnlineSong,
  type OnlineStreamAnswer
} from "../OnlineProvider";
import { redactOnlineCredentials } from "../redact";
import { isYouTubePlaylistId, isYouTubeVideoId, playlistFromRow, readGrid, signedInMarkOf, songFromListItem } from "../youtube/catalog";
import { bitrateOf, mimeOf, nextPiece, parseRangeHeader, pickAudioFormat, rangeAnswer, type ByteRange, type YouTubeAudioFormat } from "../youtube/formats";
import { accountCookieHeader, guardAccountHeaders, isGoogleVideoHost, type FetchLike } from "../youtube/network";
import { createTokenMinter, type BotGuardLibrary, type TokenMinter } from "../youtube/poToken";
import type { YouTubeSandbox } from "../youtube/sandbox";

export const YOUTUBE_STREAM_CAPABILITIES: OnlineProviderCapabilities = Object.freeze({
  playback: "stream",
  // No login of its own: the user signs in in the embedded YouTube Music tab
  // and the library reads that tab's session.
  login: Object.freeze(["embedded-web"] as const),
  search: true,
  searchPaging: true,
  searchRequiresLogin: false,
  library: true,
  playlistTracks: true,
  lyrics: false
});

/* The parts of youtubei.js 18 this provider uses, typed here so the main
 * process compiles without the package and nothing imports it statically. */
type ParsedNode = { type?: string; contents?: unknown[]; continuation?: string; [key: string]: unknown };
interface InnertubeFormat extends YouTubeAudioFormat { decipher(player: unknown): Promise<string> }
interface BasicInfo {
  playability_status?: { status?: string; reason?: string };
  streaming_data?: { adaptive_formats?: InnertubeFormat[]; server_abr_streaming_url?: string };
}
export interface InnertubeLike {
  music: { search(query: string, filters: { type: "song" }): Promise<{ contents?: ParsedNode[] }> };
  actions: { execute(endpoint: string, args: Record<string, unknown>): Promise<unknown> };
  getBasicInfo(videoId: string, options: { client: "YTMUSIC"; po_token?: string }): Promise<BasicInfo>;
  session: { player?: unknown };
}
export interface YouTubeLibrary {
  Innertube: { create(options: Record<string, unknown>): Promise<InnertubeLike> };
  Platform: { shim: { eval: (data: { output: string }, env: Record<string, unknown>) => unknown } };
  Parser: { parseResponse(data: unknown): ParsedPage; setParserErrorHandler?(handler: () => void): void };
  YTNodes: { MusicPlaylistShelf: unknown };
}
type ParsedPage = {
  contents_memo?: { getType(type: unknown): ParsedNode[] };
  on_response_received_actions?: ParsedNode[];
  continuation_contents?: ParsedNode;
};

export interface YouTubeStreamProviderDeps {
  /** import("youtubei.js"), on first use only. */
  loadLibrary(): Promise<YouTubeLibrary>;
  /** bgutils-js's botguard + utils entry points, on first play only. */
  loadBotGuard(): Promise<BotGuardLibrary>;
  /** https to YouTube/Google API hosts only (network.ts createApiFetch); no cookie jar. */
  apiFetch: FetchLike;
  /** The hidden sandboxed page that runs YouTube's player code and BotGuard. */
  sandbox: YouTubeSandbox;
  /** A request to the audio CDN; checks `allowHost` before the first request and every redirect. */
  streamFetch(url: string, method: "GET", headers: Record<string, string>, options: NativeStreamOptions): Promise<NativeHttpResponse>;
  /** SAPISID presence in the embedded tab's session (a boolean only). */
  hasLoginCookie(): Promise<boolean>;
  /** The embedded tab's youtube.com cookies. Read in main for library requests; never returned or logged. */
  accountCookies(): Promise<{ name: string; value: string }[]>;
  /** The User-Agent the embedded tab signed in with: the cookies belong to that browser. */
  accountUserAgent(): string;
  /** Signs the embedded browser out (its session cleared); without it there is no sign-out here. */
  signOut?(): Promise<void>;
  writeLog(level: string, message: string): void;
  now?: () => number;
  /** Tests inject a minter; the default runs BotGuard in the sandbox. */
  minter?: TokenMinter;
  /** A download that brings nothing for this long is stopped (folia: twice the stream's own stall check). */
  stallMs?: number;
  /** A plan YouTube never answers must not keep a track loading for good (folia: 60 s). */
  planLimitMs?: number;
}

/** The player script and client version a session captured go stale; folia rebuilds after six hours. */
const SESSION_MAX_AGE_MS = 6 * 60 * 60_000;
/** The signed-in session is rebuilt sooner: YouTube rotates the tab's cookies while it is open. */
const WEB_SESSION_MAX_AGE_MS = 30 * 60_000;
const PLAN_TTL_MS = 30 * 60_000;
const MAX_PLANS = 32;
/** Tracks whose format is remembered (a few bytes each); see `pins`. */
const MAX_PINS = 256;
const MAX_LISTS = 8;
/**
 * Idle time after which a paged list is read again from the start. Sliding:
 * every page read renews it, so a long playlist paged slowly (a proxy, a few
 * seconds per InnerTube page) never expires half-way and restarts inside one
 * request's time limit.
 */
const LIST_TTL_MS = 15 * 60_000;
/** Pages fetched for one offset at most (a page holds ~20–100 rows; 5000 is the IPC's offset limit). */
const MAX_PAGE_REQUESTS = 60;
/** Answers that mean "this signed URL or its token is no longer good": plan once more. */
const STALE_STATUS = new Set([403, 404, 410]);

type Plan = { url: string; host: string; mime: string; total: number; itag: number; bitrate: number; expiresAt: number };
/** The file a track's media element was given: every later plan must name the same one. */
type Pin = { itag: number; total: number; mime: string };
type PagedList = { items: OnlineSong[]; next?: string; expiresAt: number };

const isModuleMissing = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND" || code === "ERR_PACKAGE_PATH_NOT_EXPORTED";
};

const NETWORK_MESSAGE = /\b(ECONN\w*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_\w*(CONNECTION|NETWORK|TIMED_OUT|PROXY|NAME_NOT_RESOLVED)\w*|timed out|TimeoutError|aborted)\b/i;
/** How fetch implementations word "no answer at all": undici, Chromium (net::ERR_*), browsers. */
const FETCH_FAILED = /^(fetch failed|Failed to fetch|NetworkError\b|network error)|net::ERR_\w+/i;

/**
 * A network failure from fetch / net (no answer at all), as opposed to an
 * answer YouTube gave. fetch reports an unreachable host as a TypeError, but
 * so does youtubei.js reading a response whose shape YouTube changed
 * ("Cannot read properties of undefined"); only the former is NETWORK, or the
 * user would be sent to check the proxy when the source itself is broken.
 */
const isNetworkFailure = (error: unknown) => {
  const message = String((error as Error | null)?.message ?? error);
  if (error instanceof TypeError) {
    const cause = (error as { cause?: { code?: unknown; message?: unknown } }).cause;
    return FETCH_FAILED.test(message) || NETWORK_MESSAGE.test(String(cause?.code ?? cause?.message ?? ""));
  }
  return (error as { name?: unknown } | null)?.name === "TimeoutError" || NETWORK_MESSAGE.test(message);
};

/** A YouTube refusal in the stable codes the renderer explains. */
function playabilityError(status = "", reason = ""): OnlineError {
  const detail = `YouTube Music cannot play this track (${/^[A-Z_]{2,40}$/.test(status) ? status : "unknown"})`;
  if (/\bbot\b/i.test(reason)) return new OnlineError("RATE_LIMITED", `${detail}: asked to confirm it is not a bot`);
  if (/countr|region|地区|国家|地域/i.test(reason)) return new OnlineError("REGION_BLOCKED", detail);
  return new OnlineError("UPSTREAM", detail);
}

/** One lazily built Innertube session, rebuilt after `maxAgeMs` or when its key (the cookie) changes. */
function lazySession(create: (key: string) => Promise<InnertubeLike>, maxAgeMs: number, now: () => number) {
  let current: { promise: Promise<InnertubeLike>; at: number; key: string } | null = null;
  return {
    get(key = "") {
      if (!current || current.key !== key || now() - current.at > maxAgeMs) {
        const holder = { promise: create(key), at: now(), key };
        current = holder;
        holder.promise.catch(() => { if (current === holder) current = null; });
      }
      return current.promise;
    },
    reset() { current = null; }
  };
}

const withLimit = <T>(work: Promise<T>, ms: number, code: "NETWORK", detail: string): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OnlineError(code, detail)), ms); })
  ]).finally(() => clearTimeout(timer));
};

export function createYouTubeStreamProvider(deps: YouTubeStreamProviderDeps): OnlineProvider {
  const now = deps.now ?? Date.now;
  const stallMs = deps.stallMs ?? 30_000;
  const planLimitMs = deps.planLimitMs ?? 60_000;
  let libraryLoad: Promise<YouTubeLibrary> | null = null;

  /** youtubei.js, loaded once; its eval hook and parser noise are set before anything uses it. */
  const library = () => {
    if (!libraryLoad) {
      const loading = deps.loadLibrary().then(loaded => {
        // The player script's n/sig code runs in the sandbox page, never here.
        loaded.Platform.shim.eval = data => deps.sandbox.evaluate(`(() => { ${data.output}\n })()`);
        // The parser reports an unknown node by printing a page of the answer.
        loaded.Parser.setParserErrorHandler?.(() => undefined);
        return loaded;
      }, error => {
        if (isModuleMissing(error)) throw new OnlineError("UNSUPPORTED", "youtubei.js is not installed");
        throw error;
      });
      libraryLoad = loading;
      loading.catch(() => { if (libraryLoad === loading) libraryLoad = null; });
    }
    return libraryLoad;
  };

  const minter = deps.minter ?? createTokenMinter({
    fetch: deps.apiFetch,
    evaluate: code => deps.sandbox.evaluate(code),
    loadLibrary: () => deps.loadBotGuard().catch(error => {
      if (isModuleMissing(error)) throw new OnlineError("UNSUPPORTED", "bgutils-js is not installed");
      throw error;
    }),
    now
  });

  // Guest sessions ask without any account: search, and the player (as YouTube Music's web player).
  const guestSession = lazySession(async () => (await library()).Innertube.create({ retrieve_player: false, fetch: deps.apiFetch }), SESSION_MAX_AGE_MS, now);
  const playerSession = lazySession(async () => (await library()).Innertube.create({ retrieve_player: true, fetch: deps.apiFetch }), SESSION_MAX_AGE_MS, now);
  // The signed-in session reads the library only; it is never used for playback,
  // so the account's cookies never go with a player request.
  const accountFetch = guardAccountHeaders(deps.apiFetch);
  const webSession = lazySession(async cookie => (await library()).Innertube.create({
    cookie, retrieve_player: false, fetch: accountFetch, user_agent: deps.accountUserAgent()
  }), WEB_SESSION_MAX_AGE_MS, now);

  const log = (level: string, message: string) => deps.writeLog(level, redactOnlineCredentials(message));

  /* ---------- search ---------- */

  const lists = new Map<string, PagedList>();
  const remember = (key: string, list: PagedList) => {
    lists.delete(key);
    lists.set(key, list);
    while (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value as string);
  };
  /**
   * The renderer pages by offset, YouTube by continuation token: rows seen so
   * far are kept per list, and further pages are fetched until the offset is
   * covered (or the list ends).
   */
  const pageOf = async (key: string, first: () => Promise<{ items: OnlineSong[]; next?: string }>,
    more: (token: string) => Promise<{ items: OnlineSong[]; next?: string }>, { limit, offset }: { limit: number; offset: number }): Promise<OnlinePage<OnlineSong>> => {
    let list = lists.get(key);
    // A new search (offset 0), or a later page of a list that is gone: read it from the start.
    if (offset === 0 || !list || list.expiresAt <= now()) {
      const page = await first();
      list = { items: dedupe([], page.items), next: page.next, expiresAt: now() + LIST_TTL_MS };
    }
    for (let requests = 0; list.items.length < offset + limit && list.next && requests < MAX_PAGE_REQUESTS; requests++) {
      const page = await more(list.next);
      const before = list.items.length;
      list = { items: dedupe(list.items, page.items), next: page.next, expiresAt: list.expiresAt };
      // A page that adds nothing would only be asked again.
      if (list.items.length === before) list.next = undefined;
    }
    // Every read renews the list (sliding expiry), see LIST_TTL_MS.
    remember(key, { ...list, expiresAt: now() + LIST_TTL_MS });
    const items = list.items.slice(offset, offset + limit);
    return { items, offset, hasMore: offset + items.length < list.items.length || Boolean(list.next) };
  };
  /** Appends the songs not listed yet (a playlist may hold a song twice; the renderer keys rows by id). */
  const dedupe = (current: OnlineSong[], next: OnlineSong[]) => {
    const seen = new Set(current.map(song => song.id));
    const added: OnlineSong[] = [];
    for (const song of next) {
      if (seen.has(song.id)) continue;
      seen.add(song.id);
      added.push(song);
    }
    return [...current, ...added];
  };
  const shelfSongs = (shelf: ParsedNode | undefined) => ({
    items: (shelf?.contents ?? []).map(songFromListItem).filter((song): song is OnlineSong => song !== null),
    next: typeof shelf?.continuation === "string" && shelf.continuation ? shelf.continuation : undefined
  });

  const search = async (query: string, page: { limit: number; offset: number }) => {
    try {
      return await pageOf(`search\u0000${query}`, async () => {
        const guest = await guestSession.get();
        const result = await guest.music.search(query, { type: "song" });
        return shelfSongs((result.contents ?? []).find(section => section?.type === "MusicShelf"));
      }, async token => {
        const guest = await guestSession.get();
        const next = await guest.actions.execute("/search", { continuation: token, client: "YTMUSIC", parse: true }) as ParsedPage;
        return shelfSongs(next.continuation_contents);
      }, page);
    } catch (error) { throw asOnlineError(error); }
  };

  /* ---------- the signed-in library (the embedded tab's session) ---------- */

  const signedInSession = async () => {
    if (!(await deps.hasLoginCookie().catch(() => false))) throw new OnlineError("LOGIN_REQUIRED");
    const cookie = accountCookieHeader(await deps.accountCookies().catch(() => []));
    if (!cookie) throw new OnlineError("LOGIN_REQUIRED");
    return webSession.get(cookie);
  };
  /** One raw answer as the account; a guest's answer means the tab's sign-in is gone. */
  const askAccount = async (body: Record<string, unknown>) => {
    const web = await signedInSession();
    let answer: { data?: unknown };
    try {
      answer = await web.actions.execute("/browse", { client: "YTMUSIC", parse: false, ...body }) as { data?: unknown };
    } catch (error) {
      if (/status code 401\b/.test(String((error as Error | null)?.message))) { webSession.reset(); throw new OnlineError("LOGIN_REQUIRED", "YouTube no longer accepts the tab's sign-in"); }
      throw error;
    }
    if (signedInMarkOf(answer?.data) === "0") { webSession.reset(); throw new OnlineError("LOGIN_REQUIRED", "YouTube answered as to a guest"); }
    return answer?.data;
  };

  const playlists = async (): Promise<OnlinePlaylist[]> => {
    try {
      const found: OnlinePlaylist[] = [];
      let grid = readGrid(await askAccount({ browseId: "FEmusic_liked_playlists" }));
      for (let pages = 0; ; pages++) {
        for (const row of grid.rows) {
          const playlist = playlistFromRow(row);
          if (playlist && !found.some(item => item.id === playlist.id)) found.push(playlist);
        }
        if (!grid.continuation || pages >= 10) break;
        grid = readGrid(await askAccount({ continuation: grid.continuation }));
      }
      // Liked music first, as NetEase lists its liked playlist first.
      return found.sort((left, right) => Number(right.liked) - Number(left.liked));
    } catch (error) { throw asOnlineError(error); }
  };

  const playlistTracks = async (id: string, page: { limit: number; offset: number }) => {
    if (!isYouTubePlaylistId(id)) throw new OnlineError("INVALID_INPUT", "invalid playlist id");
    try {
      const { Parser, YTNodes } = await library();
      return await pageOf(`playlist\u0000${id}`, async () => {
        const parsed = Parser.parseResponse(await askAccount({ browseId: `VL${id}` }));
        const shelf = parsed.contents_memo?.getType(YTNodes.MusicPlaylistShelf)?.[0];
        return rowsPage(shelf?.contents ?? [], shelf?.continuation);
      }, async token => {
        const parsed = Parser.parseResponse(await askAccount({ continuation: token }));
        const appended = parsed.on_response_received_actions?.find(action => action?.type === "AppendContinuationItemsAction");
        return rowsPage(appended?.contents ?? [], undefined);
      }, page);
    } catch (error) { throw asOnlineError(error); }
  };
  /** The row that ends a page names the next one; the shelf's own field is where it was before. */
  const rowsPage = (rows: unknown[], shelfContinuation: unknown) => {
    const marker = rows.find(row => (row as ParsedNode | null)?.type === "ContinuationItem") as
      { endpoint?: { payload?: { token?: unknown } } } | undefined;
    const next = marker?.endpoint?.payload?.token ?? shelfContinuation;
    return {
      items: rows.map(songFromListItem).filter((song): song is OnlineSong => song !== null),
      next: typeof next === "string" && next ? next : undefined
    };
  };

  /* ---------- playback ---------- */

  const plans = new Map<string, Plan>();
  const planning = new Map<string, Promise<Plan>>();
  const storePlan = (id: string, plan: Plan) => {
    plans.delete(id);
    plans.set(id, plan);
    while (plans.size > MAX_PLANS) plans.delete(plans.keys().next().value as string);
  };
  /**
   * auralis-online://youtube-stream/<videoId> names no format or length, and a
   * plan is rebuilt after it expires or is refused. A new player answer may
   * pick another format (Opus 251 → AAC 140) or size; serving those bytes to an
   * element that already parsed the old file would splice MP4 into WebM or
   * seek to the wrong place. So the first plan's file is remembered here and a
   * later plan must find the same one, or the request fails (the player then
   * reports the track instead of decoding garbage). Cleared on a fresh prepare.
   */
  const pins = new Map<string, Pin>();
  const pinFormat = (id: string, pin: Pin) => {
    pins.delete(id);
    pins.set(id, pin);
    while (pins.size > MAX_PINS) pins.delete(pins.keys().next().value as string);
  };

  /**
   * Asks YouTube, as YouTube Music's web player with no account, how a track
   * can be played: the format, its deciphered address and the PoToken it
   * needs (folia's planAs, guest route).
   */
  const makePlan = async (videoId: string): Promise<Plan> => {
    const startedAt = now();
    const [yt, poToken] = await Promise.all([playerSession.get(), minter.mint(videoId)]);
    let info: BasicInfo;
    try {
      info = await yt.getBasicInfo(videoId, { client: "YTMUSIC", po_token: poToken });
    } catch (error) {
      if (isNetworkFailure(error)) throw new OnlineError("NETWORK", String((error as Error)?.message ?? error));
      throw new OnlineError("UPSTREAM", `YouTube Music cannot play this track: ${String((error as Error)?.message ?? error)}`);
    }
    const playability = info.playability_status;
    if (playability?.status !== "OK") throw playabilityError(playability?.status, playability?.reason);
    const formats = info.streaming_data?.adaptive_formats ?? [];
    const pin = pins.get(videoId);
    const format = pin
      ? formats.find(item => item.itag === pin.itag && Number(item.content_length) === pin.total && mimeOf(item) === pin.mime)
      : pickAudioFormat(formats);
    if (!format && pin) {
      // Forget it, so that reloading the track starts over with whatever YouTube offers now.
      pins.delete(videoId);
      throw new OnlineError("UPSTREAM", `YouTube no longer offers the file this track started with (itag ${pin.itag}, ${pin.total} bytes)`);
    }
    if (!format) throw new OnlineError("UPSTREAM", "YouTube Music offered no audio for this track");
    // Only formats with an address of their own are played. An answer that
    // names one SABR stream for all formats (server_abr_streaming_url) would
    // need googlevideo's SabrStream and whole-file buffering; folia keeps that
    // as a fallback, this version does not (see THIRD-PARTY-NOTICES.md).
    if (!format.url && !format.signature_cipher && !format.cipher)
      throw new OnlineError("UNSUPPORTED", "YouTube answered with a SABR-only stream, which this version does not play");
    const address = new URL(await format.decipher(yt.session.player));
    if (address.protocol !== "https:" || !isGoogleVideoHost(address.hostname)) throw new OnlineError("UPSTREAM", `audio address on an unexpected host ${address.hostname}`);
    address.searchParams.set("pot", poToken);
    // googlevideo URLs say when they expire (seconds); a plan is dropped a minute before.
    const expire = Number(address.searchParams.get("expire")) * 1000;
    const expiresAt = Math.min(now() + PLAN_TTL_MS, Number.isFinite(expire) && expire > 0 ? expire - 60_000 : Infinity);
    const plan: Plan = {
      url: address.href, host: address.hostname, mime: mimeOf(format), total: Number(format.content_length),
      itag: format.itag, bitrate: bitrateOf(format), expiresAt
    };
    pinFormat(videoId, { itag: plan.itag, total: plan.total, mime: plan.mime });
    log("INFO", `YouTube stream ${videoId}: itag ${plan.itag} ${plan.mime} ${Math.round(plan.bitrate / 1000)} kbit/s, ${plan.total} bytes, planned in ${now() - startedAt} ms`);
    return plan;
  };

  const planFor = (videoId: string): Promise<Plan> => {
    const cached = plans.get(videoId);
    if (cached && cached.expiresAt > now()) return Promise.resolve(cached);
    if (cached) plans.delete(videoId);
    let job = planning.get(videoId);
    if (!job) {
      const attempt = withLimit(makePlan(videoId), planLimitMs, "NETWORK", `no plan in ${planLimitMs} ms`).then(plan => {
        if (planning.get(videoId) === attempt) storePlan(videoId, plan);
        return plan;
      }).finally(() => { if (planning.get(videoId) === attempt) planning.delete(videoId); });
      job = attempt;
      planning.set(videoId, attempt);
    }
    return job;
  };
  const dropPlan = (videoId: string) => { plans.delete(videoId); planning.delete(videoId); };

  /** One upstream piece starting at `position`; refuses an answer that does not start there. */
  const fetchPiece = async (plan: Plan, position: number, end: number) => {
    const piece = nextPiece(position, end);
    const answer = await deps.streamFetch(plan.url, "GET", { Accept: "*/*", Range: `bytes=${piece.start}-${piece.end}` },
      { allowHost: (host, protocol) => protocol === "https:" && isGoogleVideoHost(host) });
    return { answer, piece };
  };
  const pieceStartsAt = (answer: NativeHttpResponse, position: number) => {
    if (answer.status === 200) return position === 0;
    if (answer.status !== 206) return false;
    const range = /^bytes (\d+)-/.exec(answer.headers.get("content-range") ?? "");
    return range !== null && Number(range[1]) === position;
  };

  /** Reads one chunk, or fails when nothing arrives for stallMs. */
  const readWithin = (reader: ReadableStreamDefaultReader<Uint8Array>) => {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OnlineError("NETWORK", `no audio data for ${stallMs} ms`)), stallMs); })
    ]).finally(() => clearTimeout(timer));
  };

  /**
   * The renderer's span as one stream: closed pieces of at most 10 MB, each
   * fetched when the reader gets to it, so a seek (which cancels this stream)
   * stops the download and nothing is buffered beyond the stream's own queue.
   */
  const spanStream = (videoId: string, plan: Plan, span: ByteRange, first: NativeHttpResponse): ReadableStream<Uint8Array> => {
    let position = span.start;
    let pieceStart = span.start;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = first.body.getReader();
    let cancelled = false;
    const fail = (controller: ReadableStreamDefaultController<Uint8Array>, error: unknown) => {
      void reader?.cancel().catch(() => undefined);
      reader = null;
      log("ERROR", `YouTube stream ${videoId}: download broke at byte ${position} of ${plan.total}: ${(error as Error)?.message ?? error}`);
      controller.error(error);
    };
    return new ReadableStream<Uint8Array>({
      pull: async controller => {
        try {
          for (;;) {
            if (cancelled) return;
            if (position > span.end) { controller.close(); return; }
            if (!reader) {
              const { answer } = await fetchPiece(plan, position, span.end);
              // Cancelled (a seek) while the piece's headers were on their way:
              // there was no reader to cancel then, so end this request now.
              if (cancelled) { void answer.body.cancel().catch(() => undefined); return; }
              if (!pieceStartsAt(answer, position)) {
                void answer.body.cancel().catch(() => undefined);
                throw new OnlineError("UPSTREAM", `audio piece answered ${answer.status}`);
              }
              reader = answer.body.getReader();
              pieceStart = position;
            }
            const { done, value } = await readWithin(reader);
            // cancel() ends the reader, which reads as `done`: not a piece that sent nothing.
            if (cancelled) return;
            if (done) {
              if (position === pieceStart) throw new OnlineError("UPSTREAM", "audio piece sent nothing");
              reader = null;
              continue;
            }
            if (!value?.byteLength) continue;
            const room = span.end + 1 - position;
            const chunk = value.byteLength > room ? value.subarray(0, room) : value;
            position += chunk.byteLength;
            controller.enqueue(chunk);
            return;
          }
        } catch (error) {
          // A failure caused by the cancel itself is not a broken download.
          if (!cancelled) fail(controller, error);
        }
      },
      cancel: () => {
        cancelled = true;
        void reader?.cancel().catch(() => undefined);
        reader = null;
      }
    });
  };

  const openStream = async (videoId: string, request: { method: "GET" | "HEAD"; range: string | null }): Promise<OnlineStreamAnswer> => {
    if (!isYouTubeVideoId(videoId)) throw new OnlineError("INVALID_INPUT", "invalid video id");
    try {
      for (let attempt = 0; ; attempt++) {
        const plan = await planFor(videoId);
        const range = parseRangeHeader(request.range, plan.total);
        const { status, headers, span } = rangeAnswer(range, plan.total, plan.mime);
        if (!span || request.method === "HEAD") return { status, headers, body: null, host: plan.host };
        // The first piece is fetched before answering, so an expired address or
        // a refused token is planned again once instead of reaching the player as an error.
        const { answer } = await fetchPiece(plan, span.start, span.end);
        if (attempt === 0 && STALE_STATUS.has(answer.status)) {
          void answer.body.cancel().catch(() => undefined);
          log("INFO", `YouTube stream ${videoId}: ${answer.status} via ${answer.host}; planning again`);
          dropPlan(videoId);
          minter.reset();
          continue;
        }
        if (!pieceStartsAt(answer, span.start)) {
          void answer.body.cancel().catch(() => undefined);
          throw new OnlineError(answer.status === 429 ? "RATE_LIMITED" : "UPSTREAM", `audio answered ${answer.status} via ${answer.host}`);
        }
        return { status, headers, body: spanStream(videoId, plan, span, answer), host: answer.host };
      }
    } catch (error) {
      // The protocol handler reports a refused CDN host by its own code.
      if ((error as { code?: unknown } | null)?.code === "STREAM_HOST_REFUSED") throw error;
      throw asOnlineError(error);
    }
  };

  const account = async (): Promise<OnlineAccount> => {
    const loggedIn = await deps.hasLoginCookie().catch(() => false);
    return { loggedIn, userId: "", nickname: "", avatarUrl: "" };
  };

  return {
    id: "youtube-stream",
    capabilities: YOUTUBE_STREAM_CAPABILITIES,
    isValidMediaId: isYouTubeVideoId,
    isValidPlaylistId: isYouTubePlaylistId,
    allowStreamHost: isGoogleVideoHost,
    streamHostPolicy: "enforce",
    account,
    async logout() {
      if (!deps.signOut) throw new OnlineError("UNSUPPORTED", "no sign-out for the embedded browser");
      await deps.signOut();
      // What was read with the account goes with it; guest search and playback stay.
      lists.clear();
      webSession.reset();
    },
    search,
    playlists,
    playlistTracks,
    openStream,
    async prepareStream(videoId) {
      if (!isYouTubeVideoId(videoId)) throw new OnlineError("INVALID_INPUT", "invalid video id");
      // A prepare starts a new playback: no element holds the old file unless
      // its plan is still live, so let YouTube's current answer choose again.
      const cached = plans.get(videoId);
      if (!cached || cached.expiresAt <= now()) pins.delete(videoId);
      try { await planFor(videoId); } catch (error) { throw asOnlineError(error); }
      return { preview: false };
    },
    async dispose() {
      deps.sandbox.destroy();
      plans.clear();
      planning.clear();
      pins.clear();
      lists.clear();
      guestSession.reset();
      playerSession.reset();
      webSession.reset();
    }
  };
}

/** Anything thrown below becomes an OnlineError with a stable code; the message is for the (redacted) log. */
function asOnlineError(error: unknown): OnlineError {
  if (error instanceof OnlineError) return error;
  const message = String((error as Error | null)?.message ?? error);
  if (isNetworkFailure(error)) return new OnlineError("NETWORK", message);
  if (/status code 429\b/.test(message)) return new OnlineError("RATE_LIMITED", message);
  return new OnlineError("UPSTREAM", message);
}
