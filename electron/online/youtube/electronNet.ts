/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/sandbox.cjs (the sandbox session's local answers, dead
 * proxy and refused permissions).
 *
 * The parts of electronHost.ts that carry its security rules, kept apart so
 * they take Electron's objects as arguments and the tests can drive them with
 * fakes: the audio fetch that checks every redirect hop, and the one-time
 * lock-down of the sandbox page's session. Only types are imported from
 * "electron", so loading this file needs no Electron runtime.
 */
import { Readable } from "node:stream";
import type { ClientRequest, ClientRequestConstructorOptions, Session } from "electron";
import { StreamHostRefusedError, type NativeHttpResponse, type NativeStreamOptions } from "../../nativeHttpStream";

/** The sandbox page claims YouTube's origin (BotGuard checks it) but is answered locally. */
export const SANDBOX_ORIGIN = "https://www.youtube.com/";
const BLANK_PAGE = "<!DOCTYPE html><html lang=\"en\"><head><title></title></head><body></body></html>";
/** Anything that escapes the local answers (WebSocket, WebRTC) goes to a proxy that does not exist. */
export const DEAD_PROXY = Object.freeze({ proxyRules: "socks5://127.0.0.1:1", proxyBypassRules: "<-loopback>" });
export const STREAM_REQUEST_LIMIT_MS = 20_000;
export const MAX_STREAM_REDIRECTS = 5;

/** Electron's net.request; injected so a test can answer with redirects of its choosing. */
export type MakeRequest = (options: ClientRequestConstructorOptions) => ClientRequest;

/**
 * A request to the audio CDN through Chromium's network stack (system proxy,
 * like the embedded tab), with the host checked before the first request and
 * before every redirect is followed. Same shape as nativeHttpStream.ts.
 */
export function createElectronStreamFetch(makeRequest: MakeRequest, networkSession: () => Session, limitMs = STREAM_REQUEST_LIMIT_MS) {
  return (url: string, method: "GET" | "HEAD", headers: Record<string, string>, options: NativeStreamOptions = {}): Promise<NativeHttpResponse> =>
    new Promise((resolve, reject) => {
      let target: URL;
      try { target = new URL(url); } catch { reject(new Error("Invalid stream URL")); return; }
      if (options.allowHost && !options.allowHost(target.hostname, target.protocol)) { reject(new StreamHostRefusedError(target.hostname)); return; }
      // "manual": Chromium stops at every redirect and waits for followRedirect(),
      // which is called only after the new address passed allowHost.
      const request = makeRequest({
        url, method, session: networkSession(), credentials: "omit", useSessionCookies: false, redirect: "manual", cache: "no-store"
      });
      for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
      let settled = false, hops = 0;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { request.abort(); } catch { /* Already finished. */ }
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error("Stream request timed out")), limitMs);
      request.on("redirect", (_status, _method, redirectUrl) => {
        let next: URL;
        try { next = new URL(redirectUrl); } catch { fail(new Error("Invalid stream redirect")); return; }
        if (++hops > MAX_STREAM_REDIRECTS) { fail(new Error("Stream redirected too many times")); return; }
        if (options.allowHost && !options.allowHost(next.hostname, next.protocol)) { fail(new StreamHostRefusedError(next.hostname)); return; }
        target = next;
        request.followRedirect();
      });
      request.on("response", response => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) value.forEach(item => responseHeaders.append(name, item));
          else if (value !== undefined) responseHeaders.set(name, String(value));
        }
        const reader = (Readable.toWeb(response as unknown as Readable) as ReadableStream<Uint8Array>).getReader();
        resolve({
          status: response.statusCode,
          statusText: response.statusMessage || "",
          headers: responseHeaders,
          // Cancelling the body (a seek, a stall) also ends the request upstream.
          body: new ReadableStream<Uint8Array>({
            pull: async controller => {
              const { done, value } = await reader.read();
              if (done) controller.close(); else controller.enqueue(value);
            },
            cancel: reason => {
              try { request.abort(); } catch { /* Already finished. */ }
              return reader.cancel(reason);
            }
          }),
          host: target.hostname
        });
      });
      request.on("error", error => fail(error));
      request.end();
    });
}

/**
 * Locks down the sandbox page's session before its first page loads: every
 * http(s) request is answered locally (a blank page for the origin, 403 for
 * anything else), WebSockets are cancelled, the rest goes to a dead proxy, and
 * permissions and downloads are refused.
 *
 * Returns a function that resolves once that is done. A failed attempt (say
 * setProxy rejects) is not kept: the next page asks again. The handlers are
 * installed once only, because protocol.handle throws for a scheme the
 * session already handles; only the proxy step is repeated.
 */
export function createSandboxSetup(sandboxSession: () => Session) {
  let handlersInstalled = false;
  let pending: Promise<void> | null = null;
  const setUp = async () => {
    const target = sandboxSession();
    if (!handlersInstalled) {
      const answer = (request: Request) => request.url === SANDBOX_ORIGIN
        ? new Response(BLANK_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } })
        : new Response(null, { status: 403 });
      for (const scheme of ["https", "http"]) if (!target.protocol.isProtocolHandled(scheme)) target.protocol.handle(scheme, answer);
      target.webRequest.onBeforeRequest({ urls: ["ws://*/*", "wss://*/*"] }, (_details, callback) => callback({ cancel: true }));
      target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      target.setPermissionCheckHandler(() => false);
      target.setDevicePermissionHandler(() => false);
      target.on("will-download", event => event.preventDefault());
      handlersInstalled = true;
    }
    await target.setProxy({ ...DEAD_PROXY });
  };
  return () => {
    if (!pending) {
      const attempt = setUp();
      pending = attempt;
      attempt.catch(() => { if (pending === attempt) pending = null; });
    }
    return pending;
  };
}
