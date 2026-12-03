import path from "node:path";

/** One KuGouMusicApi module: `api.search(params)` etc. Rejects with `{ status, body, cookie }` answers. */
export type KugouModule = (params: Record<string, unknown>) => Promise<unknown>;
export type KugouApi = Record<string, KugouModule | undefined>;

const inertDotenv = { config: () => ({ parsed: {} }), configDotenv: () => ({ parsed: {} }), parse: () => ({}), populate: () => ({}) };

/**
 * KuGouMusicApi's server.js (loaded by its library entry too) runs
 * dotenv.config() on `<cwd>/.env`. The working directory is the folder of a
 * media file double-clicked in Explorer, so a .env there could set
 * KUGOU_API_PROXY (all KuGou requests, token included, through someone's
 * proxy), PORT or platform. The app configures the package in code only:
 * its dotenv is swapped for an inert module before it loads, as for NetEase.
 */
export function disableKugouDotenv(packageMain: string) {
  let dotenvPath: string;
  try { dotenvPath = require.resolve("dotenv", { paths: [path.dirname(packageMain)] }); }
  catch { return; }
  require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: inertDotenv, children: [], paths: [] } as unknown as NodeJS.Module;
}

/** How long one KuGou request may take; the package itself sets no timeout (axios waits forever). */
export const KUGOU_REQUEST_TIMEOUT_MS = 10_000;
const KUGOU_MAX_ANSWER_BYTES = 16 * 1024 * 1024;

/**
 * The two modules the source uses that the package sends over plain http,
 * each with the session token in the query (and song_url_new with the VIP
 * token in the body). KuGou's own https gateway takes both: song_url_new is
 * already routed through it (x-router tracker.kugou.com), and the package's
 * other login modules reach login.user.kugou.com through it with an x-router
 * header. login.user.kugou.com itself has no valid certificate for https.
 */
const HTTPS_UPGRADES: Record<string, { baseURL: string; router?: string }> = {
  "http://gateway.kugou.com": { baseURL: "https://gateway.kugou.com" },
  "http://login.user.kugou.com": { baseURL: "https://gateway.kugou.com", router: "login.user.kugou.com" }
};

type AxiosRequestConfigLike = {
  baseURL?: string; url?: string; timeout?: number; maxContentLength?: number; maxBodyLength?: number;
  headers?: Record<string, unknown> & { set?: (name: string, value: string) => unknown };
};
type AxiosLike = { interceptors: { request: { use: (onFulfilled: (config: AxiosRequestConfigLike) => AxiosRequestConfigLike) => unknown } } };

const kugouHost = (config: AxiosRequestConfigLike) => {
  try { return new URL(config.url ?? "", config.baseURL || undefined).hostname; }
  catch { return ""; }
};

/**
 * Applied to every request the package sends (its axios may be shared with
 * NetEase's package, so only KuGou hosts are touched): a timeout and an
 * answer-size cap, and the plain-http routes moved to https.
 */
export function hardenKugouRequest(config: AxiosRequestConfigLike): AxiosRequestConfigLike {
  if (!/(^|\.)kugou\.com$/i.test(kugouHost(config))) return config;
  const upgrade = HTTPS_UPGRADES[String(config.baseURL ?? "").replace(/\/+$/, "").toLowerCase()];
  if (upgrade) {
    config.baseURL = upgrade.baseURL;
    if (upgrade.router) {
      config.headers ??= {};
      if (typeof config.headers.set === "function") config.headers.set("x-router", upgrade.router);
      else config.headers["x-router"] = upgrade.router;
    }
  }
  if (!config.timeout) config.timeout = KUGOU_REQUEST_TIMEOUT_MS;
  config.maxContentLength = KUGOU_MAX_ANSWER_BYTES;
  config.maxBodyLength = KUGOU_MAX_ANSWER_BYTES;
  return config;
}

function hardenKugouAxios(packageMain: string) {
  const axiosPath = require.resolve("axios", { paths: [path.dirname(packageMain)] });
  // Without this the token would go out over http and a stalled request would hang the source: refuse to load.
  const axios = require(axiosPath) as AxiosLike & { default?: AxiosLike };
  const instance = typeof axios.interceptors?.request?.use === "function" ? axios : axios.default;
  if (!instance || typeof instance.interceptors?.request?.use !== "function") throw new Error("KuGouMusicApi's axios has no request interceptors");
  instance.interceptors.request.use(hardenKugouRequest);
}

let loaded: KugouApi | undefined;

/**
 * Loads KuGouMusicApi on first use (about 240 module files; never on the
 * startup path). Its library entry requires every module/*.js and exports
 * one function per file; the package's Express server entry is never
 * called, so no local port exists.
 *
 * The package reads process.env.platform: util/index.js once when it loads,
 * the request code on every call. "lite" is the KuGou concept client, the
 * one its QR login and VIP renewal (login_token) are written for, as in
 * folia-major. It stays set for the whole run. On Windows environment names
 * are case-insensitive, so this is PLATFORM too, which child processes
 * inherit; nothing the app starts reads it.
 */
export function loadKugouApi(): KugouApi {
  if (loaded) return loaded;
  const packageMain = require.resolve("kugoumusicapi");
  disableKugouDotenv(packageMain);
  hardenKugouAxios(packageMain);
  process.env.platform = "lite";
  loaded = require(packageMain) as KugouApi;
  return loaded;
}
