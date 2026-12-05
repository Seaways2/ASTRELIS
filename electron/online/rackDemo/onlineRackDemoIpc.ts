/**
 * ONLINE-RACK-DEMO (online music in the rack; how it fits together: README.md in this folder).
 *
 * "online-rack-demo:prepare" (provider, id, requestId?) →
 * { ok: true, path, preview } | { ok: false, error }. `path` is the decoded
 * WAV in userData/decoded-audio for the native host; replies never carry a
 * URL, header or credential, and failures reach the log redacted.
 * "online-rack-demo:cancel" (requestId) gives a prepare up when the renderer
 * moved on: the download and the decode stop once no request waits for them
 * (the waiting prepare answers { ok: false, error: "CANCELLED" }).
 * Deliberately not part of ONLINE_SOURCE_CHANNELS: removing the demo leaves
 * the source:* surface exactly as it was.
 */
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { OnlineError, onlineErrorCode, type OnlineErrorCode } from "../OnlineProvider";
import { redactOnlineCredentials } from "../redact";
import type { OnlineRegistry } from "../registry";
import { OnlineRackDemoCancelled, type OnlineRackDemoRequest } from "./onlineRackDemoCache";

export const ONLINE_RACK_DEMO_CHANNEL = "online-rack-demo:prepare";
export const ONLINE_RACK_DEMO_CANCEL_CHANNEL = "online-rack-demo:cancel";

export interface OnlineRackDemoIpcDeps {
  ipc: Pick<IpcMain, "handle">;
  registry: Pick<OnlineRegistry, "has" | "isEnabled" | "streamProvider" | "isValidMediaId">;
  /** OnlineRackDemoCache.acquire: a wait that release() gives up. */
  acquire(provider: string, id: string): OnlineRackDemoRequest;
  trustedCacheRequest(event: IpcMainInvokeEvent): boolean;
  writeLog(level: string, message: string): void;
}

// Expected outcomes the renderer explains itself (it falls back to web playback).
const QUIET: ReadonlySet<OnlineErrorCode> = new Set(["INVALID_INPUT", "DISABLED", "UNSUPPORTED", "LOGIN_REQUIRED"]);

/** A renderer's request number: a positive safe integer, or none (that prepare cannot be cancelled). */
const requestNumber = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : undefined;
const senderOf = (event: IpcMainInvokeEvent) => (event as { sender?: { id?: unknown } }).sender?.id ?? 0;

export function registerOnlineRackDemoIpc({ ipc, registry, acquire, trustedCacheRequest, writeLog }: OnlineRackDemoIpcDeps) {
  // "<sender>:<request>" → release of that request's wait.
  const waiting = new Map<string, () => void>();
  ipc.handle(ONLINE_RACK_DEMO_CHANNEL, async (event, provider: unknown, id: unknown, request?: unknown) => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    const number = requestNumber(request);
    const slot = number === undefined ? "" : `${senderOf(event)}:${number}`;
    try {
      if (!registry.has(provider)) throw new OnlineError("INVALID_INPUT", "unknown provider");
      // Enabled stream sources only: not the embedded YouTube page, not a switched-off source.
      if (!registry.streamProvider(provider))
        throw new OnlineError(registry.isEnabled(provider) ? "UNSUPPORTED" : "DISABLED", `${provider} is not an enabled stream source`);
      if (!registry.isValidMediaId(provider, id)) throw new OnlineError("INVALID_INPUT", "invalid media id");
      const wait = acquire(provider, id);
      if (slot) { waiting.get(slot)?.(); waiting.set(slot, wait.release); }
      try {
        const prepared = await wait.result;
        return { ok: true, path: prepared.path, preview: prepared.preview };
      } finally {
        if (slot && waiting.get(slot) === wait.release) waiting.delete(slot);
      }
    } catch (error) {
      if (error instanceof OnlineRackDemoCancelled) return { ok: false, error: "CANCELLED" };
      const code = onlineErrorCode(error);
      if (!QUIET.has(code)) {
        const detail = error instanceof Error ? error.message : String(error);
        writeLog("ERROR", redactOnlineCredentials(`Online rack demo prepare failed (${code}): ${detail}`));
      }
      return { ok: false, error: code };
    }
  });
  ipc.handle(ONLINE_RACK_DEMO_CANCEL_CHANNEL, (event, request: unknown) => {
    if (!trustedCacheRequest(event)) return { ok: false, error: "UNTRUSTED_SENDER" };
    const number = requestNumber(request);
    if (number === undefined) return { ok: false, error: "INVALID_INPUT" };
    const slot = `${senderOf(event)}:${number}`;
    const release = waiting.get(slot);
    waiting.delete(slot);
    release?.();
    return { ok: true };
  });
}
