import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

type ModuleInfo = { isEntry: boolean; importers: readonly string[] } | null;

type GetModuleInfo = (id: string) => ModuleInfo;
/** Modules known to load at startup, per build. Only "yes" is cached: a "no" may be a cycle still being walked. */
const startupModules = new WeakMap<GetModuleInfo, Set<string>>();

/** Whether a module is loaded at startup: an entry, or statically imported by one that is. */
function loadedAtStartup(id: string, getModuleInfo: GetModuleInfo, visiting = new Set<string>()): boolean {
  let known = startupModules.get(getModuleInfo);
  if (!known) startupModules.set(getModuleInfo, known = new Set());
  if (known.has(id)) return true;
  if (visiting.has(id)) return false;
  visiting.add(id);
  const info = getModuleInfo(id);
  const eager = Boolean(info && (info.isEntry || info.importers.some(importer => loadedAtStartup(importer, getModuleInfo, visiting))));
  if (eager) known.add(id);
  return eager;
}

/**
 * What a built page may load. The dev server has no policy: it needs inline
 * scripts and a websocket for hot reload.
 */
const contentSecurityPolicy = (connect: string) => [
  "default-src 'none'",
  // blob: is the audio worklet AudioEngine builds from source text.
  "script-src 'self' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  // https: is online covers and avatars, which come from each service's own image hosts.
  "img-src 'self' data: blob: auralis-media: https:",
  "media-src 'self' data: blob: auralis-media: auralis-online: auralis-netease:",
  `connect-src 'self' data: blob: ${connect}`,
  "base-uri 'none'",
  "form-action 'none'"
].join("; ");

const appSources = "auralis-media: auralis-online: auralis-netease: https:";
// Each OBS page opens its stream on a host name of its own (src/live/liveStream.ts, ownStreamUrl).
const liveSources = "http://*.localhost:*";

const contentSecurityPolicyTag: Plugin = {
  name: "astrelis-content-security-policy",
  apply: "build",
  transformIndexHtml: (_html, page) => [{
    tag: "meta",
    attrs: { "http-equiv": "Content-Security-Policy", content: contentSecurityPolicy(page.path.endsWith("/live.html") ? liveSources : appSources) },
    injectTo: "head-prepend"
  }]
};

export default defineConfig({
  plugins: [react(), contentSecurityPolicyTag],
  base: "./",
  build: {
    outDir: "dist",
    rollupOptions: {
      // live.html: the OBS output page (src/live), served by main's LiveOutputServer.
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        live: fileURLToPath(new URL("./live.html", import.meta.url))
      },
      output: {
        // Third-party code changes rarely; keeping it apart from the app code
        // keeps the app chunk small. Only what startup loads anyway goes into
        // the vendor chunks: the per-format metadata parsers stay lazy.
        manualChunks(id, { getModuleInfo }) {
          if (!id.includes("node_modules") || !loadedAtStartup(id, getModuleInfo)) return undefined;
          if (/[\\/]node_modules[\\/](\.pnpm[\\/])?(react|react-dom|scheduler)[@\\/]/.test(id)) return "vendor-react";
          return "vendor";
        }
      }
    }
  }
});
