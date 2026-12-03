import fs from "node:fs";
import path from "node:path";

const UNRESOLVED_RETRY_MS = 5000;

function realPathOrUndefined(resolved: string) {
  try { return fs.realpathSync.native(resolved); }
  catch { return undefined; }
}

function canonical(input: string) {
  const resolved = path.resolve(input);
  return realPathOrUndefined(resolved) ?? resolved;
}

async function canonicalAsync(input: string) {
  const resolved = path.resolve(input);
  // fs.promises.realpath runs on the libuv pool, off the main thread.
  try { return await fs.promises.realpath(resolved); }
  catch { return resolved; }
}

/** Both paths must already be canonical: this does no disk access. */
function containedIn(candidate: string, canonicalRoot: string) {
  const relative = path.relative(canonicalRoot, candidate);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

export function pathIsContained(candidate: string, root: string) {
  return containedIn(canonical(candidate), canonical(root));
}

export function sameCanonicalPath(left: string, right: string) {
  return canonical(left) === canonical(right);
}

export class LocalMediaAccessPolicy {
  blocked?: (file: string) => boolean;
  /** Notified after a new explicit single-file grant is added. */
  onFileAuthorized?: (filePath: string) => void;
  // Canonical when registered: a check resolves only the requested path, once.
  // Re-resolving every root for every path (7–11 real-path lookups each) froze
  // the main process for 23 s restoring a 123-entry queue on a network drive.
  private readonly roots = new Set<string>();
  private readonly applicationDirectories = new Set<string>();
  private readonly authorizedFiles = new Set<string>();
  // Folders whose real path could not be read when registered (a network drive
  // not connected yet). They are tried again on a failed check until they resolve.
  private readonly unresolved = new Set<string>();

  private register(target: Set<string>, directory: string) {
    const resolved = path.resolve(directory), real = realPathOrUndefined(resolved);
    target.add(real ?? resolved);
    if (real === undefined) this.unresolved.add(resolved);
  }

  private settle(resolved: string, real: string | undefined) {
    if (real === undefined) return false;
    this.unresolved.delete(resolved);
    if (this.roots.has(resolved)) this.roots.add(real);
    if (this.applicationDirectories.has(resolved)) this.applicationDirectories.add(real);
    return true;
  }

  private contained(candidate: string) {
    for (const root of this.applicationDirectories) if (containedIn(candidate, root)) return true;
    for (const root of this.roots) if (containedIn(candidate, root)) return true;
    return false;
  }

  registerRoot(rootPath: string) {
    if (path.isAbsolute(rootPath)) this.register(this.roots, rootPath);
  }

  isRegisteredRoot(rootPath: string) {
    return path.isAbsolute(rootPath) && this.roots.has(canonical(rootPath));
  }

  registerApplicationDirectory(directory: string) {
    if (path.isAbsolute(directory)) this.register(this.applicationDirectories, directory);
  }

  authorizeFile(filePath: string) {
    if (!path.isAbsolute(filePath) || this.isAllowed(filePath)) return;
    try {
      if (!fs.statSync(filePath).isFile()) return;
      this.authorizedFiles.add(canonical(filePath));
    } catch { return; /* A missing file cannot be granted by an explicit-file capability. */ }
    this.onFileAuthorized?.(filePath);
  }

  hasExplicitGrant(filePath: string) {
    return typeof filePath === "string" && path.isAbsolute(filePath) && this.authorizedFiles.has(canonical(filePath));
  }

  isAllowed(filePath: string) {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return false;
    if (this.blocked?.(filePath)) return false;
    const candidate = canonical(filePath);
    if (this.authorizedFiles.has(candidate) || this.contained(candidate)) return true;
    if (!this.retryDue()) return false;
    let settled = false;
    for (const resolved of [...this.unresolved]) settled = this.settle(resolved, realPathOrUndefined(resolved)) || settled;
    return settled && this.contained(candidate);
  }

  // A queue of paths outside every root would otherwise retry an offline drive
  // once per path.
  private lastRetry = Number.NEGATIVE_INFINITY;
  private retryDue() {
    const now = performance.now();
    if (!this.unresolved.size || now - this.lastRetry < UNRESOLVED_RETRY_MS) return false;
    this.lastRetry = now;
    return true;
  }

  /** isAllowed without blocking the main process: for batches and protocol requests. */
  async isAllowedAsync(filePath: string) {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return false;
    if (this.blocked?.(filePath)) return false;
    const candidate = await canonicalAsync(filePath);
    if (this.authorizedFiles.has(candidate) || this.contained(candidate)) return true;
    if (!this.retryDue()) return false;
    let settled = false;
    for (const resolved of [...this.unresolved])
      settled = this.settle(resolved, await fs.promises.realpath(resolved).catch(() => undefined)) || settled;
    return settled && this.contained(candidate);
  }

  /** Whether every path is allowed, checking at most `concurrency` at a time. */
  async allAllowedAsync(filePaths: readonly string[], concurrency = 8) {
    let cursor = 0, allowed = true;
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), filePaths.length) }, async () => {
      while (allowed && cursor < filePaths.length)
        if (!await this.isAllowedAsync(filePaths[cursor++])) allowed = false;
    }));
    return allowed;
  }
}

export function safeExternalUrl(value: string) {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function sameOriginNavigation(value: string, allowedOrigin?: string) {
  if (!allowedOrigin) return false;
  try { return new URL(value).origin === new URL(allowedOrigin).origin; }
  catch { return false; }
}
