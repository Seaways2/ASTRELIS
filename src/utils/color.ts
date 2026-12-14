/** Returns a vivid complementary hue for meter peak indication. */
export function contrastPeakColor(color: string) {
  const normalized = color.trim().replace(/^#/, "");
  const source = normalized.length === 3
    ? normalized.split("").map(part => part + part).join("")
    : normalized.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(source)) return "hsl(350 95% 64%)";

  const [red, green, blue] = [0, 2, 4].map(offset => parseInt(source.slice(offset, offset + 2), 16) / 255);
  const maximum = Math.max(red, green, blue);
  const minimum = Math.min(red, green, blue);
  const delta = maximum - minimum;
  let hue = 0;
  if (delta) {
    if (maximum === red) hue = 60 * (((green - blue) / delta) % 6);
    else if (maximum === green) hue = 60 * ((blue - red) / delta + 2);
    else hue = 60 * ((red - green) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return `hsl(${Math.round((hue + 180) % 360)} 95% 62%)`;
}

type Rgb = [number, number, number];

/** Parses "#rgb", "#rrggbb" or "rgb(r g b)" / "rgb(r, g, b)"; undefined otherwise. */
export function parseColor(color: string): Rgb | undefined {
  const text = color.trim();
  const hex = text.replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return hex.split("").map(part => parseInt(part + part, 16)) as Rgb;
  if (/^[0-9a-f]{6}$/i.test(hex)) return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(text);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : undefined;
}

const luminance = ([red, green, blue]: Rgb) => {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : Math.pow((value + .055) / 1.055, 2.4);
  };
  return .2126 * linear(red) + .7152 * linear(green) + .0722 * linear(blue);
};

/** WCAG contrast ratio between two colours (1–21). */
export function contrastRatio(a: Rgb, b: Rgb) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + .05) / (dark + .05);
}

/**
 * The surface the dark theme's accent text sits on: the window backing
 * (#080e11) under a panel's glass fill, a little lighter so a translucent
 * window over a brighter desktop still reads.
 */
export const DARK_THEME_SURFACE = "rgb(16 26 31)";

type Lab = [number, number, number];

const toHex = (rgb: Rgb) => `#${rgb.map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0")).join("")}`;

const toLinear = (channel: number) => {
  const value = Math.max(0, Math.min(255, channel)) / 255;
  return value <= .04045 ? value / 12.92 : Math.pow((value + .055) / 1.055, 2.4);
};
const fromLinear = (value: number) => 255 * (value <= .0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - .055);

/** Interpolate display channels in linear light before re-encoding for Canvas or GL. */
export function blendLight(from: number, to: number, amount: number) {
  return Math.round(fromLinear(toLinear(from) * (1 - amount) + toLinear(to) * amount));
}

/** sRGB (0-255) to OKLab (Björn Ottosson's matrices). */
function rgbToOklab([red, green, blue]: Rgb): Lab {
  const [r, g, b] = [red, green, blue].map(toLinear);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [
    .2104542553 * l + .7936177850 * m - .0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .8086757660 * s
  ];
}

/** OKLab to linear sRGB; the channels may fall outside 0-1 (out of gamut). */
function oklabToLinear([lightness, a, b]: Lab): Lab {
  const l = (lightness + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (lightness - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (lightness - .0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.7076147010 * s
  ];
}

const inGamut = (linear: Lab) => linear.every(value => value >= -.0005 && value <= 1.0005);

/**
 * The colour at OKLCH lightness `lightness` and hue `hue`, with as much of
 * `chroma` as sRGB can show there: the chroma is reduced, never the hue.
 */
function fromOklch(lightness: number, chroma: number, hue: number): Rgb {
  const L = Math.max(0, Math.min(1, lightness));
  const at = (c: number): Lab => [L, c * Math.cos(hue), c * Math.sin(hue)];
  let linear = oklabToLinear(at(chroma));
  if (!inGamut(linear)) {
    let low = 0, high = chroma;
    for (let step = 0; step < 18; step++) {
      const middle = (low + high) / 2;
      if (inGamut(oklabToLinear(at(middle)))) low = middle; else high = middle;
    }
    linear = oklabToLinear(at(low));
  }
  return linear.map(value => Math.round(fromLinear(Math.max(0, Math.min(1, value))))) as Rgb;
}

/** OKLCH of an sRGB triple (0-255): lightness 0-1, chroma and hue in degrees. */
export function oklchOfRgb(rgb: Rgb): [number, number, number] {
  const [L, a, b] = rgbToOklab(rgb);
  return [L, Math.hypot(a, b), (Math.atan2(b, a) * 180 / Math.PI + 360) % 360];
}

/** The sRGB colour (0-255) at an OKLCH lightness, chroma and hue (degrees); the chroma shrinks to fit sRGB, the hue never moves. */
export function rgbOfOklch(lightness: number, chroma: number, hueDegrees: number): Rgb {
  return fromOklch(lightness, chroma, hueDegrees * Math.PI / 180);
}

/** OKLCH of a colour: lightness 0-1, chroma (0 to about .37) and hue in degrees; undefined if unparseable. */
export function toOklch(color: string): [number, number, number] | undefined {
  const rgb = parseColor(color);
  if (!rgb) return undefined;
  const [L, a, b] = rgbToOklab(rgb);
  const hue = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  return [L, Math.hypot(a, b), hue];
}

/**
 * The accent as the interface can use it for text, icons and outlines. On the
 * light window a pale accent (Ice Blue, Monochrome, a light custom colour) is
 * darkened; on the dark window a deep one (a dark blue) is lifted. Only the
 * perceptual lightness (OKLCH L) moves, just until the colour reaches `ratio`
 * against `surface`; the hue stays and the chroma is kept as far as sRGB
 * allows, so amber stays amber instead of turning khaki. An accent that
 * already reads well is returned unchanged.
 */
export function readableAccent(accent: string, surface: string, ratio = 4.5) {
  const color = parseColor(accent);
  const background = parseColor(surface);
  if (!color || !background) return accent;
  if (contrastRatio(color, background) >= ratio) return accent;
  const [lightness, a, b] = rgbToOklab(color);
  const chroma = Math.hypot(a, b);
  const hue = Math.atan2(b, a);
  // Move away from the surface, towards whichever end can contrast more with it.
  const darken = contrastRatio([0, 0, 0], background) >= contrastRatio([255, 255, 255], background);
  let fails = lightness, passes = darken ? 0 : 1;
  let best = fromOklch(passes, chroma, hue);
  for (let step = 0; step < 22; step++) {
    const middle = (fails + passes) / 2;
    const candidate = fromOklch(middle, chroma, hue);
    if (contrastRatio(candidate, background) >= ratio) { passes = middle; best = candidate; } else fails = middle;
  }
  return toHex(best);
}

/** A colour between `from` and `to` (amount 0-1), mixed in OKLab so the halfway colour is not muddy; hex out. */
export function mixColors(from: string, to: string, amount: number) {
  const start = parseColor(from), end = parseColor(to);
  if (!start || !end) return amount < .5 ? from : to;
  const t = Math.max(0, Math.min(1, amount));
  const [a, b] = [rgbToOklab(start), rgbToOklab(end)];
  const mixed = a.map((value, index) => value + (b[index] - value) * t) as Lab;
  return toHex(oklabToLinear(mixed).map(value => fromLinear(Math.max(0, Math.min(1, value)))) as Rgb);
}

/**
 * An accent taken from artwork colours (most important first): the first one
 * with real colour in it, kept in a lightness band that reads as light on the
 * dark window and with a little chroma added to a muted one. Grey artwork
 * gives undefined, so the chosen accent stays.
 */
export function coverAccent(colors: readonly string[]): string | undefined {
  const candidates = colors.map(toOklch).filter((value): value is [number, number, number] => Boolean(value));
  const vivid = candidates.find(([, chroma]) => chroma >= .05)
    ?? candidates.filter(([, chroma]) => chroma >= .035).sort((x, y) => y[1] - x[1])[0];
  if (!vivid) return undefined;
  const [lightness, chroma, hue] = vivid;
  return toHex(fromOklch(Math.max(.62, Math.min(.86, lightness)), Math.max(chroma, .09), hue * Math.PI / 180));
}

/**
 * The colours shown on the way from `from` to `to` in `steps` writes (eased,
 * mixed in OKLab); the last frame is exactly `to`. Colour changes are written
 * in a few steps rather than every frame: each write repaints whatever uses them.
 */
export function colorStepFrames(from: readonly string[], to: readonly string[], steps: number): string[][] {
  const count = Math.max(1, Math.round(steps));
  return Array.from({ length: count }, (_, index) => {
    if (index === count - 1) return [...to];
    const t = (index + 1) / count;
    const eased = t * t * (3 - 2 * t);
    return to.map((color, slot) => mixColors(from[slot] ?? color, color, eased));
  });
}
