/** What the player shows about updates. `version` is set once a newer release is known. */
export interface UpdateState {
  status: "idle" | "checking" | "current" | "available" | "failed";
  current: string;
  version?: string;
}

const LATEST_RELEASE_API = "https://api.github.com/repos/Seaways2/ASTRELIS/releases/latest";
/** The page the user downloads from: fixed, never an address taken from the answer. */
export const RELEASE_PAGE = "https://github.com/Seaways2/ASTRELIS/releases/latest";
const TIMEOUT_MS = 15_000;
/** Out of the way of the window's own start. */
const STARTUP_DELAY_MS = 10_000;

type Version = readonly [number, number, number];

/** "v2.20.50" or "2.20.50"; anything else (a pre-release, a stray tag) is not a version. */
export function parseVersion(value: unknown): Version | null {
  const match = typeof value === "string" ? /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(value.trim()) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function isNewer(candidate: Version, current: Version) {
  for (let index = 0; index < 3; index += 1) {
    if (candidate[index] !== current[index]) return candidate[index] > current[index];
  }
  return false;
}

export interface UpdateCheckOptions {
  currentVersion: string;
  /** The user's switch; it only stops the check at startup, not one asked for in the settings. */
  enabled(): boolean;
  fetch(url: string, init: RequestInit): Promise<Response>;
  onChange(state: UpdateState): void;
  log(message: string): void;
}

/**
 * Asks GitHub for the newest release's version number, shortly after startup
 * and when the user asks. It downloads and installs nothing: the player shows
 * that there is a new version and opens the release page.
 */
export class UpdateCheck {
  private state: UpdateState;
  private running: Promise<UpdateState> | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: UpdateCheckOptions) {
    this.state = { status: "idle", current: options.currentVersion };
  }

  get() { return this.state; }

  start() {
    this.timer = setTimeout(() => { if (this.options.enabled()) void this.check(); }, STARTUP_DELAY_MS);
    this.timer.unref?.();
  }

  dispose() { clearTimeout(this.timer); }

  /** One request at a time: asking again while one runs waits for the same answer. */
  check(): Promise<UpdateState> {
    this.running ??= this.request().finally(() => { this.running = null; });
    return this.running;
  }

  private publish(status: UpdateState["status"], version?: string) {
    this.state = { status, current: this.options.currentVersion, ...(version ? { version } : {}) };
    this.options.onChange(this.state);
    return this.state;
  }

  private async request() {
    this.publish("checking");
    try {
      const response = await this.options.fetch(LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const release = await response.json() as { tag_name?: unknown } | null;
      const latest = parseVersion(release?.tag_name), current = parseVersion(this.options.currentVersion);
      if (!latest || !current) throw new Error("unexpected version");
      return isNewer(latest, current) ? this.publish("available", latest.join(".")) : this.publish("current");
    } catch (error) {
      this.options.log("Update check failed: " + (error instanceof Error ? error.message : String(error)));
      return this.publish("failed");
    }
  }
}
