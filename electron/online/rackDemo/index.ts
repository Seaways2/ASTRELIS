/**
 * ONLINE-RACK-DEMO (online music in the rack; how it fits together: README.md in this folder).
 *
 * Wires the demo into the main process with one call from main.ts:
 * download (shared stream fetch path) → ffmpeg decode → WAV in
 * userData/decoded-audio → "online-rack-demo:prepare" for the renderer.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { fetchNativeStream } from "../../nativeHttpStream";
import type { OnlineRegistry } from "../registry";
import { createOnlineUpstreamFetch } from "../streamProtocol";
import type { StreamUrlCache } from "../streamUrlCache";
import { ONLINE_RACK_DEMO_MAX_WAV_BYTES, OnlineRackDemoCache } from "./onlineRackDemoCache";
import { downloadOnlineTrack } from "./onlineRackDemoDownload";
import { registerOnlineRackDemoIpc } from "./onlineRackDemoIpc";

export const ONLINE_RACK_DEMO_DECODE_TIMEOUT_MS = 10 * 60_000;

/**
 * The only containers ffmpeg may open for a downloaded online track. The
 * bytes come from a CDN (sometimes over plain http), so ffmpeg must not probe
 * them with every demuxer: a DASH manifest (or HLS, concat, sdp, image2…)
 * would make it open other files on this machine or the network.
 */
export const ONLINE_RACK_DEMO_FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,flac,ogg,aac,wav,asf";

export { ONLINE_RACK_DEMO_MAX_WAV_BYTES };

/**
 * The decode DecodedAudioCache runs for local files (first audio stream →
 * float32 WAV, RF64 when it is large), limited to known audio containers read
 * from the local file only, and to ONLINE_RACK_DEMO_MAX_WAV_BYTES of output.
 */
export const onlineRackDemoFfmpegArgs = (input: string, output: string) =>
  ["-v", "error", "-nostdin", "-y", "-format_whitelist", ONLINE_RACK_DEMO_FORMATS, "-protocol_whitelist", "file", "-i", input,
    "-map", "0:a:0", "-threads", "1", "-c:a", "pcm_f32le", "-rf64", "auto", "-fs", String(ONLINE_RACK_DEMO_MAX_WAV_BYTES), "-f", "wav", output];

/**
 * `signal` kills ffmpeg when the renderer gave the track up. The promise
 * settles only once the process has exited: on Windows its files stay locked
 * until then, and the cache deletes them right after.
 */
export const createOnlineRackDemoDecoder = (ffmpeg: () => string) => (input: string, output: string, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("decode cancelled")); return; }
    const stop = () => { child.kill(); };
    const child = execFile(ffmpeg(), onlineRackDemoFfmpegArgs(input, output), { windowsHide: true, timeout: ONLINE_RACK_DEMO_DECODE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        signal?.removeEventListener("abort", stop);
        if (error) reject(Object.assign(error, { stderr }));
        else resolve();
      });
    signal?.addEventListener("abort", stop, { once: true });
  });

export interface OnlineRackDemoWiring {
  ipc: Pick<IpcMain, "handle">;
  registry: OnlineRegistry;
  streamCache: StreamUrlCache;
  audioCache: { use<T>(operation: () => Promise<T>): Promise<T>; isProtected(file: string): boolean };
  userData: string;
  ffmpeg: () => string;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
  writeLog(level: string, message: string): void;
}

export function registerOnlineRackDemo({ ipc, registry, streamCache, audioCache, userData, ffmpeg, trustedCacheRequest, writeLog }: OnlineRackDemoWiring) {
  const fetchUpstream = createOnlineUpstreamFetch({ cache: streamCache, fetchStream: fetchNativeStream, writeLog });
  const cache = new OnlineRackDemoCache({
    directory: path.join(userData, "decoded-audio"),
    workDirectory: path.join(userData, "online-rack-demo"),
    download: (provider, id, destination, signal) => downloadOnlineTrack({
      streamProvider: name => registry.streamProvider(name),
      prepareStream: (name, mediaId) => registry.prepareStream(name, mediaId),
      fetchUpstream, writeLog
    }, provider, id, destination, signal),
    decode: createOnlineRackDemoDecoder(ffmpeg),
    maxWavBytes: ONLINE_RACK_DEMO_MAX_WAV_BYTES,
    isProtected: file => audioCache.isProtected(file),
    guard: operation => audioCache.use(operation),
    writeLog
  });
  registerOnlineRackDemoIpc({ ipc, registry, acquire: (provider, id) => cache.acquire(provider, id), trustedCacheRequest, writeLog });
  return cache;
}
