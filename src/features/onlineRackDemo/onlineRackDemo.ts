/**
 * ONLINE-RACK-DEMO (online music in the rack; see electron/online/rackDemo/README.md).
 *
 * With the demo switched on and native output in use, an online entry
 * (NetEase, Kugou, QQ Music, YouTube direct) is downloaded whole and decoded
 * to a local float32 WAV by the main process before it plays. The entry then
 * carries that WAV as its nativePath and the native host plays it like a
 * local file: VST rack, fades and native meters included. Nothing is ever
 * pushed from the renderer (no renderer capture commands, no PCM packets).
 * When anything fails the entry plays through web direct, as it always did.
 */
import type { OnlineProviderId } from "../../../electron/online/OnlineProvider";
import type { Track } from "../../types/audio";
import { isOnlineStreamTrack } from "../../utils/onlineTrack";

export interface OnlineRackDemoSettings {
  onlineRackDemo: boolean;
  nativeOutputEnabled: boolean;
  hdmiDirectEnabled: boolean;
}

type DemoTrack = Pick<Track, "onlineSource" | "format" | "nativePath" | "onlineRackPath">;
type PrepareReply = { ok: true; path: string; preview: boolean } | { ok: false; error: string };
export interface OnlineRackDemoApi {
  prepare(provider: OnlineProviderId, id: string, request?: number): Promise<PrepareReply>;
  cancel?(request: number): Promise<unknown>;
}

/** The entry being downloaded and decoded right now (shown by OnlineRackDemoToast until it is ready or given up). */
export interface OnlineRackDemoPreparing { trackId: string; name: string; request: number }

/** Notices (i18n keys): the progress toast, and the short notices shown through libraryError. */
export const ONLINE_RACK_DEMO_PREPARING = "onlineRackDemo.preparing";
export const ONLINE_RACK_DEMO_FALLBACK = "onlineRackDemo.fallback";
export const ONLINE_RACK_DEMO_PREVIEW = "onlineRackDemo.preview";

/**
 * Whether this entry should be prepared for the rack: the demo is on, native
 * output is on (HDMI direct plays source files only), and it is an online
 * stream entry with a provider and id. The embedded YouTube page is never a
 * queue entry, and its provider id is excluded anyway.
 */
export const onlineRackDemoWanted = (track: DemoTrack | null | undefined, settings: OnlineRackDemoSettings) =>
  Boolean(settings.onlineRackDemo && settings.nativeOutputEnabled && !settings.hdmiDirectEnabled
    && track?.onlineSource?.provider && track.onlineSource.id && track.onlineSource.provider !== "youtube"
    && isOnlineStreamTrack(track));

/**
 * The entry holds the demo's WAV and the demo still applies: App then routes
 * it like a local file (not web direct). Switching the demo or native output
 * off makes this false at once, so the entry goes back to web direct.
 */
export const onlineRackDemoReady = (track: DemoTrack | null | undefined, settings: OnlineRackDemoSettings) =>
  Boolean(track?.onlineRackPath && track.onlineRackPath === track.nativePath && onlineRackDemoWanted(track, settings));

/**
 * The entry without the demo's WAV: web direct again. An online stream entry
 * never has a native path of its own, so any nativePath it carries is a demo
 * WAV (even one whose marker was lost) and goes too. Unchanged (same object)
 * when there is nothing to strip.
 */
export const withoutOnlineRackDemo = <T extends DemoTrack>(track: T): T => {
  const strayPath = !track.onlineRackPath && Boolean(track.nativePath) && isOnlineStreamTrack(track);
  if (!track.onlineRackPath && !strayPath) return track;
  const next = { ...track };
  if (strayPath || next.nativePath === track.onlineRackPath) delete next.nativePath;
  delete next.onlineRackPath;
  return next;
};

/**
 * addQueueTracks keeps a queued entry's url and nativePath when the same
 * entry is added again; the demo's marker (and the preview flag of the WAV
 * that is loaded) must stay with that nativePath, or the playing entry would
 * drop back to web direct.
 */
export const keepOnlineRackDemo = (queued: Track, refreshed: Track): Track =>
  queued.onlineRackPath ? { ...refreshed, onlineRackPath: queued.onlineRackPath, onlineSource: queued.onlineSource } : refreshed;

// Entries whose prepare failed this session: App plays them web direct
// instead of preparing them again on every Play (choosing one again retries).
const fallenBack = new Set<string>();

/** The native host could not load the demo's WAV: this entry plays web direct until it is chosen again. */
export const markOnlineRackDemoFallback = (trackId: string) => { fallenBack.add(trackId); };

/** The VST notice's "send to rack" button: this entry may be prepared again (on Play, or now). */
export const retryOnlineRackDemo = (trackId: string) => { fallenBack.delete(trackId); };

/**
 * What the VST notice offers for the current entry while it plays web direct:
 * "enable" (the demo or native output is off), "preparing" (it is being
 * downloaded and decoded), "retry" (the demo applies but the entry is not in
 * the rack: it fell back, or it was never played since the demo was switched
 * on) or null (not an entry the demo can take, HDMI direct, or already in the rack).
 */
export type OnlineRackDemoOffer = "enable" | "preparing" | "retry" | null;
export const onlineRackDemoOffer = (track: (DemoTrack & { id: string }) | null | undefined, settings: OnlineRackDemoSettings,
  preparingTrackId?: string): OnlineRackDemoOffer => {
  if (!track || settings.hdmiDirectEnabled) return null;
  if (!onlineRackDemoWanted(track, { onlineRackDemo: true, nativeOutputEnabled: true, hdmiDirectEnabled: false })) return null;
  if (onlineRackDemoReady(track, settings)) return null;
  if (!settings.onlineRackDemo || !settings.nativeOutputEnabled) return "enable";
  return preparingTrackId === track.id ? "preparing" : "retry";
};

/**
 * The current entry should go into the rack but is not prepared (it became
 * current without playTrack: added to an empty queue, a queue switch, a
 * removal, the switch turned on) and has not already fallen back.
 */
export const onlineRackDemoNeedsPrepare = (track: (DemoTrack & { id: string }) | null | undefined, settings: OnlineRackDemoSettings) =>
  Boolean(track && onlineRackDemoWanted(track, settings) && !onlineRackDemoReady(track, settings) && !fallenBack.has(track.id));

// Prepares still waited for: request number → "provider|id".
let lastRequest = 0;
const inFlight = new Map<number, string>();
const keyOf = (source: { provider: string; id: string } | undefined) => source ? `${source.provider}|${source.id}` : "";

/**
 * Gives up the prepares the renderer no longer waits for (another song was
 * chosen, playback paused or the play request was cancelled), so main stops
 * downloading and decoding them. A prepare of `keep` (the track that is
 * about to be prepared again) stays: the new request joins its job.
 */
export function abandonOnlineRackDemo(api: OnlineRackDemoApi | undefined, keep?: { provider: string; id: string }) {
  const kept = keyOf(keep);
  for (const [request, key] of inFlight) {
    if (kept && key === kept) continue;
    inFlight.delete(request);
    void api?.cancel?.(request)?.catch(() => undefined);
  }
}

/**
 * Runs in playTrack before an online entry becomes current. `apply` updates
 * the queued entry (adds the WAV, or removes a stale one); `notice` is a short
 * notice ("" for none). `cancelled`: the renderer gave this prepare up;
 * `fellBack`: it was wanted but plays web direct.
 */
export async function prepareOnlineRackDemo(track: Track, settings: OnlineRackDemoSettings, api: OnlineRackDemoApi | undefined,
  onPreparing: (request: number) => void): Promise<{ apply: (item: Track) => Track; notice: string; cancelled?: boolean; fellBack?: boolean }> {
  const source = track.onlineSource;
  if (!source || !onlineRackDemoWanted(track, settings)) return { apply: withoutOnlineRackDemo, notice: "" };
  if (!api) { fallenBack.add(track.id); return { apply: withoutOnlineRackDemo, notice: "", fellBack: true }; }
  const request = ++lastRequest;
  inFlight.set(request, keyOf(source));
  onPreparing(request);
  let reply: PrepareReply;
  try { reply = await api.prepare(source.provider, source.id, request); }
  catch { reply = { ok: false, error: "UPSTREAM" }; }
  finally { inFlight.delete(request); }
  if (!reply.ok && reply.error === "CANCELLED") return { apply: item => item, notice: "", cancelled: true };
  if (reply.ok && typeof reply.path === "string" && reply.path) {
    const { path, preview } = reply;
    fallenBack.delete(track.id);
    return {
      apply: item => ({
        ...item, nativePath: path, onlineRackPath: path,
        onlineSource: item.onlineSource && (preview ? { ...item.onlineSource, preview: true } : { provider: item.onlineSource.provider, id: item.onlineSource.id })
      }),
      notice: preview ? ONLINE_RACK_DEMO_PREVIEW : ""
    };
  }
  console.warn(`[online-rack-demo] ${source.provider}/${source.id}: ${reply.ok ? "no file" : reply.error}; playing through web direct`);
  // One notice per entry and session: a source that keeps failing does not nag on every play.
  const first = !fallenBack.has(track.id);
  fallenBack.add(track.id);
  return { apply: withoutOnlineRackDemo, notice: first ? ONLINE_RACK_DEMO_FALLBACK : "", fellBack: true };
}
