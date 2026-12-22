/** electron/liveOutput/liveOutputProtocol.ts LIVE_OUTPUT_DEFAULT_PORT: the link saved in OBS. */
export const LIVE_OUTPUT_DEFAULT_PORT = 41800;

/** The output pages, each its own OBS browser source (electron/liveOutput/LiveOutputServer.ts LIVE_PAGES). */
export const LIVE_PAGES = ["visualizer", "lyrics", "nowplaying"] as const;
export type LivePage = typeof LIVE_PAGES[number];

/** The OBS browser source link of a page. */
export const livePageUrl = (port: number, page: LivePage) => `http://127.0.0.1:${port}/live/${page}`;

/**
 * The music services' image hosts (and their subdomains): an https cover there
 * is loaded by the page itself; any other is sent as bytes. Same list as
 * electron/liveOutput/liveOutputProtocol.ts LIVE_COVER_HOSTS (main checks too).
 */
export const LIVE_COVER_HOSTS: readonly string[] = [
  "music.126.net", "kgimg.com", "kugou.com", "gtimg.cn", "qq.com", "qpic.cn", "qlogo.cn",
  "googleusercontent.com", "ggpht.com", "ytimg.com"
];

/** Whether the page may load this cover itself. */
export function isLiveCoverUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase();
    return LIVE_COVER_HOSTS.some(allowed => host === allowed || host.endsWith(`.${allowed}`));
  } catch { return false; }
}
