/**
 * Online covers come straight from the platforms' CDNs as plain <img>s (no
 * proxy, no pixel reads). Each one is asked for near the size it is shown at,
 * in a few fixed steps so a cover reused at a similar size hits the cache.
 */
const ARTWORK_STEPS = [120, 240, 360, 480, 720, 1080] as const;

/** The smallest step at least `devicePixels` wide (1080 at most). */
export function artworkStep(devicePixels: number) {
  const wanted = Number.isFinite(devicePixels) && devicePixels > 0 ? devicePixels : ARTWORK_STEPS[2];
  return ARTWORK_STEPS.find(step => step >= wanted) ?? ARTWORK_STEPS[ARTWORK_STEPS.length - 1];
}

const NETEASE_IMAGE = /(^|\.)music\.126\.net$/i;
const GOOGLE_IMAGE = /^(lh\d\.googleusercontent\.com|yt\d\.ggpht\.com|yt\d\.googleusercontent\.com)$/i;

/**
 * `url` resized for `devicePixels` where the host names the size in the
 * address: NetEase `?param=NyN` (the size parameter its own web player uses;
 * not checked against every image host), Google's square `=wN-hN` suffix.
 * Other addresses (YouTube video stills, Kugou's fixed 480 px) are kept.
 * Anything but https gives "", and the caller shows a placeholder.
 */
export function sizedArtworkUrl(url: string | undefined, devicePixels: number) {
  if (!url || !/^https:\/\//i.test(url)) return "";
  let parsed: URL;
  try { parsed = new URL(url); } catch { return ""; }
  const step = artworkStep(devicePixels);
  if (NETEASE_IMAGE.test(parsed.hostname)) {
    parsed.searchParams.set("param", `${step}y${step}`);
    return parsed.toString();
  }
  if (GOOGLE_IMAGE.test(parsed.hostname))
    return url.replace(/=w(\d+)-h(\d+)(-[^=/]*)?$/, (match, width: string, height: string, rest = "") =>
      width === height ? `=w${step}-h${step}${rest}` : match);
  return url;
}

/** A stable hue for a cover without artwork, from its title, so the same playlist keeps its colour. */
export function placeholderHue(seed: string) {
  // FNV-1a: titles that differ only in their last character ("Song 1", "Song 2") still get far-apart hues.
  let hash = 0x811c9dc5;
  for (const char of seed) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return (hash >>> 0) % 360;
}
