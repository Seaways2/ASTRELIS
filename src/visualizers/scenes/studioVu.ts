import { oklchOfRgb, rgbOfOklch } from "../../utils/color";
import type { VisualizerSurface } from "../visualizerScene";
import { VU_PIN, vuNeedleAngle, vuPosition } from "../vuBallistics";

/**
 * Studio VU (录音室双表): a brushed-steel panel lit from above, two wide,
 * warm, backlit VU meters in polished bezels, the ASTRELIS lockup engraved
 * between screws, and the spectrum below as fine blue LED columns with white
 * peak marks.
 *
 * This module only paints. Everything that does not move (panel, bezels,
 * faces, scales, unlit LEDs) is drawn once per size into cached layers, and
 * so are the lit LEDs with their glow; a frame copies the base, draws the
 * needles, copies the glass over them and copies one slice of the lit LEDs
 * per band. The still-frame preview and the running scene call the same paint().
 */

export interface StudioVuFrame {
  /** Needle positions, as arc shares (see vuBallistics). */
  left: number;
  right: number;
  /** False when there is no reliable per-channel level: the needles rest and the faces say so. */
  available: boolean;
  /** Spectrum heights and peak marks, 0–1, one per band. */
  bars: ArrayLike<number>;
  peaks: ArrayLike<number>;
}

export interface StudioVuLook {
  /** The spectrum's LED colour. */
  accent: [number, number, number];
  /** Shown on the faces when `available` is false. */
  unavailableLabel: string;
  /** Centre frequency of each band (Hz), for the axis labels; empty hides them. */
  bandHz: ArrayLike<number>;
}

type Context2D = CanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };
type MeterGeometry = Rect & { pivotX: number; pivotY: number; scaleY: number; radius: number; label: string };
type Picture = CanvasImageSource & { width: number; height: number };

/**
 * Painted panel art (src/assets/studio-vu-panel*.webp, studio-vu-cap.webp):
 * the steel, screws, bezels, blank backlit faces and the empty spectrum glass.
 * The scales, needles, LEDs and logo are still drawn here, on top of it.
 */
export interface StudioVuArt {
  panel: Picture;
  /** The domed pivot cap, laid over the needle. */
  cap?: Picture;
}
/**
 * Where things sit in the panel art, measured on the 3072×2048 original
 * (the 1536×1024 copy is the same picture at half size): each face's cream
 * area, the spectrum glass inside its bezel, and the engraved rules' line,
 * where the logo goes.
 */
const ART_SIZE = { w: 3072, h: 2048 };
const ART_FACES = [[193, 242, 1456, 857], [1613, 242, 2881, 857]] as const;
const ART_SPECTRUM = [112, 1160, 2956, 1866] as const;
const ART_LOGO_Y = 1016;
/** The movement sits below the window. The visible cap stays on the bezel. */
export const ART_PIVOT_Y = 1.32;

// The rigid tip crosses the inner edge of the scale at both ends and
// reaches the outer ticks at the centre, clear of the numbers.
const HALF_SWEEP = 24 * Math.PI / 180;
const NEEDLE_LENGTH = 1.084;
const scaleGeometry = ({ y, h }: Rect) => {
  const radius = h * 1.76;
  return { radius, scaleY: y + h * .36 + radius };
};
/** Numbered scale marks (VU); −2 keeps a long tick but no number, as on most VU faces. */
const NUMBERED_MARKS = [-20, -10, -7, -5, -3, -1, 0, 1, 2, 3];
const LONG_TICKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const COMPACT_MARKS = [-20, -10, -5, 0, 3];
/** Short ticks, evenly spaced along the arc. */
const SHORT_TICKS = 40;
const FREQUENCY_LABELS = [20, 40, 80, 160, 320, 640, 1250, 2500, 5000, 10000, 20000];
const INK = "#1d1813";
const RED = "#c42a1f";
const FONT = `Inter, "Segoe UI", sans-serif`;

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

const frequencyLabel = (hz: number) => hz < 1000 ? (hz === 20 ? "20 Hz" : String(hz)) : `${(hz / 1000).toFixed(hz < 10000 ? 1 : 0)}K`;
const markLabel = (vu: number) => vu > 0 ? `+${vu}` : vu < 0 ? `−${-vu}` : "0";
/**
 * Adjust LED lightness in OKLCH to preserve hue across rows. Boost chroma
 * for pale colours and taper the boost near grey.
 */
const LED_CHROMA = .17;
export const ledColour = (accent: [number, number, number], lightness: number, alpha = 1) => {
  const [, chroma, hue] = oklchOfRgb(accent);
  // Fade to silver for neutral themes and desaturated presets.
  const [r, g, b] = rgbOfOklch(lightness, Math.max(LED_CHROMA, chroma) * Math.min(1, chroma / .045), hue);
  return `rgba(${r},${g},${b},${alpha})`;
};

export interface StudioVuPainter {
  /** Canvas size in device pixels and the device pixel ratio; rebuilds the cached layers when they change. */
  resize(width: number, height: number, ratio: number): void;
  setLook(look: Partial<StudioVuLook>): void;
  /** The ASTRELIS lockup as an alpha mask (src/assets/astrelis-lockup-mask.png); undefined falls back to text. */
  setLogo(logo: CanvasImageSource & { width: number; height: number } | undefined): void;
  /** The painted panel; undefined draws the whole panel in code. */
  setArt(art: StudioVuArt | undefined): void;
  paint(context: Context2D, frame: StudioVuFrame): void;
}

export function createStudioVuPainter(createLayer: (width: number, height: number) => VisualizerSurface): StudioVuPainter {
  let width = 0, height = 0, ratio = 1;
  let look: StudioVuLook = { accent: [58, 160, 255], unavailableLabel: "", bandHz: [] };
  let logo: (CanvasImageSource & { width: number; height: number }) | undefined;
  let art: StudioVuArt | undefined;
  let base: VisualizerSurface | undefined;
  let glass: VisualizerSurface | undefined;
  let lit: VisualizerSurface | undefined;
  let grain: VisualizerSurface | undefined;
  let stale = true;
  let panel: Rect = { x: 0, y: 0, w: 0, h: 0 };
  let meters: MeterGeometry[] = [];
  let spectrum: Rect = { x: 0, y: 0, w: 0, h: 0 };
  let logoY = 0;
  let bandCount = 0;
  let compact = false, tiny = false;

  /** The layout of the panel art: its picture fitted into the canvas, the rest placed where the picture has it. */
  const fitPanel = () => {
    const margin = Math.round(Math.min(width, height) * .02);
    const aspect = ART_SIZE.w / ART_SIZE.h;
    const w = Math.min(width - margin * 2, (height - margin * 2) * aspect);
    const h = w / aspect;
    panel = { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w: Math.round(w), h: Math.round(h) };
    const cssWidth = panel.w / ratio;
    compact = cssWidth < 620;
    tiny = cssWidth < 400;
  };

  const artLayout = () => {
    const place = ([x0, y0, x1, y1]: readonly [number, number, number, number]): Rect => ({
      x: panel.x + x0 / ART_SIZE.w * panel.w, y: panel.y + y0 / ART_SIZE.h * panel.h,
      w: (x1 - x0) / ART_SIZE.w * panel.w, h: (y1 - y0) / ART_SIZE.h * panel.h
    });
    // Clip the lower part of the rigid needle at the painted window.
    meters = ART_FACES.map((face, index) => {
      const rect = place(face);
      return { ...rect, label: index ? "R" : "L", pivotX: rect.x + rect.w / 2, pivotY: rect.y + rect.h * ART_PIVOT_Y, ...scaleGeometry(rect) };
    });
    logoY = panel.y + ART_LOGO_Y / ART_SIZE.h * panel.h;
    spectrum = place(ART_SPECTRUM);
  };

  const layout = () => {
    fitPanel();
    if (art) { artLayout(); return; }
    const pad = panel.w * .055;
    const gap = panel.w * .035;
    // Upper part: the two meters; a strip for the logo; the lower part: the spectrum.
    const meterTop = panel.y + panel.h * .1;
    const meterHeight = panel.h * .31;
    const meterWidth = (panel.w - pad * 2 - gap) / 2;
    meters = ["L", "R"].map((label, index) => {
      const x = panel.x + pad + index * (meterWidth + gap);
      const rect = { x, y: meterTop, w: meterWidth, h: meterHeight };
      return {
        ...rect, label, ...scaleGeometry(rect),
        pivotX: x + meterWidth / 2, pivotY: meterTop + meterHeight * ART_PIVOT_Y
      };
    });
    logoY = panel.y + panel.h * .505;
    const side = panel.w * .035;
    spectrum = { x: panel.x + side, y: panel.y + panel.h * .585, w: panel.w - side * 2, h: panel.h * .365 };
  };

  const point = (meter: MeterGeometry, position: number, outset = 0) => {
    const angle = vuNeedleAngle(position, HALF_SWEEP);
    const radius = meter.radius + outset * meter.h;
    return [meter.pivotX + Math.sin(angle) * radius, meter.scaleY - Math.cos(angle) * radius] as const;
  };

  const roundRect = (context: Context2D, rect: Rect, radius: number) => {
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.w, rect.h, Math.max(0, radius));
  };
  const grow = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2 });

  /**
   * A tile of brushed grain, grey around 128, laid over the steel with the
   * "overlay" blend: each row is its own noise smeared far along x (long,
   * uneven streaks) plus a faint speckle. The smear wraps round, so the tile
   * repeats without seams.
   */
  const brushedTile = () => {
    const tileWidth = 1024, tileHeight = 256;
    const tile = createLayer(tileWidth, tileHeight);
    const tileContext = tile.getContext("2d", { willReadFrequently: true }) as unknown as Context2D | null;
    if (!tileContext) return undefined;
    const image = tileContext.createImageData(tileWidth, tileHeight);
    const random = seeded(31);
    const row = new Float32Array(tileWidth), smear = new Float32Array(tileWidth);
    let rowTone = 0;
    for (let y = 0; y < tileHeight; y++) {
      rowTone = rowTone * .55 + (random() - .5) * .45;
      for (let x = 0; x < tileWidth; x++) row[x] = random() - .5;
      for (const reach of [56, 10]) {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += row[(k + tileWidth) % tileWidth];
        for (let x = 0; x < tileWidth; x++) {
          smear[x] = sum / (reach * 2 + 1);
          sum += row[(x + reach + 1) % tileWidth] - row[(x - reach + tileWidth) % tileWidth];
        }
        row.set(smear);
      }
      for (let x = 0; x < tileWidth; x++) {
        const grey = Math.max(0, Math.min(255, Math.round(128 + rowTone * 46 + row[x] * 300 + (random() - .5) * 12)));
        const index = (y * tileWidth + x) * 4;
        image.data[index] = image.data[index + 1] = image.data[index + 2] = grey;
        image.data[index + 3] = 255;
      }
    }
    tileContext.putImageData(image, 0, 0);
    return tile;
  };

  /** Brushed grain over a rectangle already clipped by the caller. */
  const brush = (context: Context2D, rect: Rect, strength: number) => {
    grain ??= brushedTile();
    const pattern = grain && context.createPattern(grain as CanvasImageSource, "repeat");
    if (!pattern) return;
    const scale = Math.max(.75, ratio * .7);
    context.save();
    context.globalCompositeOperation = "overlay";
    context.globalAlpha = strength;
    context.translate(rect.x, rect.y);
    context.scale(scale, scale);
    context.fillStyle = pattern;
    context.fillRect(0, 0, rect.w / scale, rect.h / scale);
    context.restore();
  };

  /**
   * A light stretched along the grain: brushed metal turns a lamp into a
   * wide, flat streak. An ellipse squashed vertically, soft-light for the
   * sheen in the grain and a little plain white for the glow.
   */
  const streak = (context: Context2D, x: number, y: number, reach: number, squash: number, strength: number) => {
    context.save();
    context.translate(x, y);
    context.scale(1, squash);
    const light = context.createRadialGradient(0, 0, 0, 0, 0, reach);
    light.addColorStop(0, `rgba(255,255,255,${strength})`);
    light.addColorStop(.4, `rgba(255,255,255,${strength * .35})`);
    light.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = light;
    context.globalCompositeOperation = "soft-light";
    context.fillRect(-reach, -reach, reach * 2, reach * 2);
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = .28;
    context.fillRect(-reach, -reach, reach * 2, reach * 2);
    context.restore();
  };

  const paintScrew = (context: Context2D, x: number, y: number, size: number, turn: number) => {
    const rim = context.createLinearGradient(x - size, y - size, x + size, y + size);
    rim.addColorStop(0, "#1a1b1d");
    rim.addColorStop(1, "#6d7278");
    context.fillStyle = rim;
    context.beginPath();
    context.arc(x, y, size * 1.25, 0, Math.PI * 2);
    context.fill();
    const head = context.createRadialGradient(x - size * .35, y - size * .4, size * .1, x, y, size);
    head.addColorStop(0, "#e2e6ea");
    head.addColorStop(.45, "#8d9399");
    head.addColorStop(1, "#3c4045");
    context.fillStyle = head;
    context.beginPath();
    context.arc(x, y, size, 0, Math.PI * 2);
    context.fill();
    context.lineCap = "round";
    context.lineWidth = Math.max(1, size * .28);
    context.strokeStyle = "rgba(20,20,22,.8)";
    context.beginPath();
    context.moveTo(x - Math.cos(turn) * size * .7, y - Math.sin(turn) * size * .7);
    context.lineTo(x + Math.cos(turn) * size * .7, y + Math.sin(turn) * size * .7);
    context.stroke();
    context.lineWidth = Math.max(1, size * .1);
    context.strokeStyle = "rgba(255,255,255,.35)";
    context.beginPath();
    context.moveTo(x - Math.cos(turn) * size * .7 + size * .12, y - Math.sin(turn) * size * .7 + size * .14);
    context.lineTo(x + Math.cos(turn) * size * .7 + size * .12, y + Math.sin(turn) * size * .7 + size * .14);
    context.stroke();
    context.lineCap = "butt";
  };

  const paintPanel = (context: Context2D) => {
    const radius = panel.h * .035;
    // Its shadow on whatever is behind it.
    context.save();
    context.shadowColor = "rgba(0,0,0,.75)";
    context.shadowBlur = panel.h * .06;
    context.shadowOffsetY = panel.h * .025;
    roundRect(context, panel, radius);
    context.fillStyle = "#30343a";
    context.fill();
    context.restore();

    context.save();
    roundRect(context, panel, radius);
    context.clip();
    // Steel, lit from above the middle.
    const body = context.createLinearGradient(0, panel.y, 0, panel.y + panel.h);
    body.addColorStop(0, "#474d56");
    body.addColorStop(.45, "#30353d");
    body.addColorStop(1, "#1b1f25");
    context.fillStyle = body;
    context.fillRect(panel.x, panel.y, panel.w, panel.h);
    brush(context, panel, .7);
    // The lamp above: a wide streak across the top, a fainter one lower down.
    streak(context, panel.x + panel.w * .5, panel.y + panel.h * .02, panel.w * .6, .3, .55);
    streak(context, panel.x + panel.w * .5, panel.y + panel.h * .52, panel.w * .5, .1, .22);
    // Darker towards the corners.
    const vignette = context.createRadialGradient(panel.x + panel.w / 2, panel.y + panel.h * .3, panel.h * .2, panel.x + panel.w / 2, panel.y + panel.h * .45, panel.w * .62);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,.5)");
    context.fillStyle = vignette;
    context.fillRect(panel.x, panel.y, panel.w, panel.h);
    context.restore();

    // A polished frame round the edge: bright along the top, dark at the bottom.
    const frame = Math.max(2, panel.h * .016);
    context.lineWidth = frame;
    roundRect(context, grow(panel, -frame / 2), radius - frame / 2);
    const rim = context.createLinearGradient(0, panel.y, 0, panel.y + panel.h);
    rim.addColorStop(0, "#b8bfc7");
    rim.addColorStop(.06, "#7d848c");
    rim.addColorStop(.5, "#4c5157");
    rim.addColorStop(.94, "#2a2d31");
    rim.addColorStop(1, "#7d8288");
    context.strokeStyle = rim;
    context.stroke();
    context.lineWidth = Math.max(1, ratio);
    roundRect(context, grow(panel, -frame), radius - frame);
    context.strokeStyle = "rgba(0,0,0,.55)";
    context.stroke();
    roundRect(context, grow(panel, -ratio / 2), radius);
    context.strokeStyle = "rgba(0,0,0,.7)";
    context.stroke();

    if (!tiny) {
      const screw = panel.h * .018;
      const inset = panel.h * .05;
      const turns = [.6, 1.9, 2.6, .2];
      [[panel.x + inset, panel.y + inset], [panel.x + panel.w - inset, panel.y + inset],
        [panel.x + inset, logoY], [panel.x + panel.w - inset, logoY]]
        .forEach(([x, y], index) => paintScrew(context, x, y, screw, turns[index]));
    }
  };

  /**
   * A polished bezel round a window: bright where its top face catches the
   * lamp, a dark band where it turns away, a lighter lower edge, then the
   * inner chamfer down into the recess and a thin black gap.
   */
  const paintBezel = (context: Context2D, window: Rect, radius: number, thickness: number) => {
    const outer = grow(window, thickness);
    context.save();
    context.shadowColor = "rgba(0,0,0,.6)";
    context.shadowBlur = thickness * 1.4;
    context.shadowOffsetY = thickness * .5;
    roundRect(context, outer, radius + thickness);
    const ring = context.createLinearGradient(0, outer.y, 0, outer.y + outer.h);
    // Chrome mirrors its surroundings: alternating bright and dark bands
    // (the lamp, the dark room, the panel below) rather than one smooth fade.
    ring.addColorStop(0, "#b9c0c7");
    ring.addColorStop(.04, "#868d94");
    ring.addColorStop(.1, "#3d4248");
    ring.addColorStop(.16, "#5d636a");
    ring.addColorStop(.26, "#2a2e33");
    ring.addColorStop(.55, "#17191c");
    ring.addColorStop(.82, "#2a2d32");
    ring.addColorStop(.92, "#5f656c");
    ring.addColorStop(.97, "#9aa1a8");
    ring.addColorStop(1, "#4c5157");
    context.fillStyle = ring;
    context.fill();
    context.restore();
    context.save();
    roundRect(context, outer, radius + thickness);
    context.clip();
    brush(context, outer, .25);
    // The lamp's reflection: a hot, narrow streak along the top edge, and a
    // softer one at the bottom where the lower face turns towards it.
    streak(context, outer.x + outer.w * .5, outer.y + thickness * .3, outer.w * .4, thickness * .55 / (outer.w * .4), .42);
    streak(context, outer.x + outer.w * .5, outer.y + outer.h - thickness * .25, outer.w * .28, thickness * .35 / (outer.w * .28), .18);
    context.restore();
    // A bright line where the ring's top face meets its outer edge.
    context.lineWidth = Math.max(1, thickness * .08);
    roundRect(context, grow(outer, -thickness * .04), radius + thickness * .96);
    const edgeLight = context.createLinearGradient(0, outer.y, 0, outer.y + outer.h);
    edgeLight.addColorStop(0, "rgba(255,255,255,.42)");
    edgeLight.addColorStop(.2, "rgba(255,255,255,.07)");
    edgeLight.addColorStop(.85, "rgba(255,255,255,.03)");
    edgeLight.addColorStop(1, "rgba(255,255,255,.22)");
    context.strokeStyle = edgeLight;
    context.stroke();
    const inner = grow(window, thickness * .45);
    roundRect(context, inner, radius + thickness * .45);
    const chamfer = context.createLinearGradient(0, inner.y, 0, inner.y + inner.h);
    chamfer.addColorStop(0, "#151618");
    chamfer.addColorStop(.5, "#2b2e32");
    chamfer.addColorStop(1, "#5c6167");
    context.fillStyle = chamfer;
    context.fill();
    roundRect(context, grow(window, thickness * .12), radius + thickness * .12);
    context.fillStyle = "#050506";
    context.fill();
  };

  const paintMeterFace = (context: Context2D, meter: MeterGeometry) => {
    const radius = meterRadius(meter);
    paintBezel(context, meter, radius, meter.h * .065);
    context.save();
    roundRect(context, meter, radius);
    context.clip();
    // The face: cream, lit by lamps hidden behind the top of the bezel, so it
    // is brightest just under the top edge and falls off to amber below.
    const face = context.createLinearGradient(0, meter.y, 0, meter.y + meter.h);
    face.addColorStop(0, "#f4e2b8");
    face.addColorStop(.45, "#e9d29e");
    face.addColorStop(1, "#c9a265");
    context.fillStyle = face;
    context.fillRect(meter.x, meter.y, meter.w, meter.h);
    context.globalCompositeOperation = "lighter";
    for (const side of [-1, 1]) {
      const lampX = meter.pivotX + side * meter.w * .24, lampY = meter.y - meter.h * .04;
      // A hot spot right under the bezel where the bulb shows through, then a broad, warm spill.
      const lamp = context.createRadialGradient(lampX, lampY, 0, lampX, lampY, meter.h * .8);
      lamp.addColorStop(0, "rgba(255,214,140,.34)");
      lamp.addColorStop(.3, "rgba(255,196,118,.14)");
      lamp.addColorStop(1, "rgba(255,180,100,0)");
      context.fillStyle = lamp;
      context.fillRect(meter.x, meter.y, meter.w, meter.h);
      context.save();
      context.translate(lampX, meter.y + meter.h * .015);
      context.scale(1, .32);
      const bulb = context.createRadialGradient(0, 0, 0, 0, 0, meter.h * .3);
      bulb.addColorStop(0, "rgba(255,236,180,.62)");
      bulb.addColorStop(.45, "rgba(255,214,140,.2)");
      bulb.addColorStop(1, "rgba(255,200,120,0)");
      context.fillStyle = bulb;
      context.fillRect(-meter.h * .3, -meter.h * .3, meter.h * .6, meter.h * .6);
      context.restore();
    }
    context.globalCompositeOperation = "source-over";
    // Paper grain.
    const random = seeded(meter.label === "L" ? 11 : 23);
    context.fillStyle = "#6e4e22";
    for (let i = 0; i < 1400; i++) {
      context.globalAlpha = random() * .06;
      context.fillRect(meter.x + random() * meter.w, meter.y + random() * meter.h, ratio, ratio);
    }
    context.globalAlpha = 1;
    // Darker in the lower corners, away from the lamps.
    const corners = context.createRadialGradient(meter.pivotX, meter.y + meter.h * .2, meter.h * .25, meter.pivotX, meter.y + meter.h * .35, meter.w * .6);
    corners.addColorStop(0, "rgba(80,44,8,0)");
    corners.addColorStop(1, "rgba(80,44,8,.55)");
    context.fillStyle = corners;
    context.fillRect(meter.x, meter.y, meter.w, meter.h);
    paintScaleOn(context, meter);
    context.restore();
  };

  /** The printed scale on a face whose paper is already there (drawn above, or the panel art). */
  const paintScale = (context: Context2D, meter: MeterGeometry) => {
    context.save();
    roundRect(context, meter, meterRadius(meter));
    context.clip();
    paintScaleOn(context, meter);
    context.restore();
  };

  const paintScaleOn = (context: Context2D, meter: MeterGeometry) => {
    // The scale: a thin black arc to 0 VU, red beyond, ticks extending outward.
    const zero = vuPosition(0);
    const arc = (from: number, to: number, lineWidth: number, colour: string) => {
      context.beginPath();
      context.arc(meter.pivotX, meter.scaleY, meter.radius,
        vuNeedleAngle(from, HALF_SWEEP) - Math.PI / 2, vuNeedleAngle(to, HALF_SWEEP) - Math.PI / 2);
      context.lineWidth = lineWidth;
      context.strokeStyle = colour;
      context.stroke();
    };
    const thin = Math.max(1, meter.h * .008);
    arc(0, zero, thin, INK);
    arc(zero, 1, thin * 2.2, RED);
    const tick = (position: number, length: number, lineWidth: number) => {
      const [x0, y0] = point(meter, position);
      const [x1, y1] = point(meter, position, length);
      context.strokeStyle = position > zero + 1e-6 ? RED : INK;
      context.lineWidth = lineWidth;
      context.beginPath();
      context.moveTo(x0, y0);
      context.lineTo(x1, y1);
      context.stroke();
    };
    if (!compact) {
      // Subdivide each interval so a minor tick never crowds a major one.
      let start = 0;
      for (const vu of LONG_TICKS) {
        const end = vuPosition(vu);
        const steps = Math.max(1, Math.round((end - start) * SHORT_TICKS));
        for (let i = start === 0 ? 0 : 1; i < steps; i++) {
          tick(start + (end - start) * i / steps, .05, Math.max(1, meter.h * .005));
        }
        start = end;
      }
    }
    for (const vu of LONG_TICKS) tick(vuPosition(vu), .09, Math.max(1, meter.h * (vu === 0 ? .011 : .008)));
    context.textAlign = "center";
    context.textBaseline = "middle";
    const numberSize = meter.h * (compact ? .108 : .083);
    for (const vu of compact ? COMPACT_MARKS : NUMBERED_MARKS) {
      const [x, y] = point(meter, vuPosition(vu), compact ? .19 : .173);
      context.fillStyle = vu > 0 ? RED : INK;
      context.font = `${vu === 0 ? 600 : 500} ${numberSize}px ${FONT}`;
      context.fillText(markLabel(vu), x, y);
    }
    context.fillStyle = INK;
    context.font = `600 ${meter.h * .14}px ${FONT}`;
    context.fillText("VU", meter.pivotX, meter.y + meter.h * .535);
    if (!tiny) {
      context.font = `500 ${meter.h * .062}px ${FONT}`;
      if ("letterSpacing" in context) (context as Context2D & { letterSpacing: string }).letterSpacing = `${meter.h * .03}px`;
      context.globalAlpha = .82;
      context.fillText(meter.label === "L" ? "LEFT" : "RIGHT", meter.pivotX + meter.h * .015, meter.y + meter.h * .67);
      context.globalAlpha = 1;
      if ("letterSpacing" in context) (context as Context2D & { letterSpacing: string }).letterSpacing = "0px";
    }
  };

  const meterRadius = (meter: MeterGeometry) => meter.h * (art ? .06 : .07);

  /** What lies over the needle: the pivot cap, the glass and the bezel's shadow on the face. */
  const paintMeterGlass = (context: Context2D, meter: MeterGeometry) => {
    context.save();
    roundRect(context, meter, meterRadius(meter));
    context.clip();
    const capX = meter.pivotX, capY = meter.y + meter.h;
    const cap = meter.h * .07;
    if (art?.cap) {
      // The painted cap: its flat lower edge (about 92% down the picture) on the face's lower edge.
      const capW = meter.h * .25, capH = capW * art.cap.height / art.cap.width;
      context.drawImage(art.cap as CanvasImageSource, capX - capW / 2, capY - capH * .92, capW, capH);
    } else {
    // A small domed cap over the pivot, as on the reference: dark metal with one highlight.
    const dome = context.createRadialGradient(capX - cap * .45, capY - cap * .7, cap * .05, capX, capY, cap * 1.9);
    dome.addColorStop(0, "#7a7e84");
    dome.addColorStop(.35, "#2a2c30");
    dome.addColorStop(1, "#0b0b0c");
    context.fillStyle = dome;
    context.beginPath();
    context.ellipse(capX, capY, cap * 1.9, cap * 1.15, 0, Math.PI, 0);
    context.fill();
    }
    // The bezel's shadow along the top and sides of the face.
    const top = context.createLinearGradient(0, meter.y, 0, meter.y + meter.h * .1);
    top.addColorStop(0, `rgba(40,22,5,${art ? .3 : .45})`);
    top.addColorStop(1, "rgba(40,22,5,0)");
    context.fillStyle = top;
    context.fillRect(meter.x, meter.y, meter.w, meter.h * .1);
    const sides = context.createLinearGradient(meter.x, 0, meter.x + meter.w, 0);
    sides.addColorStop(0, "rgba(40,22,5,.3)");
    sides.addColorStop(.04, "rgba(40,22,5,0)");
    sides.addColorStop(.96, "rgba(40,22,5,0)");
    sides.addColorStop(1, "rgba(40,22,5,.3)");
    context.fillStyle = sides;
    context.fillRect(meter.x, meter.y, meter.w, meter.h);
    // Glass: a faint sweep from the upper left and a bright line under the top edge.
    const sweep = context.createLinearGradient(meter.x, meter.y, meter.x + meter.w * .45, meter.y + meter.h);
    sweep.addColorStop(0, "rgba(255,255,255,.1)");
    sweep.addColorStop(.4, "rgba(255,255,255,.03)");
    sweep.addColorStop(.41, "rgba(255,255,255,0)");
    context.fillStyle = sweep;
    context.fillRect(meter.x, meter.y, meter.w, meter.h);
    context.strokeStyle = "rgba(255,255,255,.22)";
    context.lineWidth = Math.max(1, ratio);
    context.beginPath();
    context.moveTo(meter.x + meterRadius(meter), meter.y + meter.h * .025);
    context.lineTo(meter.x + meter.w - meterRadius(meter), meter.y + meter.h * .025);
    context.stroke();
    context.restore();
  };

  const paintLogoStrip = (context: Context2D) => {
    const stripH = panel.h * .045;
    const centreX = panel.x + panel.w / 2;
    let logoWidth = stripH * 6;
    // Engraved: a dark cut with a light lower lip.
    if (logo && logo.width > 0) {
      const h = stripH, w = h * logo.width / logo.height;
      logoWidth = w;
      const tinted = createLayer(Math.ceil(w), Math.ceil(h));
      const tint = tinted.getContext("2d", { willReadFrequently: true }) as unknown as Context2D | null;
      if (tint) {
        const engrave = (colour: string, dy: number) => {
          tint.globalCompositeOperation = "source-over";
          tint.clearRect(0, 0, tinted.width, tinted.height);
          tint.drawImage(logo as CanvasImageSource, 0, 0, w, h);
          tint.globalCompositeOperation = "source-in";
          tint.fillStyle = colour;
          tint.fillRect(0, 0, tinted.width, tinted.height);
          context.drawImage(tinted as CanvasImageSource, centreX - w / 2, logoY - h / 2 + dy);
        };
        engrave("rgba(0,0,0,.6)", -Math.max(1, ratio));
        engrave("rgba(255,255,255,.35)", Math.max(1, ratio));
        engrave("#c9ced3", 0);
      }
    } else {
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `500 ${stripH * .7}px ${FONT}`;
      if ("letterSpacing" in context) (context as Context2D & { letterSpacing: string }).letterSpacing = `${stripH * .45}px`;
      context.fillStyle = "#c9ced3";
      context.fillText("ASTRELIS", centreX, logoY);
      if ("letterSpacing" in context) (context as Context2D & { letterSpacing: string }).letterSpacing = "0px";
    }
    // Engraved rules from the screws to the logo (the panel art has its own).
    if (tiny || art) return;
    const reachIn = panel.h * .09, gap = stripH * .8;
    for (const [from, to] of [[panel.x + reachIn, centreX - logoWidth / 2 - gap], [centreX + logoWidth / 2 + gap, panel.x + panel.w - reachIn]]) {
      context.fillStyle = "rgba(0,0,0,.55)";
      context.fillRect(from, logoY - ratio, to - from, Math.max(1, ratio));
      context.fillStyle = "rgba(255,255,255,.18)";
      context.fillRect(from, logoY, to - from, Math.max(1, ratio));
    }
  };

  /**
   * The spectrum window's inner layout, shared by the cache and the frame.
   * Every LED edge is on a whole device pixel (`edges` are the band slots,
   * `cols` each column's left edge, `rowY` each segment's top), so the
   * segments stay crisp instead of being smeared across pixel boundaries.
   */
  let grid = { x0: 0, top: 0, bottom: 0, pitch: 0, barW: 0, rows: 0, rowPitch: 0, rowH: 0, edges: [] as number[], cols: [] as number[], rowY: [] as number[] };
  const spectrumLayout = (bands: number) => {
    const inset = spectrum.h * .08;
    const labelSpace = tiny ? 0 : spectrum.h * .11;
    const axisSpace = tiny ? 0 : spectrum.w * .03;
    const top = Math.round(spectrum.y + inset), bottom = Math.round(spectrum.y + spectrum.h - inset - labelSpace);
    const x0 = Math.round(spectrum.x + inset + axisSpace);
    const count = Math.max(1, bands);
    const pitch = (Math.round(spectrum.x + spectrum.w - inset) - x0) / count;
    const rows = Math.max(10, Math.min(40, Math.round((bottom - top) / (5 * ratio))));
    const rowPitch = (bottom - top) / rows;
    const barW = Math.max(1, Math.round(pitch * .7));
    const rowH = Math.max(1, Math.round(rowPitch * .68));
    const edges = Array.from({ length: count + 1 }, (_, i) => x0 + Math.round(i * pitch));
    const cols = Array.from({ length: count }, (_, i) => edges[i] + Math.floor((edges[i + 1] - edges[i] - barW) / 2));
    const rowY = Array.from({ length: rows }, (_, row) => Math.round(bottom - (row + 1) * rowPitch) + Math.round(rowPitch) - rowH);
    grid = { x0, top, bottom, pitch, barW, rows, rowPitch, rowH, edges, cols, rowY };
  };

  /** LED colour of a row: the accent's hue (see ledColour), deep at the bottom and brighter towards the top. */
  const segmentColour = (row: number, alpha = 1) => {
    const lift = Math.max(0, Math.min(1, row / Math.max(1, grid.rows - 1)));
    return ledColour(look.accent, .45 + lift * .27, alpha);
  };
  /** How many whole segments a level lights: a real LED column has no half-lit segment. */
  const litRows = (level: number) => Math.max(0, Math.min(grid.rows, Math.round(Math.max(0, Math.min(1, level)) * grid.rows)));

  const paintSpectrumWindow = (context: Context2D) => {
    const radius = spectrum.h * .05;
    if (!art) paintBezel(context, spectrum, radius, spectrum.h * .035);
    context.save();
    roundRect(context, spectrum, radius);
    context.clip();
    if (!art) {
      const glassFill = context.createLinearGradient(0, spectrum.y, 0, spectrum.y + spectrum.h);
      glassFill.addColorStop(0, "#0d1a2c");
      glassFill.addColorStop(1, "#05090f");
      context.fillStyle = glassFill;
      context.fillRect(spectrum.x, spectrum.y, spectrum.w, spectrum.h);
    }
    if (bandCount) {
      // Unlit LEDs.
      for (let row = 0; row < grid.rows; row++) {
        context.fillStyle = segmentColour(row, .08);
        context.beginPath();
        for (let i = 0; i < bandCount; i++) context.rect(grid.cols[i], grid.rowY[row], grid.barW, grid.rowH);
        context.fill();
      }
      if (!tiny) {
        // A level axis on the left: ticks only. The bar heights are a relative
        // scale (see barSpectrumLevels), not dBFS, so they carry no dB numbers.
        context.fillStyle = "rgba(150,175,205,.45)";
        for (let step = 0; step <= 6; step++) {
          const y = grid.top + (grid.bottom - grid.top) * step / 6;
          context.fillRect(Math.round(grid.x0 - spectrum.w * .018), Math.round(y - ratio / 2), Math.round(spectrum.w * .01), Math.max(1, Math.round(ratio)));
        }
        // Frequency labels under the bands nearest the octave marks the bands can resolve.
        if (look.bandHz.length === bandCount) {
          context.font = `500 ${spectrum.h * .055}px ${FONT}`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          let lastX = -Infinity;
          for (const hz of FREQUENCY_LABELS) {
            let best = -1, bestDistance = Infinity;
            for (let i = 0; i < bandCount; i++) {
              const distance = Math.abs(Math.log2(look.bandHz[i] / hz));
              if (distance < bestDistance) { bestDistance = distance; best = i; }
            }
            // The native analyser's ~94 Hz bins merge the lowest octaves, and the bands stop short of 20 kHz.
            if (best < 0 || bestDistance > .3) continue;
            const x = (grid.edges[best] + grid.edges[best + 1]) / 2;
            if (x - lastX < spectrum.h * .22) continue;
            lastX = x;
            context.fillStyle = "rgba(185,200,220,.72)";
            context.fillText(frequencyLabel(hz), x, grid.bottom + (spectrum.y + spectrum.h - grid.bottom) * .48);
          }
        }
      }
    }
    // Glass reflection along the top (the panel art has its own).
    if (art) { context.restore(); return; }
    const reflection = context.createLinearGradient(0, spectrum.y, 0, spectrum.y + spectrum.h * .35);
    reflection.addColorStop(0, "rgba(255,255,255,.07)");
    reflection.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = reflection;
    context.fillRect(spectrum.x, spectrum.y, spectrum.w, spectrum.h * .35);
    context.restore();
  };

  /** Every LED lit, with its glow, in a layer the size of the LED area; a frame copies one slice per band. */
  let litOrigin = { x: 0, y: 0 };
  let litGlow = 0;
  /** The brighter top segment of a column, set with the lit layer. */
  let tipColour = "", peakColour = "", peakHalo = "";
  const paintLit = () => {
    // A soft, short glow: the segments themselves carry the shape.
    litGlow = Math.max(1, Math.round(grid.rowPitch * 1.5));
    const litWidth = grid.edges[bandCount] - grid.x0;
    const litHeight = grid.bottom - grid.top + litGlow * 2;
    if (litWidth < 1 || litHeight < 1) { lit = undefined; return; }
    lit = lit && lit.width === litWidth && lit.height === litHeight ? lit : createLayer(litWidth, litHeight);
    const litContext = lit.getContext("2d", { willReadFrequently: true }) as unknown as Context2D | null;
    if (!litContext) { lit = undefined; return; }
    litOrigin = { x: grid.x0, y: grid.top - litGlow };
    litContext.clearRect(0, 0, litWidth, litHeight);
    litContext.shadowColor = ledColour(look.accent, .62, .45);
    litContext.shadowBlur = grid.rowPitch * 1.1;
    for (let row = 0; row < grid.rows; row++) {
      const y = grid.rowY[row] - litOrigin.y;
      const segment = litContext.createLinearGradient(0, y, 0, y + grid.rowH);
      segment.addColorStop(0, segmentColour(row + 2));
      segment.addColorStop(1, segmentColour(row));
      litContext.fillStyle = segment;
      litContext.beginPath();
      for (let i = 0; i < bandCount; i++) litContext.rect(grid.cols[i] - litOrigin.x, y, grid.barW, grid.rowH);
      litContext.fill();
    }
    tipColour = ledColour(look.accent, .86, .5);
    const tint = look.accent.map(channel => Math.round(204 + channel * .2));
    peakColour = `rgb(${tint.join(",")})`;
    peakHalo = `rgba(${look.accent.join(",")},.14)`;
  };

  // Rasterize static layers on the CPU once. In Chromium the large clipped
  // paths and gradients otherwise stall the GPU when first composited.
  // The animated destination keeps its accelerated 2D context.
  const rebuild = () => {
    stale = false;
    if (width < 2 || height < 2) return;
    layout();
    spectrumLayout(bandCount);
    base = base && base.width === width && base.height === height ? base : createLayer(width, height);
    glass = glass && glass.width === width && glass.height === height ? glass : createLayer(width, height);
    const baseContext = base.getContext("2d", { willReadFrequently: true }) as unknown as Context2D | null;
    const glassContext = glass.getContext("2d", { willReadFrequently: true }) as unknown as Context2D | null;
    if (!baseContext || !glassContext) return;
    baseContext.clearRect(0, 0, width, height);
    glassContext.clearRect(0, 0, width, height);
    if (art) {
      baseContext.imageSmoothingEnabled = true;
      baseContext.imageSmoothingQuality = "high";
      baseContext.drawImage(art.panel as CanvasImageSource, panel.x, panel.y, panel.w, panel.h);
      // A warm bounce under the hood, masked to the two printed faces.
      for (const meter of meters) {
        baseContext.save();
        roundRect(baseContext,meter,meterRadius(meter));
        baseContext.clip();
        const wash = baseContext.createLinearGradient(0,meter.y,0,meter.y+meter.h);
        wash.addColorStop(0,"#bd640e38");
        wash.addColorStop(.4,"#fff4c90c");
        wash.addColorStop(.86,"#fff4c900");
        wash.addColorStop(1,"#ba65142b");
        baseContext.fillStyle=wash;
        baseContext.fillRect(meter.x,meter.y,meter.w,meter.h);
        baseContext.restore();
        paintScale(baseContext, meter);
      }
    } else {
      paintPanel(baseContext);
      meters.forEach(meter => paintMeterFace(baseContext, meter));
    }
    // A narrow brass lip follows the calibrated aperture, outside the needle clip.
    for (const meter of meters) {
      const lip = baseContext.createLinearGradient(meter.x, meter.y, meter.x, meter.y + meter.h);
      lip.addColorStop(0, "#e9b467");
      lip.addColorStop(.16, "#654025");
      lip.addColorStop(.75, "#956032");
      lip.addColorStop(1, "#f7d29a");
      roundRect(baseContext, meter, meterRadius(meter));
      baseContext.strokeStyle = lip;
      baseContext.lineWidth = Math.max(1, meter.h * .009);
      baseContext.stroke();
    }
    paintLogoStrip(baseContext);
    paintSpectrumWindow(baseContext);
    meters.forEach(meter => paintMeterGlass(glassContext, meter));
    paintLit();
  };

  const paintNeedle = (context: Context2D, meter: MeterGeometry, position: number) => {
    // Aim from the hidden pivot through the actual graduation, even past +3.
    // Compress the unmarked overload travel into the last 1% of the dial.
    const visible = position > 1 ? 1 + .01 * (position - 1) / (VU_PIN - 1) : position;
    const [x, y] = point(meter, visible);
    const dx = x - meter.pivotX, dy = meter.pivotY - y;
    const angle = Math.atan2(dx, dy);
    const reach = meter.h * NEEDLE_LENGTH;
    const thickness = Math.max(1, meter.h * .008);
    context.save();
    roundRect(context, meter, meterRadius(meter));
    context.clip();
    context.translate(meter.pivotX, meter.pivotY);
    // Its shadow on the face, offset by the lamps above and turning with it.
    context.save();
    context.translate(meter.h * .012, meter.h * .03);
    context.rotate(angle);
    context.fillStyle = "rgba(80,45,10,.16)";
    context.fillRect(-thickness * 2.2, -reach, thickness * 4.4, reach);
    context.fillStyle = "rgba(70,38,8,.22)";
    context.fillRect(-thickness * .9, -reach, thickness * 1.8, reach);
    context.restore();
    context.rotate(angle);
    context.fillStyle = "#141210";
    context.beginPath();
    context.moveTo(-thickness * 1.3, 0);
    context.lineTo(-thickness * .4, -reach);
    context.lineTo(thickness * .4, -reach);
    context.lineTo(thickness * 1.3, 0);
    context.closePath();
    context.fill();
    context.restore();
  };

  const paintSpectrum = (context: Context2D, bars: ArrayLike<number>, peaks: ArrayLike<number>) => {
    const { bottom, rows, rowH, barW, edges, cols, rowY } = grid;
    if (lit) {
      const litBottom = bottom + litGlow;
      for (let i = 0; i < bandCount; i++) {
        const count = litRows(bars[i] ?? 0);
        if (!count) continue;
        // The lit layer from the bottom up to the top lit segment, with half the glow above it; whole pixels only.
        const from = rowY[count - 1] - Math.round(litGlow / 2);
        const sx = edges[i] - litOrigin.x, w = edges[i + 1] - edges[i];
        context.drawImage(lit as CanvasImageSource, sx, from - litOrigin.y, w, litBottom - from, edges[i], from, w, litBottom - from);
      }
    }
    // Each column's top segment burns brighter, as on a hardware analyser.
    if (lit) {
      context.save();
      context.globalCompositeOperation = "lighter";
      context.fillStyle = tipColour;
      context.beginPath();
      for (let i = 0; i < bandCount; i++) {
        const count = litRows(bars[i] ?? 0);
        if (count) context.rect(cols[i], rowY[count - 1], barW, rowH);
      }
      context.fill();
      context.restore();
    }
    // Peak marks: a white dash in the segment the peak holds, with a faint halo.
    const dash = Math.max(1, Math.round(ratio), Math.round(rowH * .6));
    const peakY = (peak: number) => rowY[Math.min(rows - 1, litRows(peak))] + rowH - dash;
    context.fillStyle = peakColour;
    context.beginPath();
    for (let i = 0; i < bandCount; i++) {
      const peak = Math.max(0, Math.min(1, peaks[i] ?? 0));
      if (peak < .03) continue;
      context.rect(cols[i], peakY(peak), barW, dash);
    }
    context.fill();
    context.save();
    context.globalCompositeOperation = "lighter";
    context.fillStyle = peakHalo;
    context.beginPath();
    for (let i = 0; i < bandCount; i++) {
      const peak = Math.max(0, Math.min(1, peaks[i] ?? 0));
      if (peak < .03) continue;
      context.rect(edges[i], peakY(peak) - dash, edges[i + 1] - edges[i], dash * 3);
    }
    context.fill();
    context.restore();
  };

  return {
    resize(nextWidth, nextHeight, nextRatio) {
      if (nextWidth === width && nextHeight === height && nextRatio === ratio) return;
      width = Math.max(0, Math.floor(nextWidth));
      height = Math.max(0, Math.floor(nextHeight));
      ratio = nextRatio > 0 ? nextRatio : 1;
      stale = true;
    },
    setLook(next) {
      look = { ...look, ...next };
      stale = true;
    },
    setLogo(next) {
      logo = next;
      stale = true;
    },
    setArt(next) {
      art = next && next.panel.width > 0 ? next : undefined;
      stale = true;
    },
    paint(context, frame) {
      if (frame.bars.length !== bandCount) { bandCount = frame.bars.length; stale = true; }
      if (stale) rebuild();
      if (!base || !glass || width < 2 || height < 2) return;
      context.drawImage(base as CanvasImageSource, 0, 0);
      for (const [index, meter] of meters.entries()) {
        const position = frame.available ? (index === 0 ? frame.left : frame.right) : 0;
        paintNeedle(context, meter, Math.min(VU_PIN, position));
        // The glass over this meter only (a sub-rectangle, not a full-canvas copy).
        const pad = meter.h * .02;
        const sx = Math.max(0, Math.floor(meter.x - pad)), sy = Math.max(0, Math.floor(meter.y - pad));
        const sw = Math.min(width - sx, Math.ceil(meter.w + pad * 2)), sh = Math.min(height - sy, Math.ceil(meter.h + pad * 2));
        context.drawImage(glass as CanvasImageSource, sx, sy, sw, sh, sx, sy, sw, sh);
        if (!frame.available && look.unavailableLabel) {
          context.fillStyle = "rgba(29,24,19,.75)";
          context.font = `600 ${meter.h * .07}px ${FONT}`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          context.fillText(look.unavailableLabel, meter.pivotX, meter.y + meter.h * .86);
        }
      }
      paintSpectrum(context, frame.bars, frame.peaks);
    }
  };
}
