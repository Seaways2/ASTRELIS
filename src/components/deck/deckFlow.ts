import { armPivot } from "./armGeometry";
import { CROSS_ARM, CROSS_SPRITE, DOT_SPRITE, RAMP_STEPS, type DeckSprites } from "./deckSprites";

/**
 * The optical deck's star river ("落星成河"), drawn on one canvas over the
 * scene and the row below it. Star dust orbits the disc on a tilted ellipse
 * (the back half passes behind the disc), now and then a mote falls off one
 * end of the orbit as a slow falling star, lands in the river under the disc
 * and drifts to its centre. The river only follows the overall energy and the
 * beat (never the spectrum), and every brightness eases: nothing flashes.
 *
 * Pure: no DOM. CdDeck measures the layout, steps the state with the music and
 * draws it with pre-rendered sprites (deckSprites.ts).
 */

export type DeckFlowQuality = "high" | "medium" | "low";

/** Population scale, device-pixel cap and frame interval for each quality level. */
export const DECK_FLOW_QUALITY: Record<DeckFlowQuality, { scale: number; maxDpr: number; frameMs: number }> = {
  // The river is a moving line: at 30 fps on a 60 Hz screen it stepped visibly, so high and
  // medium draw every display frame (at most ~66 fps) and low every other one. 15 / 30 ms, not
  // 16.7 / 33.3: a frame that arrives a little early must not be skipped.
  high: { scale: 1, maxDpr: 3, frameMs: 15 },
  medium: { scale: .75, maxDpr: 2, frameMs: 15 },
  low: { scale: .5, maxDpr: 1.5, frameMs: 30 }
};
/** Device pixels the canvas may use: about 0.4 M (the deck at 300 % scaling). */
export const DECK_FLOW_MAX_PIXELS = 400_000;
/** No star or line is ever brighter than this (the white cores excepted). */
export const PEAK_ALPHA = .85;
/** No drawn opacity may change by more than this in one frame, at any quality's frame interval. */
export const MAX_ALPHA_STEP = .06;
/** Shortest arm of any cross star, in CSS px. */
const MIN_ARM = 4;
/**
 * Seconds for a star to fade in or out: 0.85 × 0.05 s / 0.75 s ≈ 0.057 a frame at
 * the low quality's 50 ms. A shed mote fades off the orbit over exactly this time
 * while its falling star fades in, so the point hands over instead of flaring.
 */
const HANDOFF_S = .75;
/** Seconds for a river mote to fade back in at the river's end (its alpha is at most 0.6). */
const FADE_S = .6;

/**
 * The river's overall opacity for the decoration strength ("装饰光效强度", 0-1):
 * full at the default (0.3) and above, down to 0.55 below it (a canvas can't
 * be brighter than itself). Applied as the canvas's CSS opacity (--flow-gain).
 */
export function deckFlowGain(strength: number) {
  return Math.max(.55, Math.min(1, .55 + 1.5 * (Number.isFinite(strength) ? strength : .3)));
}

/** Backing-store scale (device pixels per CSS pixel) for a canvas of `width` × `height` CSS px. */
export function deckFlowBackingScale(dpr: number, quality: DeckFlowQuality, width: number, height: number) {
  const area = Math.max(1, width * height);
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.max(.5, Math.min(ratio, DECK_FLOW_QUALITY[quality].maxDpr, Math.sqrt(DECK_FLOW_MAX_PIXELS / area)));
}

/** Where things are, in the canvas's CSS pixels. */
export interface DeckFlowLayout {
  width: number;
  height: number;
  /** Centre of the scene (and of the disc). */
  cx: number;
  cy: number;
  /** The scene's side and the disc's outer radius. */
  scene: number;
  disc: number;
  /** Centre line of the river row. */
  riverY: number;
}

export interface DeckFlowInput {
  /** MusicDynamics: relative level and beat envelope (0-1), a beat this sample, its strength, the treble. */
  level: number;
  beat: number;
  beatHit: boolean;
  beatStrength: number;
  high: number;
  /** The disc's spin rate (0-1): the orbit turns with the disc and coasts with it. */
  spin: number;
  playing: boolean;
  /** The laser's reading head, relative to the scene's centre; undefined hides the reading arc. */
  head?: { x: number; y: number };
}

interface Point { x: number; y: number }
interface Mote {
  t: number; jitter: number; speed: number; size: number; tone: number;
  star: boolean; arm: number; tint: 0 | 1; freq: number; phase: number;
  /** Seconds since it fell off (-1 while on the orbit) and how far it has faded back in. */
  gone: number; fadeIn: number;
}
interface Faller { from: Point; via: Point; to: Point; duration: number; age: number; tone: number; tint: 0 | 1; at: Point; trail: Point[]; trailClock: number }
interface RiverMote { x: number; speed: number; offset: number; alpha: number; fade: number; landed: boolean; tint: 0 | 1; tone: number }
interface BackStar { x: number; y: number; arm: number; base: number; freq: number; phase: number; tint: 0 | 1 }

export interface DeckFlowState {
  layout: DeckFlowLayout;
  quality: DeckFlowQuality;
  seed: number;
  orbit: { a: number; b: number; tilt: number };
  motes: Mote[];
  leads: number[];
  stars: BackStar[];
  fallers: Faller[];
  river: RiverMote[];
  /** The river's eased loudness and kick swell (0-1), and its wave's travel (radians). */
  loud: number;
  pulse: number;
  phase: number;
  maxFallers: number;
  time: number;
  shed: number;
  lastBeatAt: number;
  energy: number;
  beat: number;
  high: number;
  speed: number;
  restart: number;
  spin: number;
  playing: boolean;
  /** Eases to 1 while playing and back to 0 on pause, so nothing that depends on playing jumps. */
  live: number;
  read: { radius: number; angle: number; alpha: number };
}

const TAU = Math.PI * 2;
const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const ease = (value: number, target: number, dt: number, up: number, down: number) =>
  value + (target - value) * (1 - Math.exp(-dt / (target > value ? up : down)));
/** An angle difference brought into -π…π. */
const wrapAngle = (angle: number) => ((angle + Math.PI) % TAU + TAU) % TAU - Math.PI;
const angleGap = (a: number, b: number) => Math.abs(wrapAngle(a - b));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

function random(state: { seed: number }) {
  state.seed = (Math.imul(state.seed, 1664525) + 1013904223) >>> 0;
  return state.seed / 4294967296;
}
const between = (state: { seed: number }, from: number, to: number) => from + (to - from) * random(state);

/** A point on the orbit (t in radians; jitter in px moves it off the line); d > 0 is the front half. */
export function orbitPoint(state: Pick<DeckFlowState, "layout" | "orbit">, t: number, jitter = 0) {
  const { a, b, tilt } = state.orbit, { cx, cy } = state.layout;
  const x = (a + jitter) * Math.cos(t), y = (b + .28 * jitter) * Math.sin(t);
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos, d: Math.sin(t) };
}

const riverLeft = (layout: DeckFlowLayout) => layout.width * .05;
const riverRight = (layout: DeckFlowLayout) => layout.width * .95;

function makeMote(state: DeckFlowState, index: number, count: number, star: boolean): Mote {
  const r = state.layout.disc;
  return {
    t: index / count * TAU + between(state, -.1, .1),
    jitter: star ? 0 : between(state, -.06, .06) * r,
    speed: star ? TAU / between(state, 20, 28) : TAU / 24 * between(state, .85, 1.15),
    size: between(state, 1.3, 1.9),
    tone: random(state),
    star,
    arm: between(state, 4, 6),
    tint: random(state) < .5 ? 0 : 1,
    freq: between(state, .28, .55),
    phase: between(state, 0, TAU),
    gone: -1,
    fadeIn: 1
  };
}

/** Within this distance of the centre a river mote fades out (8 % of the river's width). */
const calmOf = (layout: DeckFlowLayout) => .08 * .9 * layout.width;
/** A river mote this close to the centre is gone (landed) or starts again at an end. */
const SINK_PX = 2;
/** How visible a river mote is at `distance` from the centre: 0 by the time it reaches the sink. */
const calmFade = (distance: number, calm: number) => Math.max(0, Math.min(1, (distance - SINK_PX) / (calm - SINK_PX)));

/**
 * A river mote. A landed one arrives at x; a resident one starts already faded
 * in, so a still frame or a state rebuilt while paused shows the river's stars.
 */
function riverMote(state: DeckFlowState, landed: boolean, x?: number, tint?: 0 | 1, tone?: number): RiverMote {
  const { layout } = state, left = riverLeft(layout), right = riverRight(layout), centre = layout.width / 2;
  const side = random(state) < .5;
  const at = x ?? (side ? between(state, left, centre - 20) : between(state, centre + 20, right));
  return {
    x: at,
    speed: between(state, 7, 11),
    offset: landed ? 0 : between(state, -2, 2),
    // A landed star keeps the falling star's brightness and dims slowly from there.
    alpha: landed ? PEAK_ALPHA : between(state, .3, .6),
    fade: landed ? 1 : calmFade(Math.abs(at - centre), calmOf(layout)),
    landed,
    tint: tint ?? (random(state) < .5 ? 0 : 1),
    tone: tone ?? random(state)
  };
}

/** Fixed background stars: in the scene's corners, clear of the orbit, the laser arm and each other. */
function backStars(state: DeckFlowState, count: number) {
  const { cx, cy, scene, disc } = state.layout, pivot = armPivot(scene), box = scene / 2 - 6;
  const stars: BackStar[] = [];
  for (let tries = 0; stars.length < count && tries < 2000; tries++) {
    const x = cx + between(state, -box, box), y = cy + between(state, -box, box);
    if (Math.hypot(x - cx, y - cy) < 1.25 * disc) continue;
    if (Math.hypot(x - (cx + pivot.x), y - (cy + pivot.y)) < .33 * scene + 6) continue;
    let clear = true;
    for (let i = 0; i < 64 && clear; i++) {
      const p = orbitPoint(state, i / 64 * TAU);
      if (Math.hypot(p.x - x, p.y - y) < 8) clear = false;
    }
    if (!clear || stars.some(star => Math.hypot(star.x - x, star.y - y) < 16)) continue;
    stars.push({ x, y, arm: 4, base: between(state, .3, .6), freq: between(state, .28, .55), phase: between(state, 0, TAU), tint: random(state) < .5 ? 0 : 1 });
  }
  return stars;
}

/** A new river for a layout; the same seed always gives the same stars. */
export function createDeckFlow(layout: DeckFlowLayout, quality: DeckFlowQuality, seed = 20261205): DeckFlowState {
  const scale = DECK_FLOW_QUALITY[quality].scale, r = layout.disc, tilt = 10 * Math.PI / 180;
  // On a narrow card the orbit's ends stay 8 px inside the canvas.
  const a = Math.max(r + 4, Math.min(1.38 * r, (Math.min(layout.cx, layout.width - layout.cx) - 8) / Math.cos(tilt)));
  const state: DeckFlowState = {
    layout, quality, seed,
    orbit: { a, b: .32 * r, tilt },
    motes: [], leads: [0, Math.PI], stars: [], fallers: [], river: [], loud: 0, pulse: 0, phase: 0,
    maxFallers: Math.max(2, Math.round(8 * scale)),
    time: 0, shed: 0, lastBeatAt: -10,
    energy: 0, beat: 0, high: 0, speed: .85, restart: 1, spin: 0, playing: false, live: 0,
    read: { radius: 0, angle: 0, alpha: 0 }
  };
  const dust = Math.round(36 * scale), stars = Math.max(3, Math.round(8 * scale));
  for (let i = 0; i < dust; i++) state.motes.push(makeMote(state, i, dust, false));
  for (let i = 0; i < stars; i++) state.motes.push(makeMote(state, i, stars, true));
  state.stars = backStars(state, Math.max(3, Math.round(8 * scale)));
  for (let i = 0, n = Math.round(12 * scale); i < n; i++) state.river.push(riverMote(state, false));
  return state;
}

/** Fades the falling stars back in after a track change instead of bursting. */
export function restartDeckFlow(state: DeckFlowState) {
  state.restart = 0;
}

/**
 * The resting picture for reduced motion or animations off: no falling stars,
 * every mote back on the orbit, a calm flat river and nothing being read.
 */
export function stillDeckFlow(state: DeckFlowState) {
  state.fallers = [];
  for (const mote of state.motes) { mote.gone = -1; mote.fadeIn = 1; }
  state.energy = state.beat = state.loud = state.pulse = state.high = state.live = state.spin = 0;
  state.playing = false;
  state.read.alpha = 0;
}

function launch(state: DeckFlowState, from: Point, direction: 1 | -1, tone: number, tint: 0 | 1) {
  if (state.fallers.length >= state.maxFallers) return false;
  const right = direction > 0, { layout } = state;
  const within = (x: number, from: number, to: number) => Math.max(from, Math.min(to, x));
  state.fallers.push({
    from,
    // The curve stays on the canvas and lands on the river, even on a narrow card.
    via: { x: within(from.x + direction * 18, 2, layout.width - 2), y: from.y + 10 },
    to: { x: within(from.x + direction * between(state, 8, 16), riverLeft(layout) + 4, riverRight(layout) - 4), y: layout.riverY },
    // Long enough to fall the whole way at the eased speed below.
    duration: right ? between(state, 2.4, 2.9) : between(state, 2.9, 3.4),
    age: 0, tone, tint, at: { ...from }, trail: [], trailClock: 0
  });
  return true;
}

/**
 * How far the river swings (CSS px) for the music: loudness sets it (about 1 px
 * when quiet, 4 px when loud) and each kick swells it by up to 4 px more. It
 * stays inside the river row and goes flat as the disc stops.
 */
export function riverAmplitude(state: DeckFlowState) {
  const room = state.layout.height - state.layout.riverY - 3;
  return Math.max(0, Math.min(room, 7, Math.max(.05, state.spin) * (.6 + 3.6 * state.loud + 4 * state.pulse)));
}

/**
 * The river's height at x (CSS px): one smooth wave moving along the river,
 * the whole line swinging with the music. (2.18.52 first had narrow swells
 * running out from the centre on each kick and a dip at each landing: on a
 * 3 px river that read as twitching, not as moving with the music.)
 */
export function riverHeight(state: DeckFlowState, x: number) {
  const { layout } = state, left = riverLeft(layout), right = riverRight(layout);
  const u = clamp01((x - left) / (right - left)), envelope = Math.pow(Math.sin(Math.PI * u), .7);
  const shape = .72 * Math.sin(TAU * 1.25 * u - state.phase) + .28 * Math.sin(TAU * 2.6 * u + .7 * state.phase + 1.1);
  return layout.riverY - envelope * riverAmplitude(state) * shape;
}

/** Advances by dt seconds (at most 0.1 s, so a frame after a stall does not jump). */
export function stepDeckFlow(state: DeckFlowState, input: DeckFlowInput, dt: number) {
  const step = Math.max(0, Math.min(.1, Number.isFinite(dt) ? dt : 0));
  const { layout } = state, playing = input.playing;
  state.time += step;
  state.playing = playing;
  state.spin = clamp01(input.spin);
  // Rises over 0.4 s (not the design's 0.25 s): at the low quality's 50 ms frames
  // 0.25 s let the river's centre star brighten by 0.08 in one frame.
  state.energy = ease(state.energy, playing ? clamp01(.6 * input.level + .5 * input.beat) : 0, step, .4, 1.2);
  state.beat = ease(state.beat, playing ? clamp01(input.beat) : 0, step, .08, .45);
  // The river's height: loudness alone (up 0.3 s, down 0.9 s), and its swell on a kick (in about
  // 0.08 s, out 0.3 s: back down before the next kick at 120 BPM, so each kick reads as one swell).
  state.loud = ease(state.loud, playing ? clamp01(input.level) : 0, step, .3, .9);
  state.pulse = ease(state.pulse, playing ? clamp01(input.beat) : 0, step, .08, .3);
  state.high = ease(state.high, playing ? clamp01(input.high) : 0, step, .4, 1);
  state.speed = ease(state.speed, .85 + .3 * state.energy, step, 2, 2);
  // The wave travels faster when the music is louder and stops with the disc.
  state.phase = (state.phase + step * (1 + 1.8 * state.energy) * state.spin) % (TAU * 100);
  state.live = ease(state.live, playing ? 1 : 0, step, .45, .6);
  state.restart = Math.min(1, state.restart + step / 2);
  const travel = step * state.spin * state.speed;

  for (const mote of state.motes) {
    mote.t = (mote.t + mote.speed * travel) % TAU;
    if (mote.gone >= 0) {
      mote.gone += step;
      // Back on the far side of the orbit after 1.5 s, fading in.
      if (mote.gone > 1.9) { mote.gone = -1; mote.t = Math.PI + random(state) * Math.PI; mote.fadeIn = 0; }
    }
    if (mote.fadeIn < 1) mote.fadeIn = Math.min(1, mote.fadeIn + step / HANDOFF_S);
  }
  state.leads = state.leads.map(t => (t + TAU / 18 * travel) % TAU);

  if (playing) {
    state.shed = Math.min(1.5, state.shed + (.25 + state.energy) * step * state.restart);
    if (state.shed >= 1) {
      const mote = state.motes.find(m => m.gone < 0 && m.fadeIn >= 1 && (angleGap(m.t, 0) < .08 || angleGap(m.t, Math.PI) < .08));
      if (mote) {
        const p = orbitPoint(state, mote.t, mote.jitter);
        if (launch(state, { x: p.x, y: p.y }, Math.cos(mote.t) > 0 ? 1 : -1, mote.tone, mote.tint)) { mote.gone = 0; state.shed -= 1; }
      }
    }
    if (input.beatHit && input.beatStrength >= .65 && state.time - state.lastBeatAt >= .7) {
      state.lastBeatAt = state.time;
      // One extra falling star from the end nearer the first leading star.
      const end = Math.cos(state.leads[0]) > 0 ? 0 : Math.PI, p = orbitPoint(state, end);
      if (state.restart >= 1) launch(state, { x: p.x, y: p.y }, end === 0 ? 1 : -1, random(state), random(state) < .5 ? 0 : 1);
    }
  }

  state.fallers = state.fallers.filter(faller => {
    faller.age += step;
    faller.trailClock += step;
    const tau = Math.min(1, faller.age / faller.duration), u = .35 * tau + .65 * tau * tau, rest = 1 - u;
    faller.at = {
      x: rest * rest * faller.from.x + 2 * rest * u * faller.via.x + u * u * faller.to.x,
      y: rest * rest * faller.from.y + 2 * rest * u * faller.via.y + u * u * faller.to.y
    };
    if (faller.trailClock >= .06) {
      faller.trailClock = 0;
      faller.trail.unshift({ ...faller.at });
      faller.trail.length = Math.min(3, faller.trail.length);
    }
    if (tau < 1) return true;
    // The landed star takes over where the falling one was drawn, as bright and at
    // the same height, then settles onto the moving river line.
    const landed = riverMote(state, true, faller.to.x, faller.tint, faller.tone);
    landed.offset = faller.at.y - riverHeight(state, faller.to.x);
    state.river.push(landed);
    return false;
  });

  const centre = layout.width / 2, calm = calmOf(layout);
  for (let i = state.river.length - 1; i >= 0; i--) {
    const mote = state.river[i], direction = Math.sign(centre - mote.x) || 1;
    mote.x += direction * mote.speed * step * (playing ? 1 : .22);
    if (mote.landed) { mote.alpha = Math.max(.4, mote.alpha - step * .05); mote.offset *= Math.exp(-step / .2); }
    mote.fade = Math.min(1, mote.fade + step / FADE_S);
    const distance = Math.abs(mote.x - centre);
    if (distance < calm) {
      mote.fade = Math.min(mote.fade, calmFade(distance, calm));
      if (distance < SINK_PX) {
        if (mote.landed) state.river.splice(i, 1);
        else { mote.x = random(state) < .5 ? riverLeft(layout) + between(state, 0, 8) : riverRight(layout) - between(state, 0, 8); mote.fade = 0; }
      }
    }
  }

  if (input.head) {
    const radius = Math.hypot(input.head.x, input.head.y), angle = Math.atan2(input.head.y, input.head.x);
    // Radius and angle both glide (like the arm's 0.58 s CSS turn), so the gap never jumps.
    const fresh = state.read.alpha < .01;
    state.read.radius = fresh ? radius : ease(state.read.radius, radius, step, .6, .6);
    state.read.angle = fresh ? angle : state.read.angle + wrapAngle(angle - state.read.angle) * (1 - Math.exp(-step / .6));
  }
  state.read.alpha = ease(state.read.alpha, input.head && playing ? 1 : 0, step, .2, .2);
}

/** Nothing left to move: playback has stopped, the disc has coasted and every star has landed. */
export function deckFlowSettled(state: DeckFlowState) {
  return !state.playing && state.spin === 0 && !state.fallers.length
    && state.energy < .005 && state.beat < .005 && state.loud < .005 && state.pulse < .005 && state.read.alpha < .005 && state.live < .005;
}

/**
 * How far a point is clear of the disc (0-1), eased over a band wide enough that
 * a star crossing the rim at full orbit speed changes by under 0.06 a 50 ms frame.
 * Behind the disc the band starts `margin` px out, so a cross's arms (not only
 * its centre) are gone before they reach the cover.
 */
function occlusion(state: DeckFlowState, x: number, y: number, front: boolean, margin = 0) {
  const { cx, cy, disc } = state.layout, distance = Math.hypot(x - cx, y - cy);
  return front ? smoothstep(disc - 6, disc + 2, distance) : smoothstep(disc - 2 + margin, disc + 12 + margin, distance);
}
/** Behind the disc a star fades out; in front of it it is only held to 0.55 so it never washes over the cover. */
const capped = (alpha: number, clear: number, front: boolean) => {
  if (!front) return alpha * clear;
  const held = Math.min(alpha, .55);
  return held + (alpha - held) * clear;
};

function cross(context: CanvasRenderingContext2D, sprite: CanvasImageSource, x: number, y: number, arm: number, alpha: number) {
  if (alpha <= .004) return;
  context.globalAlpha = Math.min(1, alpha);
  const size = arm * CROSS_SPRITE / CROSS_ARM;
  context.drawImage(sprite, x - size / 2, y - size / 2, size, size);
}
function dot(context: CanvasRenderingContext2D, sprites: DeckSprites, tone: number, x: number, y: number, diameter: number, alpha: number) {
  if (alpha <= .004) return;
  context.globalAlpha = Math.min(1, alpha);
  const size = diameter * DOT_SPRITE / 8;
  context.drawImage(sprites.dots[Math.round(clamp01(tone) * (sprites.dots.length - 1))], x - size / 2, y - size / 2, size, size);
}
const twinkle = (freq: number, phase: number, time: number, amount: number) =>
  1 - amount + amount * (.5 + .5 * Math.sin(TAU * freq * time + phase));

/** Draws one frame. The canvas transform must already map CSS pixels. */
export function drawDeckFlow(context: CanvasRenderingContext2D, state: DeckFlowState, sprites: DeckSprites) {
  const { layout } = state, light = sprites.light, energy = state.energy;
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = 1;
  context.clearRect(0, 0, layout.width, layout.height);
  context.globalCompositeOperation = light ? "source-over" : "lighter";
  context.lineCap = "butt";
  const live = state.live, flicker = .08 + live * (.07 + .40 * state.high);
  // A shed mote fades off the orbit exactly as its falling star fades in (HANDOFF_S), so the point never flares.
  const vanish = (mote: Mote) => mote.gone >= 0 ? Math.max(0, 1 - mote.gone / HANDOFF_S) : mote.fadeIn;

  const half = (front: boolean) => {
    // The orbit line: 80 short segments, coloured from the first colour (left) to the second (right).
    context.lineWidth = 1;
    for (let i = 0; i < 80; i++) {
      const t0 = i / 80 * TAU, t1 = (i + 1) / 80 * TAU, mid = (t0 + t1) / 2;
      if ((Math.sin(mid) > 0) !== front) continue;
      const a = orbitPoint(state, t0), b = orbitPoint(state, t1), m = orbitPoint(state, mid);
      const alpha = capped((.08 + .16 * energy) * (.775 + .225 * m.d) * (front ? 1 : .5), occlusion(state, m.x, m.y, front), front);
      if (alpha <= .004) continue;
      context.globalAlpha = alpha;
      context.strokeStyle = sprites.ramp[Math.round((1 + Math.cos(mid)) / 2 * (RAMP_STEPS - 1))];
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.stroke();
    }
    for (const mote of state.motes) {
      const p = orbitPoint(state, mote.t, mote.jitter);
      if ((p.d > 0) !== front) continue;
      const depth = .775 + .225 * p.d, size = .95 + .2 * p.d;
      if (mote.star) {
        // Never under the 4 px minimum, even behind the disc and in a quiet passage.
        const arm = Math.max(MIN_ARM, mote.arm * size * (1 + .2 * energy));
        // Hidden by its largest arm, so the energy never moves where it starts to hide.
        const reach = Math.max(MIN_ARM, mote.arm * size * 1.2);
        cross(context, sprites.cross[mote.tint], p.x, p.y, arm,
          capped(Math.min(PEAK_ALPHA, .8 * twinkle(mote.freq, mote.phase, state.time, flicker) * depth * vanish(mote)), occlusion(state, p.x, p.y, front, reach), front));
      } else dot(context, sprites, mote.tone, p.x, p.y, mote.size * size,
        capped(Math.min(PEAK_ALPHA, (.30 + .40 * energy) * depth * vanish(mote)), occlusion(state, p.x, p.y, front, 1), front));
    }
    for (const t of state.leads) {
      const p = orbitPoint(state, t);
      if ((p.d > 0) !== front) continue;
      const arm = 8 * (1 + .30 * state.beat) * (.95 + .2 * p.d), reach = 8 * 1.3 * (.95 + .2 * p.d);
      cross(context, sprites.accent, p.x, p.y, arm, capped(.75 * (.775 + .225 * p.d), occlusion(state, p.x, p.y, front, reach), front));
    }
  };

  half(false);
  for (const star of state.stars) cross(context, sprites.cross[star.tint], star.x, star.y, star.arm, star.base * .8 * twinkle(star.freq, star.phase, state.time, flicker));
  half(true);

  if (state.read.alpha > .004 && state.read.radius > 0) {
    // The track being read: a still ring through the laser's head, open around the head.
    context.globalAlpha = .14 * state.read.alpha;
    context.strokeStyle = sprites.accentColor;
    context.lineWidth = 1;
    context.beginPath();
    context.arc(layout.cx, layout.cy, state.read.radius, state.read.angle + .436, state.read.angle - .436 + TAU);
    context.stroke();
  }

  for (const faller of state.fallers) {
    const appear = Math.min(1, faller.age / HANDOFF_S);
    faller.trail.forEach((point, index) => dot(context, sprites, faller.tone, point.x, point.y, 1.2, [.35, .2, .1][index] * appear));
    // A dot for the first 40 % of the fall, then it opens into a small cross over at least HANDOFF_S
    // (still open well before it lands: a fall lasts 2.4 s or more).
    const opened = clamp01((faller.age - .4 * faller.duration) / Math.max(.15 * faller.duration, HANDOFF_S));
    dot(context, sprites, faller.tone, faller.at.x, faller.at.y, 1.6, PEAK_ALPHA * (1 - opened) * appear);
    cross(context, sprites.cross[faller.tint], faller.at.x, faller.at.y, 4, PEAK_ALPHA * opened * appear);
  }

  // The river: a soft 4 px band under a 1 px line, the first colour on the left and the second on the right.
  const left = riverLeft(layout), right = riverRight(layout);
  const gradient = context.createLinearGradient(left, 0, right, 0);
  sprites.ramp.forEach((color, index) => gradient.addColorStop(index / (sprites.ramp.length - 1), color));
  context.strokeStyle = gradient;
  context.lineCap = "round";
  context.beginPath();
  for (let i = 0; i <= 96; i++) {
    const x = left + (right - left) * i / 96, y = riverHeight(state, x);
    if (i) context.lineTo(x, y); else context.moveTo(x, y);
  }
  context.lineWidth = 4;
  context.globalAlpha = .10 + .10 * energy;
  context.stroke();
  context.lineWidth = 1;
  context.globalAlpha = .22 + live * (.16 + .32 * energy);
  context.stroke();
  context.lineCap = "butt";
  for (const mote of state.river) {
    const y = riverHeight(state, mote.x) + mote.offset;
    if (mote.landed) cross(context, sprites.cross[mote.tint], mote.x, y, 4, mote.alpha * mote.fade);
    else dot(context, sprites, clamp01((mote.x - left) / (right - left)), mote.x, y, 1.3, mote.alpha * mote.fade);
  }
  const centre = layout.width / 2;
  cross(context, sprites.accent, centre, riverHeight(state, centre), 6, .30 + .45 * energy);
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
}
