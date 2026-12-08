import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

export type AssociationKind = "audio" | "video";
export interface AssociationKindState { registered: boolean; total: number; default: number; choice: boolean | null }
export type AssociationState =
  | { available: false }
  | { available: true; audio: AssociationKindState; video: AssociationKindState };
export type AssociationResult = { ok: true; state: AssociationState } | { ok: false; error: string; state?: AssociationState };

export interface FileAssociationIpcDeps {
  getMainWindow(): BrowserWindow | null;
  /** Only the installed ASTRELIS.exe can be registered (not the source build's electron.exe). */
  available(): boolean;
  /** Runs build/file-associations.ps1 with these arguments and resolves with its stdout. */
  run(args: string[]): Promise<string>;
  openExternal(url: string): Promise<void>;
  executable(): string;
  language(): string;
  log(message: string): void;
}

const KINDS: Record<AssociationKind, { script: string; registeredApp: string }> = {
  audio: { script: "Audio", registeredApp: "ASTRELIS Audio" },
  video: { script: "Video", registeredApp: "ASTRELIS Video" }
};

/** Windows Settings -> Default apps, opened at ASTRELIS's audio or video entry (Windows 11; older builds show the list). */
export function defaultAppsUrl(kind: AssociationKind) {
  return `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(KINDS[kind].registeredApp)}`;
}

const isKind = (value: unknown): value is AssociationKind => value === "audio" || value === "video";

function kindState(value: unknown): AssociationKindState | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const count = (entry: unknown) => typeof entry === "number" && Number.isInteger(entry) && entry >= 0 ? entry : null;
  const total = count(item.total), current = count(item.default);
  if (typeof item.registered !== "boolean" || total === null || current === null) return null;
  return { registered: item.registered, total, default: Math.min(current, total), choice: typeof item.choice === "boolean" ? item.choice : null };
}

/** Parses the script's Status output; anything unexpected is an error rather than a guess. */
export function parseAssociationState(stdout: string): AssociationState {
  const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
  const audio = kindState(parsed?.audio), video = kindState(parsed?.video);
  if (!audio || !video) throw new Error("Unexpected association status");
  return { available: true, audio, video };
}

/**
 * Settings -> Default player. Registers or removes ASTRELIS as an audio / video
 * player for the current user, and opens Windows' default-apps page where the
 * user makes it the default (Windows does not let a program do that itself).
 * One script run at a time; only the main window's top frame may ask.
 */
export function registerFileAssociationIpc(deps: FileAssociationIpcDeps) {
  const trusted = (event: IpcMainInvokeEvent) => {
    const window = deps.getMainWindow();
    return Boolean(window) && event.sender === window!.webContents && event.senderFrame === window!.webContents.mainFrame;
  };
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>) => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };
  const status = async (): Promise<AssociationState> => deps.available()
    ? parseAssociationState(await deps.run(["-Action", "Status", "-Executable", deps.executable()]))
    : { available: false };
  const failure = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    deps.log("File association failed: " + message);
    return message.trim().slice(0, 300) || "FAILED";
  };
  const change = (action: "Register" | "Unregister", kind: AssociationKind) => serial(async (): Promise<AssociationResult> => {
    if (!deps.available()) return { ok: false, error: "UNAVAILABLE", state: { available: false } };
    try {
      await deps.run(["-Action", action, "-Kinds", KINDS[kind].script, "-Executable", deps.executable(), "-Language", deps.language()]);
    } catch (error) {
      const message = failure(error);
      try { return { ok: false, error: message, state: await status() }; } catch { return { ok: false, error: message }; }
    }
    if (action === "Register") {
      try { await deps.openExternal(defaultAppsUrl(kind)); } catch (error) { failure(error); }
    }
    try { return { ok: true, state: await status() }; } catch (error) { return { ok: false, error: failure(error) }; }
  });

  ipcMain.handle("file-association:state", event => {
    if (!trusted(event)) return { ok: false, error: "FORBIDDEN" } satisfies AssociationResult;
    return serial(async (): Promise<AssociationResult> => {
      try { return { ok: true, state: await status() }; } catch (error) { return { ok: false, error: failure(error) }; }
    });
  });
  ipcMain.handle("file-association:register", (event, kind: unknown) => {
    if (!trusted(event) || !isKind(kind)) return { ok: false, error: "FORBIDDEN" } satisfies AssociationResult;
    return change("Register", kind);
  });
  ipcMain.handle("file-association:unregister", (event, kind: unknown) => {
    if (!trusted(event) || !isKind(kind)) return { ok: false, error: "FORBIDDEN" } satisfies AssociationResult;
    return change("Unregister", kind);
  });
  ipcMain.handle("file-association:open-settings", async (event, kind: unknown) => {
    if (!trusted(event) || !isKind(kind) || !deps.available()) return false;
    try { await deps.openExternal(defaultAppsUrl(kind)); return true; } catch (error) { failure(error); return false; }
  });
}
