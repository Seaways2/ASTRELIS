import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { protocol } from "electron";
import { fetchNativeStream } from "./nativeHttpStream";
import type { OnlineRegistry } from "./online/registry";
import { createOnlineStreamHandler, parseLegacyNeteaseStreamUrl, parseOnlineStreamUrl } from "./online/streamProtocol";
import type { StreamUrlCache } from "./online/streamUrlCache";
import type { LocalMediaAccessPolicy } from "./security/ElectronSecurity";

const mediaMime = (filePath: string) => ({
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac",
  ".aac": "audio/aac", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
  ".opus": "audio/ogg", ".aiff": "audio/aiff", ".aif": "audio/aiff",
  ".wma": "audio/x-ms-wma", ".ape": "audio/ape", ".dsf": "audio/dsf",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".bmp": "image/bmp", ".gif": "image/gif"
} as Record<string, string>)[path.extname(filePath).toLowerCase()] || "application/octet-stream";

export interface MediaProtocolDeps {
  localMediaAccess: LocalMediaAccessPolicy;
  onlineStreams: { registry: Pick<OnlineRegistry, "streamProvider">; cache: StreamUrlCache };
  writeLog(level: string, message: string): void;
}

/**
 * auralis-media serves authorised local files with byte ranges;
 * auralis-online (and the older auralis-netease) proxy online-source CDN
 * audio through Node's HTTP stack.
 */
export function registerMediaProtocols({ localMediaAccess, onlineStreams, writeLog }: MediaProtocolDeps) {
  protocol.handle("auralis-media", async request => {
    try {
      const parsed = new URL(request.url);
      const filePath = decodeURIComponent(parsed.pathname.slice(1));
      // Every cover and audio request passes here: the access check and the stat
      // are asynchronous so a slow (network) drive never stalls the main process.
      if ((request.method !== "GET" && request.method !== "HEAD")
        || parsed.hostname !== "local" || parsed.search || parsed.hash
        || !path.isAbsolute(filePath) || !(await localMediaAccess?.isAllowedAsync(filePath)))
        return new Response("Not found", { status: 404 });
      const stat = await fs.promises.stat(filePath).catch(() => null);
      if (!stat?.isFile()) return new Response("Not found", { status: 404 });
      const commonHeaders: Record<string, string> = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Content-Type": mediaMime(filePath)
      };
      const range = request.headers.get("range");
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
        if (!match) return new Response(null, { status: 416, headers: { ...commonHeaders, "Content-Range": `bytes */${stat.size}` } });
        const suffixLength = !match[1] && match[2] ? Number(match[2]) : 0;
        const start = suffixLength > 0 ? Math.max(0, stat.size - suffixLength) : Number(match[1] || 0);
        const requestedEnd = match[1] && match[2] ? Number(match[2]) : stat.size - 1;
        const end = Math.min(stat.size - 1, requestedEnd);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= stat.size)
          return new Response(null, { status: 416, headers: { ...commonHeaders, "Content-Range": `bytes */${stat.size}` } });
        const length = end - start + 1;
        const headers = { ...commonHeaders, "Content-Length": String(length), "Content-Range": `bytes ${start}-${end}/${stat.size}` };
        if (request.method === "HEAD") return new Response(null, { status: 206, headers });
        const body = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream<Uint8Array>;
        return new Response(body, { status: 206, headers });
      }
      const headers = { ...commonHeaders, "Content-Length": String(stat.size) };
      if (request.method === "HEAD") return new Response(null, { status: 200, headers });
      const body = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream<Uint8Array>;
      return new Response(body, { status: 200, headers });
    } catch { return new Response("Invalid media path", { status: 400 }); }
  });
  // Electron's Chromium network service can report ERR_BLOCKED_BY_CLIENT on
  // some PCs due to filters, proxies, or security software. Online audio is
  // streamed with Node's native HTTP stack so playback is independent of
  // browser request blocking while retaining byte-range seeking.
  const onlineStream = createOnlineStreamHandler({
    streamProvider: provider => onlineStreams.registry.streamProvider(provider),
    cache: onlineStreams.cache,
    fetchStream: fetchNativeStream,
    writeLog
  });
  protocol.handle("auralis-online", request => onlineStream(request, parseOnlineStreamUrl(request.url)));
  // 2.18 queued NetEase tracks as auralis-netease://stream/<id>; same handler, provider fixed to netease.
  protocol.handle("auralis-netease", request => onlineStream(request, parseLegacyNeteaseStreamUrl(request.url)));
}
