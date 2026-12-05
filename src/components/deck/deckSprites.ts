import { mixColors, parseColor, toOklch } from "../../utils/color";

/**
 * Pre-rendered stars for the deck's star river (deckFlow.ts). Every star is a
 * drawImage of one of these, so a frame never builds a gradient or a blur.
 * They are rebuilt only when the colours or the theme change.
 */

/** Cross sprite: CROSS_SPRITE px square, arms CROSS_ARM px from the centre. */
export const CROSS_SPRITE = 64;
export const CROSS_ARM = 30;
/** Dot sprite: DOT_SPRITE px square; the visible dot is about half of it. */
export const DOT_SPRITE = 16;
/** Steps of the colour ramp from the first cover colour to the second. */
export const RAMP_STEPS = 9;

/** Grey artwork would give grey stars: chroma below this borrows nebula violet and cyan. */
const MIN_CHROMA = .04;
const FALLBACK: [string, string] = ["#8b6cff", "#4fd8e8"];
const INK = "#0e1c21";

export interface DeckSprites {
  /** Cross stars in the first and second colour, and in the accent. */
  cross: [CanvasImageSource, CanvasImageSource];
  accent: CanvasImageSource;
  /** Dots along the colour ramp (first colour … second colour). */
  dots: CanvasImageSource[];
  /** RAMP_STEPS colours from the first colour to the second (for lines). */
  ramp: string[];
  /** The accent as drawn (deepened on the light theme), for the reading arc. */
  accentColor: string;
  light: boolean;
}

type MakeCanvas = (size: number) => HTMLCanvasElement;

const rgba = (color: string, alpha: number) => {
  const rgb = parseColor(color) ?? [128, 128, 128];
  return `rgba(${rgb.map(Math.round).join(", ")}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
};

/** The two cover colours as the stars use them: a grey one is mixed with violet or cyan. */
export function deckColors(colors: readonly string[]): [string, string] {
  return [0, 1].map(index => {
    const color = colors[index] ?? colors[0] ?? FALLBACK[index];
    const lch = toOklch(color);
    if (!lch) return FALLBACK[index];
    return lch[1] < MIN_CHROMA ? mixColors(color, FALLBACK[index], .4) : color;
  }) as [string, string];
}

function cross(make: MakeCanvas, color: string, light: boolean) {
  const canvas = make(CROSS_SPRITE), context = canvas.getContext("2d");
  if (!context) return canvas;
  const h = CROSS_SPRITE / 2, arm = CROSS_ARM, waist = 2.2;
  const core = light ? mixColors(color, INK, .35) : "#f4fbff";
  let gradient = context.createRadialGradient(h, h, 0, h, h, arm * .55);
  gradient.addColorStop(0, rgba(color, light ? .32 : .5));
  gradient.addColorStop(1, rgba(color, 0));
  context.fillStyle = gradient;
  context.beginPath();
  context.arc(h, h, arm * .55, 0, Math.PI * 2);
  context.fill();
  gradient = context.createRadialGradient(h, h, 0, h, h, arm);
  gradient.addColorStop(0, core);
  gradient.addColorStop(.35, mixColors(core, color, .55));
  gradient.addColorStop(1, rgba(color, 0));
  context.fillStyle = gradient;
  // Four thin arms that taper from the centre: the curves pass close to it.
  context.beginPath();
  context.moveTo(h, h - arm);
  context.quadraticCurveTo(h + waist, h - waist, h + arm, h);
  context.quadraticCurveTo(h + waist, h + waist, h, h + arm);
  context.quadraticCurveTo(h - waist, h + waist, h - arm, h);
  context.quadraticCurveTo(h - waist, h - waist, h, h - arm);
  context.fill();
  context.fillStyle = core;
  context.beginPath();
  context.arc(h, h, 3.4, 0, Math.PI * 2);
  context.fill();
  return canvas;
}

function dot(make: MakeCanvas, color: string, light: boolean) {
  const canvas = make(DOT_SPRITE), context = canvas.getContext("2d");
  if (!context) return canvas;
  const h = DOT_SPRITE / 2, gradient = context.createRadialGradient(h, h, 0, h, h, h);
  gradient.addColorStop(0, light ? mixColors(color, INK, .3) : "#ffffff");
  gradient.addColorStop(.25, color);
  gradient.addColorStop(.5, rgba(color, .8));
  gradient.addColorStop(1, rgba(color, 0));
  context.fillStyle = gradient;
  context.fillRect(0, 0, DOT_SPRITE, DOT_SPRITE);
  return canvas;
}

/** Builds every sprite for two cover colours (already passed through deckColors) and the accent. */
export function buildDeckSprites(make: MakeCanvas, colors: readonly [string, string], accent: string, light: boolean): DeckSprites {
  // On the light theme the stars are drawn normally (not added), so they are deepened to read on the pale card.
  const [first, second] = light ? colors.map(color => mixColors(color, INK, .25)) : colors;
  const spot = light ? mixColors(accent, INK, .25) : accent;
  const ramp = Array.from({ length: RAMP_STEPS }, (_, index) => mixColors(first, second, index / (RAMP_STEPS - 1)));
  return {
    cross: [cross(make, first, light), cross(make, second, light)],
    accent: cross(make, spot, light),
    dots: [0, 2, 4, 6, 8].map(index => dot(make, ramp[index], light)),
    ramp,
    accentColor: spot,
    light
  };
}
