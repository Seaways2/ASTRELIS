/**
 * Adapted from folia-major (https://github.com/chthollyphile/folia-major), AGPL-3.0:
 * sources/ytm/main/poToken.cjs.
 *
 * YouTube's audio servers answer its web player only when the request carries
 * a "proof of origin" token made by Google's BotGuard script; without one they
 * answer 403. BotGuard is third-party code that changes without notice, so it
 * runs in the sandbox page (sandbox.ts), never in this process. The two
 * requests around it (fetch the challenge, trade the answer for an integrity
 * token) are made from here, and only finished tokens leave the page.
 */
import type { FetchLike } from "./network";

/** The key YouTube's web player names itself with when it asks for a BotGuard challenge. */
const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const SIGNALS = "__auralisYtSignals";
const MINT = "__auralisYtMint";
/** Google says how long its integrity token lasts; this stands in when it does not. */
const DEFAULT_LIFETIME_MS = 6 * 60 * 60 * 1000;
/** Every track waits for the set-up, so a request with no answer is given up. */
const REQUEST_LIMIT_MS = 15_000;

/** The parts of bgutils-js this file uses (its "botguard" and "utils" entry points). */
export interface BotGuardLibrary {
  getChallenge(config: { fetchFunction: FetchLike; requestKey: string; useYouTubeAPI?: boolean }): Promise<{
    program?: string;
    globalName?: string;
    interpreterJavascript?: { privateDoNotAccessOrElseSafeScriptWrappedValue?: string };
  }>;
  buildURL(endpointName: string, useYouTubeAPI?: boolean): string;
  getHeaders(): Record<string, string>;
}

/** Page script: starts the BotGuard program and resolves to its answer; the minter factory stays in the page. */
const runProgram = (challenge: { program: string; globalName: string }) => `(async () => {
  const vm = globalThis[${JSON.stringify(challenge.globalName)}];
  if (!vm || typeof vm.a !== 'function') throw new Error('BotGuard is unavailable');
  let started;
  const functions = new Promise(resolve => { started = resolve; });
  const quiet = () => {};
  await vm.a(${JSON.stringify(challenge.program)}, snapshot => started(snapshot), true, undefined, quiet, [[], []], undefined, false, [quiet, quiet, quiet, quiet, quiet]);
  const snapshot = await functions;
  const signals = [];
  const answer = await new Promise(resolve => snapshot(resolve, [undefined, undefined, signals, undefined]));
  globalThis.${SIGNALS} = signals;
  return answer;
})()`;

/** Page script: turns the integrity token into a function that mints a token for one binding. */
const installMinter = (integrityToken: string) => `(async () => {
  const standard = ${JSON.stringify(integrityToken)}.split('-').join('+').split('_').join('/').split('.').join('=');
  const mint = await globalThis.${SIGNALS}[0](Uint8Array.from(atob(standard), char => char.charCodeAt(0)));
  if (typeof mint !== 'function') throw new Error('BotGuard returned no minter');
  globalThis.${MINT} = async binding => {
    const bytes = await mint(new TextEncoder().encode(binding));
    return btoa(String.fromCharCode(...bytes)).split('+').join('-').split('/').join('_');
  };
  return true;
})()`;

/** Page script: null when the page holds no minter (it was replaced since the last set-up). */
const mintIn = (binding: string) => `(typeof globalThis.${MINT} === 'function' ? globalThis.${MINT}(${JSON.stringify(binding)}) : null)`;

export interface TokenMinterDeps {
  /** Reaches www.youtube.com (the API fetch). */
  fetch: FetchLike;
  /** Runs one script in the sandbox page and resolves to its structured-cloneable result. */
  evaluate(code: string): Promise<unknown>;
  loadLibrary(): Promise<BotGuardLibrary>;
  now?: () => number;
}

export interface TokenMinter {
  /** A token bound to `binding` (a video id): it unlocks that track's audio only. */
  mint(binding: string): Promise<string>;
  /** Forgets the set-up, e.g. after the sandbox page was replaced. */
  reset(): void;
}

export function createTokenMinter({ fetch, evaluate, loadLibrary, now = Date.now }: TokenMinterDeps): TokenMinter {
  type Holder = { ready: Promise<void>; until: number | null };
  let current: Holder | null = null;
  const ask: FetchLike = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(REQUEST_LIMIT_MS) });

  // Both requests go to www.youtube.com, like the web player's own.
  const setUp = async () => {
    const { getChallenge, buildURL, getHeaders } = await loadLibrary();
    const challenge = await getChallenge({ fetchFunction: ask, requestKey: REQUEST_KEY, useYouTubeAPI: true });
    const interpreter = challenge?.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
    if (!interpreter || !challenge.program || !challenge.globalName) throw new Error("BotGuard challenge is incomplete");
    await evaluate(`(() => { ${interpreter}\n })(); true`);
    const answer = await evaluate(runProgram({ program: challenge.program, globalName: challenge.globalName }));
    const response = await ask(buildURL("GenerateIT", true), {
      method: "POST", headers: getHeaders(), body: JSON.stringify([REQUEST_KEY, answer])
    });
    if (!response.ok) throw new Error(`BotGuard answer was refused (status ${response.status})`);
    const [integrityToken, lifetimeSeconds] = await response.json() as [unknown, unknown];
    if (typeof integrityToken !== "string" || !integrityToken) throw new Error("BotGuard returned no integrity token");
    await evaluate(installMinter(integrityToken));
    return Number(lifetimeSeconds) > 0 ? Number(lifetimeSeconds) * 1000 : DEFAULT_LIFETIME_MS;
  };

  // One set-up at a time, shared by concurrent callers, replaced at half the token's lifetime.
  const minter = () => {
    if (!current || (current.until !== null && now() >= current.until)) {
      const holder: Holder = { ready: Promise.resolve(), until: null };
      holder.ready = setUp().then(lifetimeMs => { holder.until = now() + lifetimeMs / 2; });
      holder.ready.catch(() => { if (current === holder) current = null; });
      current = holder;
    }
    return current;
  };

  return {
    async mint(binding) {
      let holder = minter();
      await holder.ready;
      let token = await evaluate(mintIn(binding));
      if (typeof token !== "string") {
        // The page was replaced (timeout, crash): set up again once.
        if (current === holder) current = null;
        holder = minter();
        await holder.ready;
        token = await evaluate(mintIn(binding));
      }
      if (typeof token !== "string" || !token) throw new Error("BotGuard minted no token");
      return token;
    },
    reset() { current = null; }
  };
}
