import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { LiveOutputServer, type LiveEventName, type LivePageCounts } from "./LiveOutputServer";
import {
  liveAudioData, liveClockData, liveCoverOf, liveLyricsData, liveSceneData, liveStyleData, liveTrackEvent, liveTrackInfo,
  type LiveTrackInfo
} from "./liveOutputProtocol";
import { LiveOutputSettingsFile, type LiveOutputSettings } from "./liveOutputSettings";

// Live output in main: the saved switch decides whether the page server runs;
// the player window sends its scene, analysis frames, song, lyrics and clock,
// which go out to the pages that take them. Frames go out only while a
// visualizer page is connected. The window hears the state (listening,
// connected pages, error) on "live-output:state".

export type LiveOutputError = "PORT_IN_USE" | "LISTEN_FAILED" | "SAVE_FAILED" | "INVALID" | "READ_FAILED";

export interface LiveOutputState extends LiveOutputSettings {
  listening: boolean;
  /** Pages connected to the stream, all kinds. */
  clients: number;
  /** By kind: above zero visualizer pages stop the player's own visualizer. */
  pages: LivePageCounts;
  error?: LiveOutputError;
}

export interface LiveOutputHandle {
  /** Opens the port when the saved switch is on. */
  start(): void;
  /** Closes the port and every page connection (app quit). */
  dispose(): Promise<void>;
}

export interface LiveOutputDeps {
  getMainWindow(): BrowserWindow | null;
  /** userData/live-output.json */
  settingsFile: string;
  /** The built renderer, for live.html and its assets. */
  distDir: string;
  devUrl?: string;
  log(message: string): void;
}

const NO_PAGES: LivePageCounts = { visualizer: 0, lyrics: 0, nowplaying: 0 };
/** What the player sent last, replayed to a server opened later (another port). Frames are not kept. */
const KEPT: readonly LiveEventName[] = ["style", "scene", "lyrics", "clock"];

export function registerLiveOutput(deps: LiveOutputDeps): LiveOutputHandle {
  const settings = new LiveOutputSettingsFile(deps.settingsFile);
  let error: LiveOutputError | undefined = settings.readError ? "READ_FAILED" : undefined;
  if (settings.readError) deps.log(`settings unreadable, using defaults: ${settings.readError}`);
  let server: LiveOutputServer | undefined;
  const last = new Map<LiveEventName, string>();
  /** The current song, and its cover image once the player sent it (kept while the next song has the same one). */
  let track: LiveTrackInfo | undefined;
  let cover: { id: string; body: Buffer; type: string } | undefined;
  /** Where the running server serves that cover. */
  let coverPath: string | undefined;
  let disposed = false;
  // Start and stop run one after another: quick toggles never leave two servers.
  let applying: Promise<void> = Promise.resolve();

  const state = (): LiveOutputState => ({
    ...settings.get(),
    listening: Boolean(server?.listening),
    clients: server?.clientCount ?? 0,
    pages: server?.pageCounts ?? { ...NO_PAGES },
    ...(error ? { error } : {})
  });
  const publish = () => {
    const window = deps.getMainWindow();
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send("live-output:state", state());
  };
  const sendTrack = () => {
    if (server && track) server.publish("track", liveTrackEvent(track, cover && cover.id === track.coverId ? coverPath : undefined));
  };
  const apply = () => applying = applying.then(async () => {
    const wanted = settings.get();
    if (server && (disposed || !wanted.enabled || server.boundPort !== wanted.port)) {
      const previous = server;
      server = undefined;
      coverPath = undefined;
      await previous.stop();
      deps.log("stopped");
    }
    if (!disposed && wanted.enabled && !server) {
      const next = new LiveOutputServer({
        distDir: deps.distDir,
        devUrl: deps.devUrl,
        log: deps.log,
        onClients: (count, pages) => {
          if (server !== next) return;
          deps.log(`pages connected: ${count} (visualizer ${pages.visualizer}, lyrics ${pages.lyrics}, now playing ${pages.nowplaying})`);
          publish();
        }
      });
      try {
        await next.start(wanted.port);
        if (disposed) await next.stop();
        else {
          server = next;
          for (const name of KEPT) {
            const data = last.get(name);
            if (data !== undefined) next.publish(name, data);
          }
          coverPath = cover ? next.setCover(cover.body, cover.type) : undefined;
          sendTrack();
          if (error === "PORT_IN_USE" || error === "LISTEN_FAILED") error = undefined;
          deps.log(`listening on 127.0.0.1:${wanted.port}`);
        }
      } catch (reason) {
        const code = (reason as NodeJS.ErrnoException).code;
        error = code === "EADDRINUSE" ? "PORT_IN_USE" : "LISTEN_FAILED";
        deps.log(`cannot listen on 127.0.0.1:${wanted.port}: ${reason instanceof Error ? reason.message : String(reason)}`);
      }
    } else if (!wanted.enabled && (error === "PORT_IN_USE" || error === "LISTEN_FAILED")) error = undefined;
    publish();
  }).catch(reason => deps.log(`apply failed: ${reason instanceof Error ? reason.message : String(reason)}`));

  // Only the player window's own page; never the embedded online views.
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    const window = deps.getMainWindow();
    return Boolean(window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame);
  };
  /** A checked event from the player: kept for a later server, and sent now if one runs. */
  const relay = (name: LiveEventName, check: (value: unknown) => string | undefined) =>
    ipcMain.on(`live-output:${name}`, (event, value: unknown) => {
      if (!trusted(event)) return;
      const data = check(value);
      if (data === undefined) return;
      last.set(name, data);
      server?.publish(name, data);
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
    if (!server?.wants("audio") || !trusted(event)) return;
    const data = liveAudioData(frame);
    if (data) server.publish("audio", data);
  });
  ipcMain.on("live-output:track", (event, value: unknown) => {
    if (!trusted(event)) return;
    const info = liveTrackInfo(value);
    if (!info) return;
    if (cover && cover.id !== info.coverId) {
      // Another picture (or none to come): the old one is no longer served.
      cover = undefined;
      coverPath = undefined;
      server?.clearCover();
    }
    track = info;
    sendTrack();
  });
  ipcMain.on("live-output:cover", (event, value: unknown) => {
    if (!trusted(event)) return;
    const image = liveCoverOf(value);
    if (!image || image.id !== track?.coverId) return;
    // The same image again (another card page connected): its path stays, so no page loads it anew.
    if (coverPath && cover?.id === image.id) return;
    cover = image;
    coverPath = server?.setCover(image.body, image.type);
    sendTrack();
  });

  return {
    start: () => { void apply(); },
    dispose: async () => {
      disposed = true;
      await apply();
    }
  };
}
