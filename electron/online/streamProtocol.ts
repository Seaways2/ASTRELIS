import net from "node:net";
import type { NativeHttpResponse, NativeStreamOptions } from "../nativeHttpStream";
import { onlineErrorCode, type OnlineProvider, type ResolvedStream } from "./OnlineProvider";
import { redactOnlineCredentials } from "./redact";

export const ONLINE_STREAM_SCHEME = "auralis-online";
/** The 2.18 scheme; kept so tracks already queued in a running session keep playing. */
export const LEGACY_NETEASE_STREAM_SCHEME = "auralis-netease";

export interface OnlineStreamTarget { provider: string; id: string }

/**
 * auralis-online://<provider>/<encodeURIComponent(id)>: the provider is the
 * host, the id the only path segment. No query, no fragment: cookies and CDN
 * signatures can never be part of this URL.
 */
export const createOnlineStreamUrl = (provider: string, id: string) => `${ONLINE_STREAM_SCHEME}://${provider}/${encodeURIComponent(id)}`;

const singleSegment = (parsed: URL) => {
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length !== 1) return null;
  try { return decodeURIComponent(segments[0]) || null; } catch { return null; }
};

export function parseOnlineStreamUrl(url: string): OnlineStreamTarget | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== `${ONLINE_STREAM_SCHEME}:` || parsed.search || parsed.hash || parsed.username || parsed.password || parsed.port) return null;
  const provider = parsed.hostname.toLowerCase();
  const id = singleSegment(parsed);
  return provider && id ? { provider, id } : null;
}

/** auralis-netease://stream/<id> → the same NetEase target. */
export function parseLegacyNeteaseStreamUrl(url: string): OnlineStreamTarget | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== `${LEGACY_NETEASE_STREAM_SCHEME}:` || parsed.hostname !== "stream" || parsed.search || parsed.hash) return null;
  const id = singleSegment(parsed);
  return id ? { provider: "netease", id } : null;
}

const RANGE = /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/i;
/** openStream providers serve one range at a time; a multi-range request gets the whole file (200), as servers may answer. */
const SINGLE_RANGE = /^bytes=(?:\d+-\d*|-\d+)$/i;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36";

/**
 * What goes upstream: the renderer's byte range (seeking needs nothing else)
 * and the headers the provider asked for, built from scratch. The renderer's
 * Origin, Referer and Cookie are never forwarded: some CDN nodes reject them,
 * and they are not the CDN's business.
 */
export function upstreamStreamHeaders(requestHeaders: Headers, providerHeaders: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { Accept: "audio/*,*/*;q=0.8", "User-Agent": BROWSER_UA };
  for (const [name, value] of Object.entries(providerHeaders)) {
    if (typeof value === "string" && !/[\r\n]/.test(value) && name.toLowerCase() !== "range") headers[name] = value;
  }
  const range = requestHeaders.get("range")?.trim();
  if (range && RANGE.test(range)) headers.Range = range;
  return headers;
}

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range"
};
const refuse = (status: number, text: string) =>
  new Response(text, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });

export interface OnlineStreamDeps {
  /** The provider for a stream request, or undefined when it is unknown, disabled or not a stream source. */
  streamProvider(provider: string): OnlineProvider | undefined;
  cache: { get(provider: string, id: string): Promise<ResolvedStream>; invalidate(provider: string, id: string): void };
  fetchStream(url: string, method: "GET" | "HEAD", headers: Record<string, string>, options: NativeStreamOptions): Promise<NativeHttpResponse>;
  writeLog(level: string, message: string): void;
}

const isPrivateIpv4 = (ip: string) => {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127);
};

/**
 * Loopback, private, link-local, carrier-grade NAT, multicast/reserved and
 * local-only names. `host` is URL.hostname, so IPv6 arrives in brackets and
 * IPv4 already normalized (http://2130706433/ is 127.0.0.1). A public name
 * that resolves to a private address is not caught here.
 */
export function isLocalNetworkHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  if (!name || name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local")) return true;
  const version = net.isIP(name);
  if (version === 4) return isPrivateIpv4(name);
  if (version !== 6) return false;
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(name);
  if (mapped) {
    if (mapped[1]) return isPrivateIpv4(mapped[1]);
    const high = parseInt(mapped[2], 16), low = parseInt(mapped[3], 16);
    return isPrivateIpv4([high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  // ::, ::1 and the deprecated IPv4-compatible ::a.b.c.d; fc00::/7; fe80::/10; multicast ff00::/8.
  return /^::([0-9a-f]{1,4}(:[0-9a-f]{1,4})?)?$/.test(name) || /^f[cd][0-9a-f]{2}:/.test(name)
    || /^fe[89ab][0-9a-f]:/.test(name) || /^ff[0-9a-f]{2}:/.test(name);
}

/** A CDN answer that means "this signed URL is no longer good": resolve once more. */
const STALE_URL_STATUS = new Set([403, 404, 410]);
/** How long a host whose primary address failed while its fallback worked is fetched by the fallback directly. */
const FALLBACK_PREFERRED_MS = 30 * 60_000;

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ""; } };

/** What an upstream fetch answered, and the resolved stream it came from (main process only). */
export interface OnlineUpstreamAnswer { answer: NativeHttpResponse; stream: ResolvedStream }

/**
 * Fetches a resolveStream provider's audio from its CDN: the cached signed
 * URL, the host policy (never this machine or the LAN; the provider's list,
 * or log-only for a provider still learning its CDNs), the provider's headers
 * plus the caller's byte range, the plain-http fallback address, and one more
 * resolve after a stale-URL answer (403/404/410). Shared by the stream
 * protocol and anything else in main that needs the same bytes.
 * Logs carry provider, id, status and host: never a URL or query.
 */
export function createOnlineUpstreamFetch(deps: Pick<OnlineStreamDeps, "cache" | "fetchStream" | "writeLog">) {
  const reportedHosts = new Set<string>();
  // provider + primary host → until when its fallback address is used first.
  const fallbackFirst = new Map<string, number>();
  return async (provider: OnlineProvider, id: string, method: "GET" | "HEAD", requestHeaders: Headers, label = `${provider.id}/${id}`): Promise<OnlineUpstreamAnswer> => {
    const allowHost = (host: string, protocol: string) => {
      // Whatever the policy, the proxy never reaches this machine or the LAN:
      // a stream URL or CDN redirect must not turn it into a way to read
      // local services.
      if (isLocalNetworkHost(host)) return false;
      // A provider without an allow-list has nothing listed (fail closed).
      const listed = protocol === "https:" && provider.allowStreamHost?.(host) === true;
      if (listed) return true;
      if (provider.streamHostPolicy !== "log") return false;
      // Not blocked yet: the CDN list for this provider is still being learned
      // from these lines. Plain HTTP also lands here on purpose: NetEase's
      // song_url often answers with http:// CDN URLs, which 2.18 played too.
      const key = `${provider.id}\u0000${protocol}${host}`;
      if (!reportedHosts.has(key)) {
        reportedHosts.add(key);
        deps.writeLog("SECURITY", `Online stream ${label}: unlisted CDN host ${host} (${protocol.replace(":", "")}) allowed while the list is log-only`);
      }
      return true;
    };
    /**
     * The resolved address; when it cannot be fetched at all (no connection,
     * no TLS) or answers an error and the provider gave a fallback, the
     * fallback once. A host whose fallback worked is fetched that way first
     * for a while, so every seek does not wait for the failing address again.
     */
    const fetchResolved = async (stream: ResolvedStream, headers: Record<string, string>) => {
      const fallback = stream.fallbackUrl;
      if (!fallback) return deps.fetchStream(stream.url, method, headers, { allowHost });
      const key = `${provider.id}\u0000${hostOf(stream.url)}`;
      const until = fallbackFirst.get(key);
      if (until !== undefined && until > Date.now()) return deps.fetchStream(fallback, method, headers, { allowHost });
      if (until !== undefined) fallbackFirst.delete(key);
      let reason: string;
      try {
        const answer = await deps.fetchStream(stream.url, method, headers, { allowHost });
        if (answer.status < 400) return answer;
        void answer.body.cancel().catch(() => undefined);
        reason = `HTTP ${answer.status}`;
      } catch (error) {
        // A host the policy refused is refused for the fallback too.
        if ((error as { code?: unknown } | null)?.code === "STREAM_HOST_REFUSED") throw error;
        reason = String((error as { code?: unknown } | null)?.code ?? "no connection");
      }
      deps.writeLog("INFO", `Online stream ${label}: ${hostOf(stream.url)} failed (${reason}); trying the fallback address`);
      const answer = await deps.fetchStream(fallback, method, headers, { allowHost });
      if (answer.status < 400) {
        fallbackFirst.delete(key);
        fallbackFirst.set(key, Date.now() + FALLBACK_PREFERRED_MS);
        while (fallbackFirst.size > 64) fallbackFirst.delete(fallbackFirst.keys().next().value as string);
      }
      return answer;
    };
    let upstream: NativeHttpResponse | undefined;
    let resolved: ResolvedStream | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const stream = resolved = await deps.cache.get(provider.id, id);
      upstream = await fetchResolved(stream, upstreamStreamHeaders(requestHeaders, stream.headers));
      if (attempt === 0 && STALE_URL_STATUS.has(upstream.status)) {
        deps.writeLog("INFO", `Online stream ${label}: ${upstream.status} via ${upstream.host}; resolving again`);
        void upstream.body.cancel().catch(() => undefined);
        deps.cache.invalidate(provider.id, id);
        continue;
      }
      break;
    }
    return { answer: upstream!, stream: resolved! };
  };
}

/**
 * The one handler behind auralis-online:// and the legacy auralis-netease://.
 * Logs carry provider, id, status, CDN host and range: never a URL or query.
 */
export function createOnlineStreamHandler(deps: OnlineStreamDeps) {
  const fetchUpstream = createOnlineUpstreamFetch(deps);
  const failed =(label: string, error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code === "STREAM_HOST_REFUSED" ? "STREAM_HOST_REFUSED" : onlineErrorCode(error);
    const detail = error instanceof Error ? error.message : String(error);
    deps.writeLog("ERROR", redactOnlineCredentials(`Online stream ${label} failed (${code}): ${detail}`));
    return refuse(502, code);
  };
  /**
   * A provider that answers the media element itself (openStream): only the
   * validated single byte range goes in; its status (200/206/416) and headers
   * come back with CORS added and cookies removed, like a proxied CDN answer.
   */
  const openedStream = async (provider: OnlineProvider, id: string, request: Request, label: string) => {
    const rawRange = request.headers.get("range")?.trim() ?? null;
    const range = rawRange && SINGLE_RANGE.test(rawRange) ? rawRange : null;
    const method = request.method === "HEAD" ? "HEAD" : "GET";
    try {
      const answer = await provider.openStream!(id, { method, range });
      const headers = new Headers(answer.headers);
      for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
      headers.set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, Content-Type");
      headers.delete("set-cookie");
      if (!headers.has("Accept-Ranges") && answer.status !== 416) headers.set("Accept-Ranges", "bytes");
      deps.writeLog(answer.status >= 200 && answer.status < 400 ? "INFO" : "ERROR",
        `Online stream ${label}: ${answer.status} ${headers.get("content-type") || "unknown"}${answer.host ? ` via ${answer.host}` : ""}${range ? ` ${range}` : ""}`);
      if (method === "HEAD" && answer.body) void answer.body.cancel().catch(() => undefined);
      return new Response(method === "HEAD" ? null : answer.body, { status: answer.status, statusText: answer.statusText, headers });
    } catch (error) {
      return failed(label, error);
    }
  };
  return async (request: Request, target: OnlineStreamTarget | null): Promise<Response> => {
    const provider = target ? deps.streamProvider(target.provider) : undefined;
    if (!target || !provider || provider.capabilities.playback !== "stream" || (!provider.resolveStream && !provider.openStream) || !provider.isValidMediaId(target.id))
      return refuse(400, "Invalid online track");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "Method not allowed");
    const label = `${provider.id}/${target.id}`;
    if (provider.openStream) return openedStream(provider, target.id, request, label);
    const range = request.headers.get("range");
    const method = request.method === "HEAD" ? "HEAD" : "GET";
    try {
      const { answer } = await fetchUpstream(provider, target.id, method, request.headers, label);
      const responseHeaders = new Headers(answer.headers);
      responseHeaders.set("Access-Control-Allow-Origin", "*");
      responseHeaders.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      responseHeaders.set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Length, Content-Range, Content-Type");
      // The CDN's cookies are not the renderer's business either.
      responseHeaders.delete("set-cookie");
      if (!responseHeaders.has("Accept-Ranges")) responseHeaders.set("Accept-Ranges", "bytes");
      const contentType = answer.headers.get("content-type") || "unknown";
      deps.writeLog(answer.status >= 200 && answer.status < 400 ? "INFO" : "ERROR",
        `Online stream ${label}: ${answer.status} ${contentType} via ${answer.host}${range ? ` ${range}` : ""}`);
      if (method === "HEAD") void answer.body.cancel().catch(() => undefined);
      return new Response(method === "HEAD" ? null : answer.body, { status: answer.status, statusText: answer.statusText, headers: responseHeaders });
    } catch (error) {
      return failed(label, error);
    }
  };
}
