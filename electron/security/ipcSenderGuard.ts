import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

type GuardedIpc = Pick<IpcMain, "handle" | "on">;
type SenderEvent = Pick<IpcMainEvent | IpcMainInvokeEvent, "sender" | "senderFrame">;

/** What the embedded YouTube Music page's preload (online-preload.ts) sends; it may send nothing else. */
export const EMBEDDED_VIEW_CHANNELS: ReadonlySet<string> = new Set([
  "online:media-state", "online:play-intent", "online:analysis-frame", "online:analysis-reset"
]);

/** A frame inside the page. The app has none, so whatever sits in one is not the app. */
function fromSubframe(event: SenderEvent) {
  try { return Boolean(event.senderFrame?.parent); }
  // The frame is already gone (a message sent while the page unloads, such as
  // the last queue save). The sender itself has been checked.
  catch { return false; }
}

/**
 * Makes every channel registered from here on answer only the app's own window,
 * so a new handler is covered without having to remember the check. Handlers
 * with stricter checks of their own keep them.
 */
export function guardIpcSenders(ipc: GuardedIpc, options: {
  getMainContents(): WebContents | undefined;
  getEmbeddedContents(): WebContents | undefined;
  onRejected(channel: string): void;
}) {
  const allowed = (channel: string, event: SenderEvent) => {
    const expected = EMBEDDED_VIEW_CHANNELS.has(channel) ? options.getEmbeddedContents() : options.getMainContents();
    return Boolean(expected) && event.sender === expected && !fromSubframe(event);
  };
  // Once per channel: a page that keeps sending must not fill the log.
  const reported = new Set<string>();
  const reject = (channel: string) => {
    if (reported.has(channel)) return;
    reported.add(channel);
    options.onRejected(channel);
  };
  const handle = ipc.handle.bind(ipc), on = ipc.on.bind(ipc);
  ipc.handle = (channel, listener) => handle(channel, (event, ...args) => {
    if (allowed(channel, event)) return listener(event, ...args);
    reject(channel);
    return { ok: false, error: "UNTRUSTED_SENDER" };
  });
  ipc.on = (channel, listener) => on(channel, (event, ...args) => {
    if (allowed(channel, event)) listener(event, ...args);
    else reject(channel);
  });
}
