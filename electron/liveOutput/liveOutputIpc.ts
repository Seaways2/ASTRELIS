import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { LiveOutputServer } from "./LiveOutputServer";
import { liveAudioData, liveSceneData } from "./liveOutputProtocol";
import { LiveOutputSettingsFile, type LiveOutputSettings } from "./liveOutputSettings";

// Live output in main: the saved switch decides whether the page server runs;
// the player window sends its scene and analysis frames, which go out to the
// pages only while one is connected. The window hears the state (listening,
// connected pages, error) on "live-output:state".

export type LiveOutputError = "PORT_IN_USE" | "LISTEN_FAILED" | "SAVE_FAILED" | "INVALID" | "READ_FAILED";

export interface LiveOutputState extends LiveOutputSettings {
  listening: boolean;
  /** Pages connected to the stream; above zero the player stops its own visualizer. */
  clients: number;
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

export function registerLiveOutput(deps: LiveOutputDeps): LiveOutputHandle {
  const settings = new LiveOutputSettingsFile(deps.settingsFile);
  let error: LiveOutputError | undefined = settings.readError ? "READ_FAILED" : undefined;
  if (settings.readError) deps.log(`settings unreadable, using defaults: ${settings.readError}`);
  let server: LiveOutputServer | undefined;
  /** The player's last scene: a server opened later (another port) starts with it. */
  let lastScene: string | undefined;
  let disposed = false;
  // Start and stop run one after another: quick toggles never leave two servers.
  let applying: Promise<void> = Promise.resolve();

  const state = (): LiveOutputState => ({
    ...settings.get(),
    listening: Boolean(server?.listening),
    clients: server?.clientCount ?? 0,
    ...(error ? { error } : {})
  });
  const publish = () => {
    const window = deps.getMainWindow();
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    window.webContents.send("live-output:state", state());
  };
  const apply = () => applying = applying.then(async () => {
    const wanted = settings.get();
    if (server && (disposed || !wanted.enabled || server.boundPort !== wanted.port)) {
      const previous = server;
      server = undefined;
      await previous.stop();
      deps.log("stopped");
    }
    if (!disposed && wanted.enabled && !server) {
      const next = new LiveOutputServer({
        distDir: deps.distDir,
        devUrl: deps.devUrl,
        log: deps.log,
        onClients: count => {
          if (server !== next) return;
          deps.log(`pages connected: ${count}`);
          publish();
        }
      });
      try {
        await next.start(wanted.port);
        if (disposed) await next.stop();
        else {
          server = next;
          if (lastScene) next.publishScene(lastScene);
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
  ipcMain.on("live-output:scene", (event, text: unknown) => {
    if (!trusted(event)) return;
    const data = liveSceneData(text);
    if (!data) return;
    lastScene = data;
    server?.publishScene(data);
  });
  ipcMain.on("live-output:frame", (event, frame: unknown) => {
    if (!server?.clientCount || !trusted(event)) return;
    const data = liveAudioData(frame);
    if (data) server.publishAudio(data);
  });

  return {
    start: () => { void apply(); },
    dispose: async () => {
      disposed = true;
      await apply();
    }
  };
}
