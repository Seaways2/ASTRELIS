/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/webSignIn.cjs (guardAccountHeaders) and sources/ytm/main/index.ts
 * (turning youtubei.js's Request into an address and init).
 *
 * Where the YouTube Music stream source may connect, kept in two separate
 * lists: API requests (youtubei.js, BotGuard) go to YouTube and Google only;
 * audio goes to googlevideo.com only. Neither list ever reaches this machine
 * or the LAN.
 */
import { isLocalNetworkHost } from "../streamProtocol";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const hostOf = (host: string) => host.trim().toLowerCase().replace(/\.$/, "");

/** The audio CDN: googlevideo.com and its nodes (rr3---sn-xxxx.googlevideo.com). */
export const isGoogleVideoHost = (host: string) => {
  const name = hostOf(host);
  return /(^|\.)googlevideo\.com$/.test(name) && !isLocalNetworkHost(name);
};

/**
 * youtubei.js asks www/music.youtube.com (InnerTube, sw.js_data, the player
 * script) and youtubei.googleapis.com; bgutils-js asks www.youtube.com/api/jnn
 * or jnn-pa.googleapis.com, and www.google.com for BotGuard's interpreter when
 * the challenge does not carry it inline. Exactly these hosts, not every
 * *.youtube.com / *.google.com name. googlevideo.com is not on this list on
 * purpose: the API fetch never downloads audio.
 */
const API_HOSTS: ReadonlySet<string> = new Set([
  "youtube.com", "www.youtube.com", "music.youtube.com", "m.youtube.com",
  "youtubei.googleapis.com", "jnn-pa.googleapis.com", "www.google.com"
]);
export const isYouTubeApiHost = (host: string) => API_HOSTS.has(hostOf(host));

/** The only origins that may receive the account's cookie (folia's ACCOUNT_ORIGINS). */
export const ACCOUNT_ORIGINS = Object.freeze(["https://www.youtube.com", "https://music.youtube.com"]);
const ACCOUNT_HEADERS = Object.freeze(["Cookie", "Authorization", "X-Goog-AuthUser", "X-Goog-PageId"]);

/** youtubei.js hands a Request or an address; the network layer takes an address and an init. */
async function toAddressAndInit(input: string | URL | Request, init: RequestInit = {}): Promise<{ url: string; init: RequestInit }> {
  if (typeof input === "string") return { url: input, init };
  if (input instanceof URL) return { url: input.href, init };
  const body = input.method === "GET" || input.method === "HEAD" ? undefined : await input.arrayBuffer();
  return {
    url: input.url,
    init: {
      method: input.method,
      headers: Object.fromEntries(input.headers),
      ...(body && body.byteLength > 0 ? { body } : {}),
      ...init
    }
  };
}

export class ApiHostRefusedError extends Error {
  readonly code = "NETWORK";
  constructor(readonly host: string) { super(`YouTube API host refused: ${host}`); }
}

/**
 * The fetch youtubei.js and bgutils-js are given: https to the API hosts only.
 * `raw` is the Electron session's fetch (system proxy, no cookie jar).
 *
 * Redirects are never followed. The host check above can only judge the first
 * address; a followed 3xx (captive portal, hostile proxy, a consent or
 * "sorry" page) could lead anywhere, http or the LAN included, and its body
 * would be parsed as InnerTube data or run as the player script. YouTube's
 * API endpoints answer directly, so a redirect is refused instead (both
 * youtubei.js and bgutils-js ask for "follow" by default, hence the override).
 */
export function createApiFetch(raw: (url: string, init: RequestInit) => Promise<Response>): FetchLike {
  return async (input, init) => {
    const request = await toAddressAndInit(input, init);
    let address: URL;
    try { address = new URL(request.url); } catch { throw new ApiHostRefusedError("(invalid address)"); }
    if (address.protocol !== "https:" || address.username || address.password || !isYouTubeApiHost(address.hostname))
      throw new ApiHostRefusedError(address.hostname || address.protocol);
    return raw(address.href, { ...request.init, redirect: "error" });
  };
}

/**
 * The fetch of the signed-in session. The account's headers leave only
 * towards YouTube's two hosts; towards any other address they are taken off.
 * A request that carries them is never followed through a redirect: the new
 * address would be chosen below this guard, where nobody judges it (folia
 * measured that Electron's fetch forwards Authorization on 'follow').
 */
export const guardAccountHeaders = (fetch: FetchLike): FetchLike => async (input, init = {}) => {
  const request = await toAddressAndInit(input, init);
  const address = new URL(request.url);
  const headers = new Headers(request.init.headers);
  if (ACCOUNT_ORIGINS.includes(address.origin)) {
    return fetch(request.url, ACCOUNT_HEADERS.some(name => headers.has(name)) ? { ...request.init, redirect: "error" } : request.init);
  }
  for (const name of ACCOUNT_HEADERS) headers.delete(name);
  return fetch(request.url, { ...request.init, headers });
};

/** Cookie names that make a YouTube sign-in, for building the account's Cookie header. */
export const YOUTUBE_ACCOUNT_COOKIE = /^(SAPISID|APISID|HSID|SID|SSID|LOGIN_INFO|PREF|__Secure-1PSID|__Secure-3PSID|__Secure-1PAPISID|__Secure-3PAPISID|__Secure-1PSIDTS|__Secure-3PSIDTS|__Secure-1PSIDCC|__Secure-3PSIDCC|SIDCC|VISITOR_INFO1_LIVE|VISITOR_PRIVACY_METADATA|YSC)$/;

/**
 * The Cookie header for youtube.com from the embedded tab's cookie jar. Only
 * names a sign-in needs, values without separators or line breaks. Built and
 * used in the main process only.
 */
export function accountCookieHeader(cookies: readonly { name: string; value: string }[]): string {
  const pairs: string[] = [];
  const seen = new Set<string>();
  for (const { name, value } of cookies) {
    if (seen.has(name) || !YOUTUBE_ACCOUNT_COOKIE.test(name) || typeof value !== "string" || !value || /[;\r\n]/.test(value)) continue;
    seen.add(name);
    pairs.push(`${name}=${value}`);
  }
  return seen.has("SAPISID") ? pairs.join("; ") : "";
}
