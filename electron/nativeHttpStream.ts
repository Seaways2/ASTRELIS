import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";

export interface NativeHttpResponse {
  status: number;
  statusText: string;
  headers: Headers;
  body: ReadableStream<Uint8Array>;
  /** The host that finally answered, after redirects (for logs: never the full URL). */
  host: string;
}

export interface NativeStreamOptions {
  /**
   * Checked before the first request and before following every redirect, so a
   * CDN cannot bounce the stream to a host the provider does not use.
   */
  allowHost?(host: string, protocol: string): boolean;
}

/** A refused host; the caller decides how to report it. */
export class StreamHostRefusedError extends Error {
  readonly code = "STREAM_HOST_REFUSED";
  constructor(readonly host: string) { super(`Stream host refused: ${host}`); }
}

export function fetchNativeStream(url: string, method: "GET" | "HEAD", headers: Record<string, string>, options: NativeStreamOptions = {}, redirects = 0): Promise<NativeHttpResponse> {
  return new Promise((resolve, reject) => {
    let target: URL;
    try { target = new URL(url); }
    catch { reject(new Error("Invalid stream URL")); return; }
    const client = target.protocol === "https:" ? https : target.protocol === "http:" ? http : null;
    if (!client) { reject(new Error(`Unsupported stream protocol: ${target.protocol}`)); return; }
    if (options.allowHost && !options.allowHost(target.hostname, target.protocol)) { reject(new StreamHostRefusedError(target.hostname)); return; }
    const request = client.request(target, { method, headers }, response => {
      const status = response.statusCode || 502;
      const location = response.headers.location;
      if (location && [301, 302, 303, 307, 308].includes(status)) {
        response.resume();
        if (redirects >= 5) { reject(new Error("Stream redirected too many times")); return; }
        let next: string;
        try { next = new URL(location, target).toString(); }
        catch { reject(new Error("Invalid stream redirect")); return; }
        void fetchNativeStream(next, method, headers, options, redirects + 1).then(resolve, reject);
        return;
      }
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (Array.isArray(value)) value.forEach(item => responseHeaders.append(name, item));
        else if (value !== undefined) responseHeaders.set(name, String(value));
      }
      resolve({
        status,
        statusText: response.statusMessage || "",
        headers: responseHeaders,
        body: Readable.toWeb(response) as ReadableStream<Uint8Array>,
        host: target.hostname
      });
    });
    request.setTimeout(20_000, () => request.destroy(new Error("Stream request timed out")));
    request.once("error", reject);
    request.end();
  });
}
