import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";

// The live output page server (docs/notes/LIVE-OUTPUT-PLAN.md 4.3): Node's own http, on
// 127.0.0.1 only. It serves the built output pages and their assets, and
// streams the player's analysis, song, lyrics and clock to every page as
// Server-Sent Events. The pages draw themselves (in OBS), so nothing here
// renders or decodes. No Electron import: the tests run it on a real socket
// in plain Node.

/** The output pages: each is live.html at /live/<page>, and tells the stream which it is (?page=). */
export const LIVE_PAGES = ["visualizer", "lyrics", "nowplaying"] as const;
export type LivePage = typeof LIVE_PAGES[number];
export type LivePageCounts = Record<LivePage, number>;

/**
 * The events each page receives (all get "hb"). Audio frames go to the
 * visualizer only; the lyrics and the song card follow the clock.
 */
const PAGE_EVENTS: Record<LivePage, ReadonlySet<LiveEventName>> = {
  visualizer: new Set(["scene", "audio"]),
  lyrics: new Set(["style", "track", "lyrics", "clock"]),
  nowplaying: new Set(["style", "track", "clock"])
};
/** Kept and replayed to a page that connects later, in this order (audio last: the newest frame). */
const REPLAYED = ["style", "scene", "track", "lyrics", "clock", "audio"] as const;
export type LiveEventName = typeof REPLAYED[number];

export interface LiveOutputServerOptions {
  /** The built renderer (dist): live.html and assets/. */
  distDir: string;
  /** The source build's Vite dev server: the page comes from there, only the stream from here. */
  devUrl?: string;
  /** Called with the number of connected pages (all, and by page) whenever it changes. */
  onClients?(count: number, pages: LivePageCounts): void;
  log?(message: string): void;
  /** An "hb" event to every page this often, so a dead connection is noticed at both ends (default 2 s). */
  heartbeatMs?: number;
}

/** Served at /live/<page>: the output page; its relative asset URLs resolve under /live/assets/. */
export const LIVE_VISUALIZER_PATH = "/live/visualizer";
export const LIVE_STREAM_PATH = "/live/stream";
/** The current cover, as the player sent it: /live/cover/<version> (a new version per cover). */
export const LIVE_COVER_PREFIX = "/live/cover/";
const ASSETS_PREFIX = "/live/assets/";
/** <name>.localhost is this machine by definition (browsers never look it up): see hostAllowed. */
const STREAM_HOST = /^live-[a-z0-9]{1,40}\.localhost$/;
const PAGE_PATHS = new Map<string, LivePage>(LIVE_PAGES.map(page => [`/live/${page}`, page]));
/** Vite's output is flat (assets/name-hash.ext): anything with a separator or a leading dot is refused. */
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
const MIME: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm"
};

interface StreamClient {
  page: LivePage;
  response: http.ServerResponse;
  /** The socket buffer is full: frames are skipped until it drains (a slow page never queues them). */
  blocked: boolean;
  /** Events (other than frames) that arrived while blocked: their latest data is sent on drain. */
  owed: Set<LiveEventName>;
}

interface Cover { version: string; type: string; body: Buffer }

export function livePageOf(value: string | null): LivePage {
  return (LIVE_PAGES as readonly string[]).includes(value ?? "") ? value as LivePage : "visualizer";
}

export class LiveOutputServer {
  private server?: http.Server;
  private port = 0;
  private readonly clients = new Set<StreamClient>();
  private heartbeat?: NodeJS.Timeout;
  private readonly latest = new Map<LiveEventName, string>();
  private cover?: Cover;
  private readonly devOrigin?: string;

  constructor(private readonly options: LiveOutputServerOptions) {
    if (options.devUrl) {
      try { this.devOrigin = new URL(options.devUrl).origin; } catch { this.devOrigin = undefined; }
    }
  }

  get listening() { return Boolean(this.server?.listening); }
  get clientCount() { return this.clients.size; }
  /** Connected pages by kind. */
  get pageCounts(): LivePageCounts {
    const counts: LivePageCounts = { visualizer: 0, lyrics: 0, nowplaying: 0 };
    for (const client of this.clients) counts[client.page]++;
    return counts;
  }
  /** The port actually bound (the requested one; 0 in tests asks the system for a free one). */
  get boundPort() { return this.port; }

  /** Rejects when the port cannot be opened (EADDRINUSE: taken). Never moves to another port. */
  start(port: number): Promise<number> {
    if (this.server) return Promise.reject(new Error("already started"));
    return new Promise((resolve, reject) => {
      const server = http.createServer((request, response) => this.handle(request, response));
      server.keepAliveTimeout = 5000;
      const failed = (error: Error) => {
        server.close();
        reject(error);
      };
      server.once("error", failed);
      server.on("clientError", (_error, socket) => socket.destroy());
      server.listen(port, "127.0.0.1", () => {
        server.off("error", failed);
        server.on("error", error => this.options.log?.(`server error: ${error.message}`));
        this.server = server;
        this.port = (server.address() as AddressInfo).port;
        resolve(this.port);
      });
    });
  }

  /** Ends every page connection and closes the port. */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.stopHeartbeat();
    const had = this.clients.size;
    for (const client of this.clients) client.response.end();
    this.clients.clear();
    this.latest.clear();
    this.cover = undefined;
    if (had) this.notifyClients();
    if (!server) return;
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  /**
   * One event to the pages that take it (checked data from liveOutputProtocol).
   * Kept for pages that connect later. An analysis frame is dropped for a page
   * that is behind; any other event is sent to it, newest, once it catches up.
   */
  publish(name: LiveEventName, data: string) {
    this.latest.set(name, data);
    if (!this.clients.size) return;
    const text = event(name, data);
    for (const client of this.clients) {
      if (!PAGE_EVENTS[client.page].has(name)) continue;
      if (!client.blocked) this.write(client, text);
      else if (name !== "audio") client.owed.add(name);
    }
  }

  /** The player's visualizer options (JSON text, checked by liveSceneData). */
  publishScene(data: string) { this.publish("scene", data); }

  /** One analysis frame (checked by liveAudioData). */
  publishAudio(data: string) { this.publish("audio", data); }

  /**
   * Serves a new cover image (already checked to be one) and returns its path,
   * which changes with every cover so a page never shows a cached older one.
   * The previous cover is no longer served. The path is random: only the pages
   * hear it (over the stream, which other sites cannot read), so another site
   * cannot embed the image to learn what is playing.
   */
  setCover(body: Buffer, type: string): string {
    const version = randomBytes(16).toString("base64url");
    this.cover = { version, type, body };
    return `${LIVE_COVER_PREFIX}${version}`;
  }

  clearCover() { this.cover = undefined; }

  /** Whether any connected page takes this event (the player need not prepare it otherwise). */
  wants(name: LiveEventName) {
    for (const client of this.clients) if (PAGE_EVENTS[client.page].has(name)) return true;
    return false;
  }

  private write(client: StreamClient, text: string) {
    if (!client.response.write(text)) client.blocked = true;
  }

  private notifyClients() {
    this.options.onClients?.(this.clients.size, this.pageCounts);
  }

  private handle(request: http.IncomingMessage, response: http.ServerResponse) {
    // Only this machine's own names: a page on another site that rebinds its
    // name to 127.0.0.1 sends its own Host and is refused (DNS rebinding).
    const ownName = this.streamHost(request.headers.host);
    if (!ownName && !this.hostAllowed(request.headers.host)) return reply(response, 403);
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return reply(response, 405);
    }
    let url: URL;
    try { url = new URL(request.url ?? "/", "http://127.0.0.1"); } catch { return reply(response, 400); }
    const head = request.method === "HEAD";
    if (url.pathname === LIVE_STREAM_PATH) return this.openStream(request, response, url, head);
    if (ownName) return reply(response, 404);
    const page = PAGE_PATHS.get(url.pathname);
    if (page) return void this.page(request, response, url, page, head);
    if (url.pathname.startsWith(ASSETS_PREFIX)) return void this.asset(response, url.pathname.slice(ASSETS_PREFIX.length), head);
    if (url.pathname.startsWith(LIVE_COVER_PREFIX)) return this.coverImage(response, url.pathname.slice(LIVE_COVER_PREFIX.length), head);
    reply(response, 404);
  }

  private hostAllowed(host: string | undefined) {
    return host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}`;
  }

  /**
   * Every open page holds its stream, and a browser opens at most 6 connections
   * per host name: on one name, the seventh source and the covers of the others
   * would wait forever. So each page opens its stream on a name of its own
   * (src/live/liveStream.ts). Only the stream is served there.
   */
  private streamHost(host: string | undefined) {
    const suffix = `:${this.port}`;
    return Boolean(host?.endsWith(suffix)) && STREAM_HOST.test(host!.slice(0, -suffix.length));
  }

  private originAllowed(origin: string) {
    return origin === `http://127.0.0.1:${this.port}` || origin === `http://localhost:${this.port}` || origin === this.devOrigin;
  }

  private openStream(request: http.IncomingMessage, response: http.ServerResponse, url: URL, head: boolean) {
    // Same-origin pages may or may not send Origin; any other site's page is refused.
    const origin = request.headers.origin;
    if (origin !== undefined && !this.originAllowed(origin)) return reply(response, 403);
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
      // The page is on another origin: its stream has its own host name, and the
      // source build's page comes from the Vite dev server.
      ...(origin !== undefined ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {})
    });
    if (head) return void response.end();
    request.socket.setNoDelay(true);
    const client: StreamClient = { page: livePageOf(url.searchParams.get("page")), response, blocked: false, owed: new Set() };
    const events = PAGE_EVENTS[client.page];
    response.on("drain", () => {
      client.blocked = false;
      for (const name of REPLAYED) {
        if (!client.owed.has(name)) continue;
        client.owed.delete(name);
        const data = this.latest.get(name);
        if (data !== undefined) this.write(client, event(name, data));
        if (client.blocked) return;
      }
    });
    // A lost connection: the page's EventSource tries again a second later.
    response.write("retry: 1000\n\n");
    for (const name of REPLAYED) {
      const data = this.latest.get(name);
      if (data !== undefined && events.has(name)) this.write(client, event(name, data));
    }
    this.clients.add(client);
    this.notifyClients();
    this.startHeartbeat();
    const drop = () => {
      if (!this.clients.delete(client)) return;
      if (!this.clients.size) this.stopHeartbeat();
      this.notifyClients();
    };
    request.on("close", drop);
    response.on("close", drop);
    response.on("error", drop);
  }

  private async page(request: http.IncomingMessage, response: http.ServerResponse, url: URL, page: LivePage, head: boolean) {
    if (this.options.devUrl) {
      // Source build: Vite serves the page from the sources; it streams from here.
      let target: URL;
      try { target = new URL("live.html", this.options.devUrl.endsWith("/") ? this.options.devUrl : `${this.options.devUrl}/`); }
      catch { return reply(response, 500); }
      for (const [key, value] of url.searchParams) if (key !== "stream" && key !== "page") target.searchParams.set(key, value);
      target.searchParams.set("page", page);
      target.searchParams.set("stream", `http://${request.headers.host}${LIVE_STREAM_PATH}`);
      response.writeHead(302, { Location: target.toString(), "Cache-Control": "no-store" });
      return void response.end();
    }
    await this.file(response, path.join(this.options.distDir, "live.html"), "text/html; charset=utf-8", "no-store", head);
  }

  private async asset(response: http.ServerResponse, encoded: string, head: boolean) {
    let name: string;
    try { name = decodeURIComponent(encoded); } catch { return reply(response, 400); }
    const type = MIME[path.extname(name).toLowerCase()];
    if (!ASSET_NAME.test(name) || !type) return reply(response, 404);
    // Hashed file names: a build never changes one in place.
    await this.file(response, path.join(this.options.distDir, "assets", name), type, "public, max-age=31536000, immutable", head);
  }

  private coverImage(response: http.ServerResponse, version: string, head: boolean) {
    const cover = this.cover;
    if (!cover || cover.version !== version) return reply(response, 404);
    response.writeHead(200, {
      "Content-Type": cover.type,
      "Content-Length": cover.body.length,
      // A version is never reused for other bytes.
      "Cache-Control": "private, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
      // Only the output pages show it: served here, or (source build) from the Vite origin.
      "Cross-Origin-Resource-Policy": this.devOrigin ? "cross-origin" : "same-origin"
    });
    response.end(head ? undefined : cover.body);
  }

  private async file(response: http.ServerResponse, file: string, type: string, cache: string, head: boolean) {
    let body: Buffer;
    try { body = await fs.promises.readFile(file); }
    catch { return reply(response, 404); }
    if (response.destroyed) return;
    response.writeHead(200, {
      "Content-Type": type,
      "Content-Length": body.length,
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff"
    });
    response.end(head ? undefined : body);
  }

  private startHeartbeat() {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      // An event, not a comment: the page sees it and knows the stream is alive (liveStream.ts).
      for (const client of this.clients) if (!client.blocked) this.write(client, event("hb", "1"));
    }, this.options.heartbeatMs ?? 2000);
    this.heartbeat.unref();
  }

  private stopHeartbeat() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }
}

function event(name: string, data: string) {
  return `event: ${name}\ndata: ${data}\n\n`;
}

function reply(response: http.ServerResponse, status: number) {
  if (response.headersSent) return void response.end();
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.end(http.STATUS_CODES[status] ?? "");
}
