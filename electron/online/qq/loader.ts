import fs from "node:fs";
import path from "node:path";
import { OnlineError, type OnlineErrorCode } from "../OnlineProvider";

/**
 * The package's Web-standard entry (dist/src/serverless/index.js):
 * `handleRequest(request, env?, options?)` answers one route in this process.
 */
export type QqHandleRequest = (request: Request, env?: Record<string, string>, options?: Record<string, unknown>) => Promise<Response>;

/**
 * @yakult-green-tea/qq-music-api's package root (dist/src/app.js) starts a Koa
 * server on all interfaces as an import side effect, so only this subpath is
 * ever resolved. Its dependency graph has no Koa, ws, fs-backed config or
 * listen() (the package's own closure test checks that; ours replaces
 * net.Server.prototype.listen while it loads).
 */
export const QQ_SERVERLESS_ENTRY = "@yakult-green-tea/qq-music-api/serverless";

type LogSink = (level: string, message: string) => void;
let sink: LogSink | undefined;

type PackageLogger = Record<"debug" | "info" | "warn" | "error", (...args: unknown[]) => void>;
const EVENT_NAME = /^[A-Za-z0-9_.-]{1,80}$/;

/**
 * The package's logger (util/logger.js) prints a structure summary of every
 * service call to the console at "info" (lengths and codes, no values, as far
 * as 3.3.9 goes). The app keeps its own log: debug and info are dropped, and
 * a warning or error becomes one line with the event name only, so a future
 * version that logs more cannot carry a value into the app's log file. The
 * object is shared by every module of the package, which reads
 * `logger.info` at call time.
 */
function quietPackageLogger(entry: string) {
  const file = path.join(path.dirname(entry), "..", "util", "logger.js");
  const logger = (require.cache[file]?.exports as { logger?: PackageLogger } | undefined)?.logger;
  if (!logger || typeof logger.info !== "function") return false;
  const forward = (level: string) => (event: unknown) => {
    if (typeof event === "string" && EVENT_NAME.test(event)) sink?.(level, `QQ Music library: ${event}`);
  };
  logger.debug = () => undefined;
  logger.info = () => undefined;
  logger.warn = forward("INFO");
  logger.error = forward("WARN");
  return true;
}

let loaded: QqHandleRequest | undefined;

/**
 * Loads the serverless entry on first use (never on the startup path). The
 * package reads no environment variable from this entry except its logger's
 * LOG_LEVEL / NODE_ENV once; configuration (the session secret) travels in
 * the `env` argument of each call, never through process.env.
 */
export function loadQqApi(log?: LogSink): QqHandleRequest {
  if (log) sink = log;
  if (loaded) return loaded;
  const entry = require.resolve(QQ_SERVERLESS_ENTRY);
  // The exports map must lead into the serverless folder, not to the package root.
  if (!/[\\/]dist[\\/]src[\\/]serverless[\\/]index\.js$/.test(entry) || !fs.existsSync(entry)) throw new Error("the QQ Music library's serverless entry is not where it was");
  const api = require(entry) as { handleRequest?: unknown };
  if (typeof api.handleRequest !== "function") throw new Error("the QQ Music library has no handleRequest");
  quietPackageLogger(entry);
  loaded = api.handleRequest as QqHandleRequest;
  return loaded;
}

/** One answer may not be larger than this (playlists of 1000 songs are a few MB). */
export const QQ_MAX_ANSWER_BYTES = 16 * 1024 * 1024;
/** How long one route may take; a WeChat QR check long-polls for up to 15 s and gets its own. */
export const QQ_REQUEST_TIMEOUT_MS = 15_000;

export interface QqCall {
  /** A route of the package, e.g. "/search" or "/getMusicPlay/<songmid>". */
  path: string;
  query?: Record<string, string | number | undefined>;
  method?: "GET" | "POST";
  /** The sealed session token; sent in the x-qq-session header, never in the address. */
  token?: string;
  /** QQ_SESSION_SECRET for this call only. */
  secret?: string;
  timeoutMs?: number;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const integer = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;

// The package's error keys (protocol/errors.js, protocol/loginHints.js) that mean something here.
const RATE_KEYS = new Set(["upstream.rate-limited", "login.rate-limited", "auth.rate-limited"]);
const DEVICE_KEYS = new Set(["auth.device-limit", "login.device-limit"]);
// QQ's own codes: 20279 is "this account has reached its login device limit", 104604 too many logins.
const DEVICE_LIMIT_CODE = 20279;
const RATE_LIMIT_CODE = 104604;

/**
 * A failed answer of the package as the renderer may see it. New routes
 * answer `{ code, kind, errorKey, upstreamCode?, ... }`; legacy ones
 * `{ error: "<phase> failed (HTTP …, code=…)" }` (util/safeError.js, fixed
 * templates only); QR routes `{ code, message, failureHint?, upstreamCode? }`.
 * Only the route, status, error key and number go into the message.
 */
export function qqFailure(route: string, status: number, raw: unknown): OnlineError {
  const body = record(raw);
  const hint = record(body.failureHint);
  const key = [body.errorKey, hint.key].find((value): value is string => typeof value === "string" && /^[a-z0-9.-]{1,60}$/.test(value)) ?? "";
  const legacy = typeof body.error === "string" ? /code=(\d{1,9})/.exec(body.error)?.[1] : undefined;
  const upstreamCode = integer(body.upstreamCode) ?? integer(record(body.primaryFailure).upstreamCode) ?? (legacy ? Number(legacy) : undefined);
  const detail = `QQ ${route}: HTTP ${status}${key ? ` ${key}` : ""}${upstreamCode !== undefined ? ` code=${upstreamCode}` : ""}`;
  const kind: OnlineErrorCode = status === 401 ? "LOGIN_REQUIRED"
    : DEVICE_KEYS.has(key) || upstreamCode === DEVICE_LIMIT_CODE ? "DEVICE_VERIFY"
      : status === 429 || RATE_KEYS.has(key) || upstreamCode === RATE_LIMIT_CODE ? "RATE_LIMITED"
        : status === 400 ? "INVALID_INPUT"
          // No session secret, or a route this runtime does not serve.
          : status === 501 ? "UNSUPPORTED"
            : body.kind === "network" || key.startsWith("network.") ? "NETWORK"
              : "UPSTREAM";
  return new OnlineError(kind, detail);
}

/**
 * One in-process request to the package: a synthetic https://qq.invalid
 * address (nothing resolves it; handleRequest only parses it), the session
 * secret in `env`, a timeout and a size cap, and failures as OnlineError.
 * Answers the JSON body of a 2xx answer.
 */
export async function callQq(handle: QqHandleRequest, call: QqCall): Promise<Record<string, unknown>> {
  const url = new URL(call.path, "https://qq.invalid");
  if (url.origin !== "https://qq.invalid" || url.pathname !== call.path) throw new OnlineError("INVALID_INPUT", "invalid QQ route");
  for (const [name, value] of Object.entries(call.query ?? {})) if (value !== undefined) url.searchParams.set(name, String(value));
  const headers: Record<string, string> = {};
  if (call.token) headers["x-qq-session"] = call.token;
  const env: Record<string, string> = call.secret ? { QQ_SESSION_SECRET: call.secret } : {};
  const controller = new AbortController();
  const timeoutMs = call.timeoutMs ?? QQ_REQUEST_TIMEOUT_MS;
  let timer: NodeJS.Timeout | undefined;
  const route = call.path.replace(/\/[0-9A-Za-z]{10,}$/, "/…");
  try {
    const response = await Promise.race([
      handle(new Request(url, { method: call.method ?? "GET", headers, signal: controller.signal }), env),
      // The package passes the signal on to only some of its upstream requests: the race is what bounds the call.
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new OnlineError("NETWORK", `QQ ${route} timed out`)); }, timeoutMs);
      })
    ]);
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > QQ_MAX_ANSWER_BYTES) throw new OnlineError("UPSTREAM", `QQ ${route}: answer too large`);
    const text = await response.text();
    if (text.length > QQ_MAX_ANSWER_BYTES) throw new OnlineError("UPSTREAM", `QQ ${route}: answer too large`);
    let body: unknown;
    try { body = JSON.parse(text); }
    catch { throw new OnlineError("UPSTREAM", `QQ ${route}: HTTP ${response.status}, not JSON`); }
    if (response.status < 200 || response.status >= 300) throw qqFailure(route, response.status, body);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new OnlineError("UPSTREAM", `QQ ${route}: not an object`);
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof OnlineError) throw error;
    throw new OnlineError("UPSTREAM", `QQ ${route}: ${error instanceof Error ? error.name : "failed"}`);
  } finally { clearTimeout(timer); }
}
