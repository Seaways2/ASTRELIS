/**
 * ONLINE-RACK-DEMO (online music in the rack; how it fits together: README.md in this folder).
 *
 * Downloads a whole online track into a local file through the same paths
 * the auralis-online:// protocol uses, never a copy of them:
 * - a provider that opens its streams itself (YouTube direct) answers
 *   openStream(id, { GET, no range }), after prepareStream planned it;
 * - every other provider goes through createOnlineUpstreamFetch: the cached
 *   signed URL, the CDN host policy, the provider's headers, the https→http
 *   fallback address and the stale-URL re-resolve.
 * Logs carry provider, id, sizes and the CDN host: never a URL.
 */
import fs from "node:fs";
import type { NativeHttpResponse } from "../../nativeHttpStream";
import { OnlineError, type OnlineProvider, type OnlineProviderId } from "../OnlineProvider";
import type { OnlineUpstreamAnswer } from "../streamProtocol";

export const ONLINE_RACK_DEMO_MAX_BYTES = 400 * 1024 * 1024;
export const ONLINE_RACK_DEMO_TIMEOUT_MS = 180_000;

export interface OnlineRackDemoDownloadDeps {
  /** registry.streamProvider: enabled stream providers only. */
  streamProvider(provider: string): OnlineProvider | undefined;
  /** registry.prepareStream: plans an openStream provider's track (and reports a trial clip). */
  prepareStream(provider: OnlineProviderId, id: string): Promise<{ preview: boolean }>;
  /** createOnlineUpstreamFetch(...) built on the stream URL cache and fetchNativeStream. */
  fetchUpstream(provider: OnlineProvider, id: string, method: "GET" | "HEAD", requestHeaders: Headers, label?: string): Promise<OnlineUpstreamAnswer>;
  writeLog(level: string, message: string): void;
  maxBytes?: number;
  timeoutMs?: number;
}

const cancel = (body: ReadableStream<Uint8Array> | null | undefined) => { void body?.cancel().catch(() => undefined); };

const cancelled = () => new OnlineError("NETWORK", "download cancelled");

/**
 * Settles with `work`, or rejects at the deadline or when `signal` aborts,
 * whichever comes first.
 */
const raceStop = <T>(work: Promise<T>, deadline: number, signal: AbortSignal | undefined, onStop?: () => void): Promise<T> => {
  let timer: NodeJS.Timeout | undefined, onAbort: (() => void) | undefined;
  return Promise.race([work, new Promise<never>((_, reject) => {
    const stop = (error: OnlineError) => { onStop?.(); reject(error); };
    timer = setTimeout(() => stop(new OnlineError("NETWORK", "download timed out")), Math.max(0, deadline - Date.now()));
    if (signal?.aborted) stop(cancelled());
    else if (signal) signal.addEventListener("abort", onAbort = () => stop(cancelled()), { once: true });
  })]).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  });
};

/** Writes `body` to a new file, refusing more than maxBytes and stopping at the deadline or when `signal` aborts. */
export async function writeDownload(body: ReadableStream<Uint8Array>, destination: string, maxBytes: number, deadline: number, signal?: AbortSignal): Promise<number> {
  const handle = await fs.promises.open(destination, "wx");
  const reader = body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw cancelled();
      if (deadline - Date.now() <= 0) throw new OnlineError("NETWORK", "download timed out");
      const next = await raceStop(reader.read(), deadline, signal);
      if (next.done) break;
      if (!next.value?.byteLength) continue;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) throw new OnlineError("UPSTREAM", `larger than ${maxBytes} bytes`);
      await handle.write(next.value);
    }
    if (!bytes) throw new OnlineError("UPSTREAM", "empty download");
    return bytes;
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    await handle.close();
  }
}

/**
 * `work`, or a stop at the deadline or on `signal`; an answer that arrives
 * after the stop is discarded (its body cancelled).
 */
const withDeadline = <T>(work: Promise<T>, deadline: number, signal: AbortSignal | undefined, discard?: (late: T) => void): Promise<T> => {
  let stopped = false;
  work.then(late => { if (stopped) discard?.(late); }, () => undefined);
  return raceStop(work, deadline, signal, () => { stopped = true; });
};

/** A whole-file answer: 200, or a 206 that starts at byte 0 (some CDNs answer that way). */
const wholeFile = (status: number, contentRange: string | null) =>
  status === 200 || (status === 206 && /^bytes 0-/.test(contentRange ?? ""));

export async function downloadOnlineTrack(deps: OnlineRackDemoDownloadDeps, providerId: string, id: string, destination: string, signal?: AbortSignal): Promise<{ preview: boolean; bytes: number }> {
  const provider = deps.streamProvider(providerId);
  if (!provider || provider.capabilities.playback !== "stream" || (!provider.resolveStream && !provider.openStream))
    throw new OnlineError("UNSUPPORTED", `${providerId} is not an enabled stream source`);
  if (!provider.isValidMediaId(id)) throw new OnlineError("INVALID_INPUT", "invalid media id");
  if (signal?.aborted) throw cancelled();
  const maxBytes = deps.maxBytes ?? ONLINE_RACK_DEMO_MAX_BYTES;
  const deadline = Date.now() + (deps.timeoutMs ?? ONLINE_RACK_DEMO_TIMEOUT_MS);
  const label = `${provider.id}/${id}`;
  let preview: boolean;
  let status: number, contentRange: string | null, contentLength: string | null, contentType: string | null, host: string | undefined;
  let body: ReadableStream<Uint8Array> | null;
  if (provider.openStream) {
    ({ preview } = await withDeadline(deps.prepareStream(provider.id, id), deadline, signal));
    const answer = await withDeadline(provider.openStream(id, { method: "GET", range: null }), deadline, signal, late => cancel(late.body));
    const headers = new Headers(answer.headers);
    ({ status, body, host } = answer);
    contentRange = headers.get("content-range"); contentLength = headers.get("content-length"); contentType = headers.get("content-type");
  } else {
    const fetched = await withDeadline(deps.fetchUpstream(provider, id, "GET", new Headers(), label), deadline, signal, late => cancel(late.answer.body));
    const answer: NativeHttpResponse = fetched.answer;
    preview = fetched.stream.preview;
    ({ status, body, host } = answer);
    contentRange = answer.headers.get("content-range"); contentLength = answer.headers.get("content-length"); contentType = answer.headers.get("content-type");
  }
  if (!body || !wholeFile(status, contentRange)) {
    cancel(body);
    throw new OnlineError(status === 429 ? "RATE_LIMITED" : "UPSTREAM", `answered ${status}${host ? ` via ${host}` : ""}`);
  }
  if (Number(contentLength) > maxBytes) {
    cancel(body);
    throw new OnlineError("UPSTREAM", `larger than ${maxBytes} bytes`);
  }
  const bytes = await writeDownload(body, destination, maxBytes, deadline, signal);
  deps.writeLog("INFO", `Online rack demo ${label}: downloaded ${bytes} bytes ${contentType || "unknown"}${host ? ` via ${host}` : ""}${preview ? " (preview)" : ""}`);
  return { preview, bytes };
}
