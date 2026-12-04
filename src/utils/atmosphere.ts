export interface AtmosphereSettings {
  coverColors: boolean;
  glassEdges: boolean;
  orbitParticles: boolean;
  trackTransition: boolean;
  intensity: number;
  response: number;
}
export const atmosphereDefaults: AtmosphereSettings = {
  coverColors: true, glassEdges: true, orbitParticles: false,
  trackTransition: true, intensity: .3, response: 1.6
};
export function normalizeAtmosphere(input: unknown): AtmosphereSettings {
  const base = { ...atmosphereDefaults };
  if (!input || typeof input !== "object") return base;
  const value = input as Record<string, unknown>;
  for (const key of Object.keys(base) as Array<keyof AtmosphereSettings>) {
    if (key === "response") {
      if (typeof value.response === "number" && Number.isFinite(value.response)) base.response = Math.max(0, Math.min(3, value.response));
    } else if (key === "intensity") {
      if (typeof value[key] === "number" && Number.isFinite(value[key])) base.intensity = Math.max(0, Math.min(1, value[key]));
    } else if (typeof value[key] === "boolean") base[key] = value[key];
  }
  // Prefer the existing reflection choice; old breathing-only profiles migrate here.
  if (typeof value.glassEdges !== "boolean" && typeof value.breathing === "boolean") base.glassEdges = value.breathing;
  return base;
}
/**
 * Glass surfaces that carry the pointer reflection (surfaces.css draws it).
 * Library results are left out: their reflection is switched off.
 */
export const LIT_SURFACES = [
  ".panel", ".setting-card", ".device-card", ".theme-card", ".settings-list > label",
  ".appearance-controls > label", ".appearance-animation-module", ".gpu-render-module",
  ".atmosphere-settings", ".playlist-table", ".library-command", ".library-summary > div",
  ".library-stat", ".library-search", ".online-browser", ".vst-browser", ".vst-chain", ".channel-strip-popover"
].join(", ");
/**
 * The artwork's two leading colours (by area, favouring vivid ones), or the
 * fallback. Pixels are grouped in coarse boxes, but each group reports the
 * average of its own pixels rather than the box's centre, so a red cover
 * gives its red and not a greyer box midpoint.
 */
export function coverPalette(pixels: ArrayLike<number>, fallback: string): [string, string] {
  const bins = new Map<number, { sum: [number, number, number]; count: number; weight: number }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
    const hi = Math.max(red, green, blue), lo = Math.min(red, green, blue);
    if (hi < 40 || lo > 225 || hi - lo < 24) continue;
    const key = (red >> 5) << 6 | (green >> 5) << 3 | blue >> 5;
    const bin = bins.get(key) ?? { sum: [0, 0, 0], count: 0, weight: 0 };
    bin.sum[0] += red; bin.sum[1] += green; bin.sum[2] += blue;
    bin.count += 1;
    bin.weight += 1 + (hi - lo) / 255;
    bins.set(key, bin);
  }
  const colors = [...bins.values()]
    .map(bin => ({ rgb: bin.sum.map(total => Math.round(total / bin.count)), weight: bin.weight }))
    .sort((a, b) => b.weight - a.weight);
  if (!colors.length) return [fallback, fallback];
  const first = colors[0].rgb;
  const second = colors.find(c => c.rgb.reduce((sum, v, i) => sum + Math.abs(v - first[i]), 0) > 100)?.rgb;
  const css = (rgb: number[]) => `rgb(${rgb.join(", ")})`;
  return [css(first), second ? css(second) : fallback];
}
