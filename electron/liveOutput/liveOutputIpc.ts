import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { LIVE_PAGES, LiveOutputServer, type LiveEventName, type LivePageCounts } from "./LiveOutputServer";
import {
  liveAudioData, liveClockData, liveCoverOf, liveLyricsData, liveSceneData, liveStyleData, liveTrackEvent, liveTrackInfo,
  type LiveTrackInfo
} from "./liveOutputProtocol";
import { LiveOutputSettingsFile, type LiveOutputSettings } from "./liveOutputSettings";
import { SpoutOutputs, type SpoutOutputsOptions, type SpoutStates } from "./SpoutOutputs";

// Live output in main: the saved switches decide what runs. The OBS pages and
// the Spout windows each have a page server of their own, the second one on any
// free port, so switching one never cuts off the other. The player window sends
// its scene, analysis frames, song, lyrics and clock, which go out to the pages
// that take them. Frames go out only while a visualizer page is connected. The
// window hears the state (listening, connected pages, senders, error) on
// "live-output:state".

export type LiveOutputError = "PORT_IN_USE" | "LISTEN_FAILED" | "SAVE_FAILED" | "INVALID" | "READ_FAILED";

export interface LiveOutputState extends LiveOutputSettings {
  /** The OBS pages are served on `port`. */
  listening: boolean;
  /** OBS pages connected, all kinds. */
  clients: number;
  /** The same by kind. */
  pages: LivePageCounts;
  /**
   * What the player prepares: whether any output runs, and every connected page
   * (OBS and Spout). visualizerShown: an output shows the visualizer, so the
   * player stops its own. A Spout page whose frames fail is fed (it may
   * recover) but shows nothing.
   */
  feed: { on: boolean; pages: LivePageCounts; visualizerShown: boolean };
  senders: SpoutStates;
  /** Of the OBS pages and the saved settings; a sender has its own in `senders`. */
  error?: LiveOutputError;
}

export interface LiveOutputHandle {
  /** Opens what the saved switches ask for. */
  start(): void;
  /** Closes the ports, the page connections and the senders (app quit). */
  dispose(): Promise<void>;
}

export interface LiveOutputDeps {
  getMainWindow(): BrowserWindow | null;
  /** userData/live-output.json */
  settingsFile: string;
  /** The built renderer, for live.html and its assets. */
  distDir: string;
  devUrl?: string;
  /** Spout's native module and hidden windows (spoutPage.ts). */
  spout: Pick<SpoutOutputsOptions, "load" | "openPage">;
  log(message: string): void;
}

/** A page server and where it serves the player's current cover. */
interface Outlet { server?: LiveOutputServer; coverPath?: string }

const NO_PAGES: LivePageCounts = { visualizer: 0, lyrics: 0, nowplaying: 0 };
/** What the player sent last, replayed to a server opened later (another port). Frames are not kept. */
const KEPT: readonly LiveEventName[] = ["style", "scene", "lyrics", "clock"];

export function registerLiveOutput(deps: LiveOutputDeps): LiveOutputHandle {
  const settings = new LiveOutputSettingsFile(deps.settingsFile);
  let error: LiveOutputError | undefined = settings.readError ? "READ_FAILED" : undefined;
  if (settings.readError) deps.log(`settings unreadable, using defaults: ${settings.readError}`);
  const obs: Outlet = {}, spout: Outlet = {};
  const outlets = [obs, spout];
  const last = new Map<LiveEventName, string>();
  /** The current song, and its cover image once the player sent it (kept while the next song has the same one). */
  let track: LiveTrackInfo | undefined;
  let cover: { id: string; body: Buffer; type: string } | undefined;
  let disposed = false;
  // Start and stop run one after another: quick toggles never leave two servers.
  let applying: Promise<void> = Promise.resolve();

  const state = (): LiveOutputState => {
    const pages = obs.server?.pageCounts ?? { ...NO_PAGES };
    const own = spout.server?.pageCounts ?? NO_PAGES;
    return {
      ...settings.get(),
      listening: Boolean(obs.server?.listening),
      clients: obs.server?.clientCount ?? 0,
      pages,
      feed: {
        on: outlets.some(({ server }) => server?.listening),
        pages: { visualizer: pages.visualizer + own.visualizer, lyrics: pages.lyrics + own.lyrics, nowplaying: pages.nowplaying + own.nowplaying },
        visualizerShown: pages.visualizer > 0 || (own.visualizer > 0 && senders.states.visualizer.status === "sending")
      },
      senders: senders.states,
      ...(error ? { error } : {})
    };
  };
  const report = () => {
    const window = deps.getMainWindow();
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send("live-output:state", state());
  };
  const senders = new SpoutOutputs({ ...deps.spout, onState: report, log: deps.log });
  const publish = (name: LiveEventName, data: string) => {
    for (const { server } of outlets) server?.publish(name, data);
  };
  const sendTrackTo = ({ server, coverPath }: Outlet) => {
    if (server && track) server.publish("track", liveTrackEvent(track, cover && cover.id === track.coverId ? coverPath : undefined));
  };
  /** Starts the outlet's server with everything the player sent so far. Throws when the port cannot be opened. */
  const open = async (outlet: Outlet, port: number, onClients: (count: number, pages: LivePageCounts) => void) => {
    const next = new LiveOutputServer({
      distDir: deps.distDir,
      devUrl: deps.devUrl,
      log: deps.log,
      onClients: (count, pages) => {
        if (outlet.server !== next) return;
        onClients(count, pages);
        report();
      }
    });
    await next.start(port);
    if (disposed) return next.stop();
    outlet.server = next;
    for (const name of KEPT) {
      const data = last.get(name);
      if (data !== undefined) next.publish(name, data);
    }
    outlet.coverPath = cover ? next.setCover(cover.body, cover.type) : undefined;
    sendTrackTo(outlet);
  };
  const close = async (outlet: Outlet) => {
    const previous = outlet.server;
    outlet.server = undefined;
    outlet.coverPath = undefined;
    await previous?.stop();
  };
  const applyObs = async (wanted: LiveOutputSettings) => {
    if (obs.server && (disposed || !wanted.enabled || obs.server.boundPort !== wanted.port)) {
      await close(obs);
      deps.log("stopped");
    }
    if (!disposed && wanted.enabled && !obs.server) {
      try {
        await open(obs, wanted.port, (count, pages) =>
          deps.log(`pages connected: ${count} (visualizer ${pages.visualizer}, lyrics ${pages.lyrics}, now playing ${pages.nowplaying})`));
        if (error === "PORT_IN_USE" || error === "LISTEN_FAILED") error = undefined;
        if (obs.server) deps.log(`listening on 127.0.0.1:${wanted.port}`);
      } catch (reason) {
        const code = (reason as NodeJS.ErrnoException).code;
        error = code === "EADDRINUSE" ? "PORT_IN_USE" : "LISTEN_FAILED";
        deps.log(`cannot listen on 127.0.0.1:${wanted.port}: ${reason instanceof Error ? reason.message : String(reason)}`);
      }
    } else if (!wanted.enabled && (error === "PORT_IN_USE" || error === "LISTEN_FAILED")) error = undefined;
  };
  const applySpout = async (wanted: LiveOutputSettings) => {
    const pages = disposed ? [] : LIVE_PAGES.filter(page => wanted.spout[page]);
    if (pages.length && !spout.server) {
      try { await open(spout, 0, () => { /* The senders' state says it. */ }); }
      catch (reason) { deps.log(`Spout pages not served: ${reason instanceof Error ? reason.message : String(reason)}`); }
    }
    await senders.show(pages, spout.server && `http://127.0.0.1:${spout.server.boundPort}`);
    if (!pages.length) await close(spout);
  };
  const apply = () => applying = applying.then(async () => {
    const wanted = settings.get();
    await Promise.all([applyObs(wanted), applySpout(wanted)]);
    report();
  }).catch(reason => deps.log(`apply failed: ${reason instanceof Error ? reason.message : String(reason)}`));
  // Only the player window's own page; never the embedded online views.
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    const window = deps.getMainWindow();
    return Boolean(window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame);
  };
  /** A checked event from the player: kept for a later server, and sent now to those that run. */
  const relay = (name: LiveEventName, check: (value: unknown) => string | undefined) =>
    ipcMain.on(`live-output:${name}`, (event, value: unknown) => {
      if (!trusted(event)) return;
      const data = check(value);
      if (data === undefined) return;
      last.set(name, data);
      publish(name, data);
    });

  ipcMain.handle("live-output:state", event => trusted(event) ? state() : null);
  ipcMain.handle("live-output:configure", async (event, patch: unknown) => {
    if (!trusted(event)) return { ok: false, error: "INVALID" };
    try { settings.update(patch); }
    catch (reason) {
      const code: LiveOutputError = reason instanceof Error && reason.message === "INVALID" ? "INVALID" : "SAVE_FAILED";
      if (code === "SAVE_FAILED") deps.log(`settings not saved: ${reason instanceof Error ? reason.message : String(reason)}`);
      return { ok: false, error: code, state: state() };
    }
    if (error === "READ_FAILED" || error === "SAVE_FAILED") error = undefined;
    await apply();
    const current = state();
    return current.error ? { ok: false, error: current.error, state: current } : { ok: true, state: current };
  });
  relay("scene", liveSceneData);
  relay("style", liveStyleData);
  relay("lyrics", liveLyricsData);
  relay("clock", liveClockData);
  ipcMain.on("live-output:frame", (event, frame: unknown) => {
    if (!outlets.some(({ server }) => server?.wants("audio")) || !trusted(event)) return;
    const data = liveAudioData(frame);
    if (data) publish("audio", data);
  });
  ipcMain.on("live-output:track", (event, value: unknown) => {
    if (!trusted(event)) return;
    const info = liveTrackInfo(value);
    if (!info) return;
    if (cover && cover.id !== info.coverId) {
      // Another picture (or none to come): the old one is no longer served.
      cover = undefined;
      for (const outlet of outlets) {
        outlet.coverPath = undefined;
        outlet.server?.clearCover();
      }
    }
    track = info;
    outlets.forEach(sendTrackTo);
  });
  ipcMain.on("live-output:cover", (event, value: unknown) => {
    if (!trusted(event)) return;
    const image = liveCoverOf(value);
    if (!image || image.id !== track?.coverId) return;
    // The same image again (another card page connected): its path stays, so no page loads it anew.
    if (cover?.id === image.id) return;
    cover = image;
    for (const outlet of outlets) outlet.coverPath = outlet.server?.setCover(image.body, image.type);
    outlets.forEach(sendTrackTo);
  });

  return {
    start: () => { void apply(); },
    dispose: async () => {
      disposed = true;
      await apply();
    }
  };
}
