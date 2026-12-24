/**
 * Loads an ES-module-only package from the CommonJS main process.
 *
 * The main process is compiled to CommonJS, where TypeScript rewrites
 * `import("x")` into `require("x")`. Electron 45's Node (24) can require() an
 * ES module, but not one with a top-level await anywhere in it (Electron 33's
 * Node 20.18 could require none). A Function body is not seen by the
 * compiler, so the import() inside it stays a real dynamic import. Node
 * resolves the specifier from this module's location (proved under
 * ELECTRON_RUN_AS_NODE with the working directory elsewhere), so packages in
 * the app's node_modules are found wherever the app was started from.
 *
 * Nothing calls this while the app starts: providers load their packages on
 * first use only.
 */
const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<unknown>;

export function importEsm<T>(specifier: string): Promise<T> {
  return nativeImport(specifier) as Promise<T>;
}
