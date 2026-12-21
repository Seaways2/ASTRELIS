import fs from "node:fs";
import path from "node:path";
import { LIVE_OUTPUT_DEFAULT_PORT } from "./liveOutputProtocol";

// The live output switch and port, in userData/live-output.json. The same
// pattern as desktopPreferences.ts (checked fields, write-then-rename), kept
// in its own file because opening the port is asynchronous and may fail
// (port taken) without undoing the saved choice: the next start tries again.

export interface LiveOutputSettings {
  /** Off by default: no port is opened and the player sends nothing. */
  enabled: boolean;
  /** 127.0.0.1 only. Fixed, so the links saved in OBS keep working. */
  port: number;
}

export const defaultLiveOutputSettings: Readonly<LiveOutputSettings> = Object.freeze({
  enabled: false,
  port: LIVE_OUTPUT_DEFAULT_PORT
});

const validPort = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535;

export function normalizeLiveOutputSettings(value: unknown): LiveOutputSettings {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    enabled: input.enabled === true,
    port: validPort(input.port) ? input.port : LIVE_OUTPUT_DEFAULT_PORT
  };
}

export function validateLiveOutputPatch(value: unknown): Partial<LiveOutputSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID");
  const patch: Partial<LiveOutputSettings> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "enabled" && typeof item === "boolean") patch.enabled = item;
    else if (key === "port" && validPort(item)) patch.port = item;
    else throw new Error("INVALID");
  }
  return patch;
}

export class LiveOutputSettingsFile {
  private settings: LiveOutputSettings = { ...defaultLiveOutputSettings };
  /** Set when a saved file could not be read; it is kept until a valid update replaces it. */
  readonly readError: string | undefined;

  constructor(private readonly filePath: string) {
    let readError: string | undefined;
    try {
      this.settings = normalizeLiveOutputSettings(JSON.parse(fs.readFileSync(filePath, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        readError = error instanceof Error ? error.message : String(error);
    }
    this.readError = readError;
  }

  get(): LiveOutputSettings {
    return { ...this.settings };
  }

  /** Throws INVALID for a bad patch; a failed write keeps the previous file and settings. */
  update(value: unknown): LiveOutputSettings {
    const next = { ...this.settings, ...validateLiveOutputPatch(value) };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(next, null, 2), "utf8");
      fs.renameSync(temporaryPath, this.filePath);
    } finally {
      try { fs.unlinkSync(temporaryPath); } catch { /* Already renamed or never created. */ }
    }
    this.settings = next;
    return this.get();
  }
}
