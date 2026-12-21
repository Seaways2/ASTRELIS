// The output page's connection to the player (main's LiveOutputServer, /live/stream).

/** No event at all for this long (the server beats every 2 s): the connection is dead. */
export const LIVE_STREAM_STALL_MS = 7000;
/** After the stream refused or broke for good, try again this often. */
export const LIVE_STREAM_RETRY_MS = 3000;

/**
 * Where the stream is. Served by the player, it is next to the page
 * (/live/visualizer -> /live/stream). In the source build the page comes from
 * the Vite dev server and the player names the stream in ?stream=; only a
 * 127.0.0.1 or localhost stream is accepted there.
 */
export function liveStreamUrl(location: { href: string; search: string }): string {
  const requested = new URLSearchParams(location.search).get("stream");
  if (requested) {
    try {
      const url = new URL(requested);
      if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost") && url.pathname === "/live/stream")
        return url.toString();
    } catch { /* Not a URL: fall back to the page's own server. */ }
  }
  return new URL("stream", location.href).toString();
}

export interface LiveStreamHandlers {
  scene(data: string): void;
  audio(data: string): void;
  /** True once the stream is open; false when it is lost (the player quit, or turned output off). */
  connected(open: boolean): void;
}

/** Keeps a connection to the stream until the returned function is called. */
export function connectLiveStream(url: string, handlers: LiveStreamHandlers): () => void {
  let source: EventSource | undefined;
  let retry: number | undefined;
  let watchdog: number | undefined;
  let open = false;
  let closed = false;
  const report = (next: boolean) => {
    if (open === next) return;
    open = next;
    handlers.connected(next);
  };
  const alive = () => {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => {
      report(false);
      reconnect(0);
    }, LIVE_STREAM_STALL_MS);
  };
  const reconnect = (delay: number) => {
    source?.close();
    source = undefined;
    window.clearTimeout(retry);
    if (!closed) retry = window.setTimeout(connect, delay);
  };
  const connect = () => {
    if (closed) return;
    const next = new EventSource(url);
    source = next;
    alive();
    next.addEventListener("open", () => { alive(); report(true); });
    next.addEventListener("scene", event => { alive(); handlers.scene((event as MessageEvent<string>).data); });
    next.addEventListener("audio", event => { alive(); handlers.audio((event as MessageEvent<string>).data); });
    next.addEventListener("hb", alive);
    next.addEventListener("error", () => {
      report(false);
      // EventSource retries a dropped connection itself; a refused one (or a
      // closed port in some builds) ends it for good, so start over later.
      if (next.readyState === EventSource.CLOSED) reconnect(LIVE_STREAM_RETRY_MS);
    });
  };
  connect();
  return () => {
    closed = true;
    window.clearTimeout(retry);
    window.clearTimeout(watchdog);
    source?.close();
  };
}
