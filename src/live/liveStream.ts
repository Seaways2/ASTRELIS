import type { LivePage } from "./liveConstants";

// The output page's connection to the player (main's LiveOutputServer, /live/stream).

/** No event at all for this long (the server beats every 2 s): the connection is dead. */
export const LIVE_STREAM_STALL_MS = 7000;
/** After the stream refused or broke for good, try again this often. */
export const LIVE_STREAM_RETRY_MS = 3000;

/** Which output page this is: /live/<page> served by the player, or ?page= in the source build (live.html). */
export function livePageOf(location: { pathname: string; search: string }): LivePage {
  const named = /\/live\/(visualizer|lyrics|nowplaying)\/?$/.exec(location.pathname)?.[1]
    ?? new URLSearchParams(location.search).get("page");
  return named === "lyrics" || named === "nowplaying" ? named : "visualizer";
}

/**
 * Where the stream is, for this page (?page= tells the player what to send).
 * Served by the player, it is next to the page (/live/lyrics -> /live/stream).
 * In the source build the page comes from the Vite dev server and the player
 * names the stream in ?stream=; only a 127.0.0.1 or localhost stream is
 * accepted there.
 */
export function liveStreamUrl(location: { href: string; search: string }, page: LivePage = "visualizer"): string {
  const requested = new URLSearchParams(location.search).get("stream");
  let url: URL | undefined;
  if (requested) {
    try {
      const named = new URL(requested);
      if (named.protocol === "http:" && (named.hostname === "127.0.0.1" || named.hostname === "localhost") && named.pathname === "/live/stream")
        url = named;
    } catch { /* Not a URL: fall back to the page's own server. */ }
  }
  url ??= new URL("stream", location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("page", page);
  return url.toString();
}

/**
 * The same stream on a host name of its own (<name>.localhost: this machine by
 * definition, no DNS). A browser opens at most 6 connections per host name and
 * every page keeps one open, so with 6 OBS sources on one name no cover, image
 * or further page would load (electron/liveOutput/LiveOutputServer.ts streamHost).
 */
export function ownStreamUrl(url: string, name = Math.random().toString(36).slice(2, 12)): string {
  const own = new URL(url);
  own.hostname = `live-${name}.localhost`;
  return own.toString();
}

/** The events a page may take (electron/liveOutput/LiveOutputServer.ts PAGE_EVENTS). */
export type LiveStreamEvent = "scene" | "audio" | "style" | "track" | "lyrics" | "clock";

export interface LiveStreamHandlers {
  /** The events this page shows, by name; the data is the event's text. */
  events: Partial<Record<LiveStreamEvent, (data: string) => void>>;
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
  // The plain name takes over only where the own one never opens.
  const own = ownStreamUrl(url);
  let target = own;
  let proven = false;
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
    if (!proven) target = target === own ? url : own;
    if (!closed) retry = window.setTimeout(connect, delay);
  };
  const connect = () => {
    if (closed) return;
    const next = new EventSource(target);
    source = next;
    alive();
    next.addEventListener("open", () => { proven = true; alive(); report(true); });
    for (const [name, handle] of Object.entries(handlers.events) as Array<[LiveStreamEvent, (data: string) => void]>)
      next.addEventListener(name, event => { alive(); handle((event as MessageEvent<string>).data); });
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
