/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/sandbox.cjs.
 *
 * YouTube's stream URLs are unlocked by code from its own player script, and
 * PoTokens by Google's BotGuard script. Both are third-party code that changes
 * without notice, so neither ever runs in the main process or any Node
 * context: they run in one hidden, sandboxed page with no Node, no preload and
 * no network (electronHost.ts builds it; electronNet.ts locks down its session). This file is the part
 * around that page that does not need Electron: one page at a time, created on
 * first use, replaced when it stops answering, gone on destroy().
 */

/** The page as this file uses it; electronHost.ts wraps a hidden BrowserWindow. */
export interface SandboxPage {
  /** Runs a script in the page's main world and resolves to its (structured-cloneable) result. */
  run(code: string): Promise<unknown>;
  isDestroyed(): boolean;
  destroy(): void;
}

export interface YouTubeSandbox {
  evaluate(code: string): Promise<unknown>;
  /** Closes the page; the next evaluate() opens a new one unless the sandbox is closed for good. */
  destroy(): void;
  /** True while a page is open or opening (for tests and the log). */
  readonly open: boolean;
}

export interface SandboxOptions {
  /** Creates and loads the page (lazily, on the first evaluate()). */
  openPage(): Promise<SandboxPage>;
  /** False once the app is quitting: no new page is opened then. */
  isAllowed?: () => boolean;
  /** A page that crashed or loops never answers; it is replaced on the next call. */
  timeoutMs?: number;
}

export function createYouTubeSandbox({ openPage, isAllowed = () => true, timeoutMs = 15_000 }: SandboxOptions): YouTubeSandbox {
  let opening: Promise<SandboxPage> | null = null;

  // One page at a time, shared by concurrent callers.
  const ensure = () => {
    if (!opening) {
      const attempt = openPage();
      opening = attempt;
      attempt.catch(() => { if (opening === attempt) opening = null; });
    }
    return opening;
  };

  const close = (attempt: Promise<SandboxPage>) => {
    if (opening === attempt) opening = null;
    attempt.then(page => { if (!page.isDestroyed()) page.destroy(); }).catch(() => undefined);
  };

  return {
    async evaluate(code) {
      if (!isAllowed()) throw new Error("YouTube sandbox is closed");
      let attempt = ensure();
      let page = await attempt;
      if (page.isDestroyed()) {
        if (opening === attempt) opening = null;
        attempt = ensure();
        page = await attempt;
      }
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([
          page.run(code),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              close(attempt);
              reject(new Error("YouTube sandbox did not answer"));
            }, timeoutMs);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    destroy() {
      if (opening) close(opening);
    },
    get open() { return opening !== null; }
  };
}
