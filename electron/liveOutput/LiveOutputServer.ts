import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";

// The live output page server (LIVE-OUTPUT-PLAN.md 4.3): Node's own http, on
// 127.0.0.1 only. It serves the built output page and its assets, and streams
// the player's analysis to every page as Server-Sent Events. The pages draw
// the visualizer themselves (in OBS), so nothing here renders or decodes.
// No Electron import: the tests run it on a real socket in plain Node.

export interface LiveOutputServerOptions {
  /** The built renderer (dist): live.html and assets/. */
  distDir: string;
  /** The source build's Vite dev server: the page comes from there, only the stream from here. */
  devUrl?: string;
  /** Called with the number of connected pages whenever it changes. */
  onClients?(count: number): void;
  log?(message: string): void;
  /** An "hb" event to every page this often, so a dead connection is noticed at both ends (default 2 s). */
  heartbeatMs?: number;
}

/** Served at /live/visualizer: the output page; its relative asset URLs resolve under /live/assets/. */
export const LIVE_VISUALIZER_PATH = "/live/visualizer";
export const LIVE_STREAM_PATH = "/live/stream";
const ASSETS_PREFIX = "/live/assets/";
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
  response: http.ServerResponse;
  /** The socket buffer is full: frames are skipped until it drains (a slow page never queues them). */
  blocked: boolean;
  /** A scene arrived while blocked; it is sent on drain, since pages need the latest one. */
  sceneOwed: boolean;
}

export class LiveOutputServer {
  private server?: http.Server;
  private port = 0;
  private readonly clients = new Set<StreamClient>();
  private heartbeat?: NodeJS.Timeout;
  private scene?: string;
  private audio?: string;
  private readonly devOrigin?: string;

  constructor(private readonly options: LiveOutputServerOptions) {
    if (options.devUrl) {
      try { this.devOrigin = new URL(options.devUrl).origin; } catch { this.devOrigin = undefined; }
    }
  }

  get listening() { return Boolean(this.server?.listening); }
  get clientCount() { return this.clients.size; }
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
    this.scene = undefined;
    this.audio = undefined;
    if (had) this.options.onClients?.(0);
    if (!server) return;
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  /** The player's visualizer options (JSON text, checked by liveSceneData). Kept for pages that connect later. */
  publishScene(data: string) {
    this.scene = data;
    const text = event("scene", data);
    for (const client of this.clients) {
      if (client.blocked) client.sceneOwed = true;
      else this.write(client, text);
    }
  }

  /** One analysis frame (checked by liveAudioData). Dropped for pages that are behind. */
  publishAudio(data: string) {
    this.audio = data;
    if (!this.clients.size) return;
    const text = event("audio", data);
    for (const client of this.clients) if (!client.blocked) this.write(client, text);
  }

  private write(client: StreamClient, text: string) {
    if (!client.response.write(text)) client.blocked = true;
  }

  private handle(request: http.IncomingMessage, response: http.ServerResponse) {
    // Only this machine's own names: a page on another site that rebinds its
    // name to 127.0.0.1 sends its own Host and is refused (DNS rebinding).
    if (!this.hostAllowed(request.headers.host)) return reply(response, 403);
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return reply(response, 405);
    }
    let url: URL;
    try { url = new URL(request.url ?? "/", "http://127.0.0.1"); } catch { return reply(response, 400); }
    const head = request.method === "HEAD";
    if (url.pathname === LIVE_STREAM_PATH) return this.openStream(request, response, head);
    if (url.pathname === LIVE_VISUALIZER_PATH) return void this.page(request, response, url, head);
    if (url.pathname.startsWith(ASSETS_PREFIX)) return void this.asset(response, url.pathname.slice(ASSETS_PREFIX.length), head);
    reply(response, 404);
  }

  private hostAllowed(host: string | undefined) {
    return host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}`;
  }

  private originAllowed(origin: string) {
    return origin === `http://127.0.0.1:${this.port}` || origin === `http://localhost:${this.port}` || origin === this.devOrigin;
  }

  private openStream(request: http.IncomingMessage, response: http.ServerResponse, head: boolean) {
    // Same-origin pages may or may not send Origin; any other site's page is refused.
    const origin = request.headers.origin;
    if (origin !== undefined && !this.originAllowed(origin)) return reply(response, 403);
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
      // The source build's page comes from the Vite dev server, another origin.
      ...(origin !== undefined && origin === this.devOrigin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {})
    });
    if (head) return void response.end();
    request.socket.setNoDelay(true);
    const client: StreamClient = { response, blocked: false, sceneOwed: false };
    response.on("drain", () => {
      client.blocked = false;
      if (client.sceneOwed && this.scene) {
        client.sceneOwed = false;
        this.write(client, event("scene", this.scene));
      }
    });
    // A lost connection: the page's EventSource tries again a second later.
    response.write("retry: 1000\n\n");
    if (this.scene) this.write(client, event("scene", this.scene));
    if (this.audio) this.write(client, event("audio", this.audio));
    this.clients.add(client);
    this.options.onClients?.(this.clients.size);
    this.startHeartbeat();
    const drop = () => {
      if (!this.clients.delete(client)) return;
      if (!this.clients.size) this.stopHeartbeat();
      this.options.onClients?.(this.clients.size);
    };
    request.on("close", drop);
    response.on("close", drop);
    response.on("error", drop);
  }

  private async page(request: http.IncomingMessage, response: http.ServerResponse, url: URL, head: boolean) {
    if (this.options.devUrl) {
      // Source build: Vite serves the page from the sources; it streams from here.
      let target: URL;
      try { target = new URL("live.html", this.options.devUrl.endsWith("/") ? this.options.devUrl : `${this.options.devUrl}/`); }
      catch { return reply(response, 500); }
      for (const [key, value] of url.searchParams) if (key !== "stream") target.searchParams.set(key, value);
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
