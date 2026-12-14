import { Gradient, gradientShader, gradientUniforms } from "../auroraPalette";
import { oklchOfRgb, rgbOfOklch } from "../../utils/color";
import type { Rgb } from "../galaxyPalette";
import { frameIsDue, nextFrameDue } from "../framePacing";
import { FULLSCREEN_VERTEX, GlSetupError, createProgram, createTarget, deleteTarget, type GL, type Program, type RenderTarget } from "../gl/program";
import { MusicDynamics } from "../musicDynamics";
import type { VisualizerAudioSource, VisualizerLayout, VisualizerScene, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { BLOOM_BANDS, bloomSettled, bloomWave, createBloomDrive, stepBloomDrive } from "./particleBloomDrive";

/**
 * Particle Bloom (粒子星环): a ring of fine points tilted towards the viewer,
 * in the current accent, with a dark hole in the middle, two sparse ripples and
 * a few loose motes around it. Drawn with WebGL2: one static vertex buffer
 * (angle, cross-section offsets, seed, layer), the ring computed and
 * projected in the vertex shader, soft points in the fragment shader, all in
 * one drawArrays(POINTS). The light goes into a half-float target, a small
 * separable blur adds the glow, and the composite tone-maps it, so many
 * overlapping points never clip to a white blob.
 *
 * The music (particleBloomDrive.ts): bass breathes the radius, mids make the
 * band-shaped waves, treble twinkles short rows of points, each band pushes
 * spikes out along the ring where its frequency sits (bass at the sides,
 * treble at the front and back), a beat sends one wave outwards,
 * and the left/right balance rolls the ring slightly. Silence leaves it dim.
 */

/** What Particle Bloom borrows from visualizerScene.ts (passed in, as for Studio VU). */
export interface ParticleBloomHelpers {
  visualizerTargetFps(options: Pick<VisualizerSceneOptions, "playbackActive" | "settings">): number;
  visualizerSceneStructure(options: VisualizerSceneOptions): string;
  parseAccent(value: string): Rgb;
}

/** Points made once; the quality level only changes how many are drawn. */
export const BLOOM_MAX_POINTS = 60000;
/** Points drawn at the medium level; high draws 1.5×, low half (see bloomPointCount). */
export const BLOOM_MEDIUM_POINTS = 40000;
const FLOATS_PER_POINT = 5;
/** The ring's plane is tilted this far from edge-on (the camera's elevation): an ellipse about half as tall as wide. */
const TILT = 25 * Math.PI / 180;
const REST_AFTER_STILL_MS = 1000;
const REST_LATEST_MS = 8000;

/** Layers of points (the fifth float of each point). */
export const BLOOM_LAYER = { strand: 0, column: 1, ripple: 2, dust: 3, mote: 4 } as const;

/** Positive for the bright ridge, negative for the folded outer sheet. */
const STRANDS_PER_FAMILY = 12;
const STRAND_FAMILIES = [1, -1];
/** Spectrum columns standing on the ring, evenly round it. */
export const BLOOM_COLUMNS = 240;

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

/**
 * The points for one quality level, from a fixed seed. Five floats each:
 * an angle round the ring, two layer parameters, a seed and the layer.
 * - strand (about half): streams following the ridge and outer sheet;
 *   the same lane coordinate follows a full turn around the ring.
 *   parameters: lane phase and family sign.
 * - column (about 15%): stacks of dots standing up from the ring, one stack
 *   per BLOOM_COLUMNS slot; parameters: height share in the stack, the slot's
 *   own reach.
 * - ripple: two thin dotted rings outside; parameter: their radius.
 * - dust: points scattered through a wide disc round the ring; parameters:
 *   radius and height.
 * - mote: a few large out-of-focus lights in front; parameters: x and y.
 * Every level lays its points out afresh (denser lines at higher levels).
 */
export function bloomPoints(count = BLOOM_MEDIUM_POINTS, seed = 20261213): Float32Array {
  const random = seeded(seed);
  const data = new Float32Array(count * FLOATS_PER_POINT);
  let n = 0;
  const put = (theta: number, a: number, b: number, layer: number) => {
    if (n >= count) return;
    const at = n++ * FLOATS_PER_POINT;
    data[at] = theta;
    data[at + 1] = a;
    data[at + 2] = b;
    data[at + 3] = random();
    data[at + 4] = layer;
  };
  const tau = Math.PI * 2;
  // Motes keep to the edges and the bottom, clear of the ring's middle.
  const motes = Math.min(36, Math.round(count * .0008));
  for (let i = 0; i < motes; i++) {
    const side = random() < .5 ? -1 : 1;
    const low = random() < .45;
    put(random() * tau, low ? (random() - .5) * 3 : side * (1.05 + random() * .7), low ? -.62 - random() * .35 : (random() - .5) * 1.4, BLOOM_LAYER.mote);
  }
  // Strands: about half the points.
  const perStrand = Math.max(60, Math.floor(count * .5 / (STRANDS_PER_FAMILY * STRAND_FAMILIES.length)));
  STRAND_FAMILIES.forEach(kind => {
    for (let k = 0; k < STRANDS_PER_FAMILY; k++) {
      const phase = (k + .5) / STRANDS_PER_FAMILY * tau;
      for (let i = 0; i < perStrand; i++) put((i + (k % 2) * .5) / perStrand * tau, phase, kind, BLOOM_LAYER.strand);
    }
  });
  // Columns: about 15%.
  const perColumn = Math.max(8, Math.floor(count * .15 / BLOOM_COLUMNS));
  for (let c = 0; c < BLOOM_COLUMNS; c++) {
    const reach = .25 + .75 * random();
    for (let j = 0; j < perColumn; j++) put((c + .5) / BLOOM_COLUMNS * tau, j / (perColumn - 1), reach, BLOOM_LAYER.column);
  }
  // Two dotted ripples: about 5%.
  const perRipple = Math.floor(count * .025);
  for (const radius of [1.3, 1.5]) for (let i = 0; i < perRipple; i++) put(i / perRipple * tau, radius, 0, BLOOM_LAYER.ripple);
  // Dust: the rest, thinning outwards, a little above and below the ring's plane.
  while (n < count) {
    const radius = .78 + 1.44 * random() ** 1.65;
    put(random() * tau, radius, (random() - .5) * (.25 + radius * .35), BLOOM_LAYER.dust);
  }
  return data;
}

/** Points drawn for a quality level's particle scale: low 20 000, medium 40 000, high 60 000. */
export const bloomPointCount = (particleScale = 1) =>
  Math.round(BLOOM_MEDIUM_POINTS * (particleScale >= 1.2 ? 1.5 : particleScale < .8 ? .5 : 1));

type Linear = [number, number, number];
/** Theme, saturated neighbour and pale highlight, in linear RGB.
 * Continuous offsets avoid sudden palette flips as a cover changes hue.
 * A neutral accent fades all three stops to silver instead of inventing a hue.
 */
export function bloomColours(accent: Rgb): [Linear, Linear, Linear] {
  const [, chroma, hue] = oklchOfRgb([...accent]);
  const strength = Math.min(1, chroma / .105);
  const radians = hue * Math.PI / 180;
  const shade = hue - 32 * Math.sin(radians);
  const highlight = hue + 24 * Math.cos(radians - Math.PI / 6);
  const stop = (lightness: number, saturation: number, angle: number) =>
    rgbOfOklch(lightness, saturation * strength, angle).map(channel => (channel / 255) ** 2.2) as Linear;
  return [stop(.79, .19, hue), stop(.65, .23, shade), stop(.9, .105, highlight)];
}

const POINT_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aPoint;
layout(location = 1) in float aLayer;
uniform sampler2D uBands;
uniform float uBandCount;
uniform vec2 uView;
uniform float uFinish, uRatio, uSize, uMaxPoint, uGain, uTime;
uniform float uSpin, uRipple, uLoud, uBass, uMid, uHigh, uWave, uWaveAge, uRoll, uTilt, uTwinkle;
${gradientShader}
uniform vec3 uColorA, uColorB, uColorC;
out vec3 vColor;
out float vMote;
const float PI = 3.14159265;
const float TAU = 6.2831853;
float hash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
// Round the ring: bass at the left and right ends, where its columns stand clear of the ring's
// outline, rising to treble at the front and back (the spectrum four times, mirrored).
float frequencyAt(float theta) { return abs(sin(theta)); }
float bandAt(float f) { return texture(uBands, vec2((f * (uBandCount - 1.0) + .5) / uBandCount, .5)).r; }
// Accent through the highlight to the deeper shade, then back to the accent.
vec3 palette(float t) {
  float x = fract(t) * 5.0;
  if (x < 1.2) return uColorA;
  if (x < 2.0) return mix(uColorA, uColorC, (x - 1.2) / .8);
  if (x < 2.8) return mix(uColorC, uColorB, (x - 2.0) / .8);
  if (x < 4.0) return uColorB;
  return mix(uColorB, uColorA, x - 4.0);
}
void main() {
  float layer = aLayer;
  float seed = aPoint.w;
  float theta = aPoint.x + uSpin;
  float f = frequencyAt(theta);
  float level = bandAt(f);
  float breath = 1.0 + uBass * .037;
  float front = .8 + uWaveAge * 1.3;
  float twinkle = .5 + .5 * sin(uTime * (4.0 + seed * 9.0) + seed * 40.0);
  vec3 p;
  float bright, size = uSize, hue, white = 0.0;
  bool mote = false;
  float ridge = 0.0, tint = 0.0;
  if (layer < 2.5) {
    ridge = sin(theta*5.0 + uRipple)*(.029 + uMid*.054)
    + sin(theta*3.0 - uRipple*.6)*.038 + .016*sin(13.0*theta + uRipple);
    tint = aPoint.x/TAU*4.0 + .12*sin(theta*7.0 + uRipple*.5);
  }
  if (layer < .5) {
    // A narrow luminous ridge and a much wider folded sheet. Integer
    // harmonics keep both ends of every stream joined as the ring turns.
    float lane = aPoint.y / TAU;
    bool core = aPoint.z > 0.0;
    float t = theta;
    float flow = 3.0*t - uRipple + .7*sin(5.0*t + uRipple);
    float fold = sin(flow + lane*3.8) + .48*sin(7.0*t + lane*5.0 + uRipple);
    // Keep the middle lanes tight and fan out only the edges of the ridge.
    float side = 2.0*lane - 1.0;
    float shoulder = core ? side*side : 0.0;
    float spread = core ? .038 + .064*shoulder : .43;
    float offset = (lane - .5)*spread + (core ? .0 : .042*sin(flow + 12.0*lane));
    float scatter = (seed - .5)*(core ? .015 + .021*shoulder : .014);
    float r = breath + offset + scatter + .032*sin(flow) + offset*fold*.48;
    float delta = (r - front)/.085;
    float wave = uWave*exp(-delta*delta);
    r += wave*.026;
    float y = ridge + scatter + offset*(.59 + .51*level)*fold
      + (core ? .009 + .021*shoulder : .068)*sin(11.0*t + lane*4.0 - uRipple);
    p = vec3(cos(t)*r, y, sin(t)*r);
    float glint = pow(seed, 6.0)*twinkle*uTwinkle;
    float light = .4 + .75*uLoud + .8*level + wave + glint*(1.0 + uHigh);
    bright = light*(core ? 1.05 : .74 + .55*fold*fold);
    size *= (core ? 1.08 : 1.09) + .52*glint;
    hue = tint + (core ? .05*lane + .09*side*shoulder : .32*lane + .17);
    white = core ? .045 + .15*glint : .05*glint;
  } else if (layer < 1.5) {
    // Fan the stacks out from the ridge. Far stacks rise above it,
    // near stacks reach towards the viewer and leave the centre dark.
    float h = aPoint.y;
    float burst = smoothstep(.1, .79, level*(1.0 + 1.2*f));
    float cluster = .8 + .2*sin(9.0*theta + uRipple*.5);
    float reach = clamp(cluster*burst*burst*aPoint.z*aPoint.z*1.15, 0.0, 1.0);
    float shown = smoothstep(h-.045,h+.025,reach)*smoothstep(.025,.085,reach);
    float tip = smoothstep(reach - .17, reach, h);
    float r = breath + h*(.31 - .05*sin(theta));
    float lift = mix(.34, -.045, smoothstep(-.1,.5,sin(theta)));
    p = vec3(cos(theta)*r, ridge + h*lift, sin(theta)*r);
    bright = shown*(2.55 + .9*uLoud + 1.5*tip)*(.9 + .25*twinkle*uTwinkle);
    size *= shown*(1.3 + .22*tip);
    hue = tint + h*.13;
    white = .065 + tip*.12;
  } else if (layer < 2.5) {
    float edge = aPoint.y - 1.3;
    float r = (aPoint.y + .085*sin(5.0*theta + uRipple + edge*11.0))*breath;
    float delta = (r - front)/.09;
    float wave = uWave*exp(-delta*delta);
    float y = ridge + .13*sin(theta*3.0 + uRipple + edge*13.0) + .035*sin(theta*19.0-uRipple);
    p = vec3(cos(theta)*r, y + (seed-.5)*.026, sin(theta)*r);
    bright = (.16 + .33*uLoud + level*.35 + wave*1.5)*(.18 + seed*seed*2.4);
    size *= .65 + seed*.55;
    hue = tint + edge + .27;
  } else if (layer < 3.5) {
    float angle = aPoint.x + uSpin;
    p = vec3(cos(angle)*aPoint.y, aPoint.z*.54 + sin(uTime*.2 + seed*30.0)*.03, sin(angle)*aPoint.y);
    float spark = pow(seed, 14.0);
    bright = (.17 + .28*uLoud)*(.3 + twinkle)*(.45 + 7.0*spark);
    size *= .65 + seed*.45 + spark*1.25;
    hue = seed + .12*sin(aPoint.x*3.0);
  } else {
    // Out-of-focus lights in front of the ring, placed in view space.
    mote = true;
    p = vec3(aPoint.y + sin(uTime * .05 + seed * 10.0) * .06, aPoint.z, 0.0);
    bright = .15 + .13 * uLoud + .11 * hash(seed * 3.3);
    size = uSize * (2.5 + 7.5 * hash(seed * 7.1)) * clamp(uView.y, .7, 1.0);
    hue = seed;
  }
  float perspective = 1.0, near = 1.0;
  if (!mote) {
    float ct = cos(uTilt), st = sin(uTilt);
    p = vec3(p.x, p.y * ct - p.z * st, p.y * st + p.z * ct);
    float cr = cos(uRoll + .105), sr = sin(uRoll + .105);
    p.xy = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
    perspective = 4.6 / max(.4, 4.6 - p.z);
    near = clamp((p.z + 1.2) / 2.4, 0.0, 1.0);
  }
  gl_Position = vec4(p.x * perspective * uView.y / uView.x, p.y * perspective * uView.y + .025, 0.0, 1.0);
  vec3 pigment = mix(palette(hue),auroraColour(.5+.5*cos(theta)),uMix);
  vec3 colour = mix(pigment, vec3(1.0), clamp(white, 0.0, .6));
  // Compress the bright folds locally, preserving fine grains on the near edge.
  float foldLight=smoothstep(.76,.99,abs(cos(theta)));
  if(mote) bright*=1.-.56*uFinish;
  else bright/=1.+uFinish*foldLight*.19*bright;
  vColor = colour * bright * uGain * (mote ? 1.0 : .92 + .18 * near);
  vMote = mote ? 1.0 : 0.0;
  gl_PointSize = clamp(size * (mote ? 1.0 : pow(perspective, 1.4)) * uRatio, 1.0, uMaxPoint);
}`;

const POINT_FRAGMENT = `#version 300 es
precision mediump float;
in vec3 vColor;
in float vMote;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  // Points: a bright core with a soft edge. Motes: an out-of-focus disc with a slightly brighter rim.
  float a = vMote > .5 ? (1.0 - smoothstep(.55, 1.0, d)) * (.7 + .3 * smoothstep(.5, 1.0, d)) : exp(-d * 5.0) + .35 * exp(-d * 1.6) * (1.0 - d);
  outColor = vec4(vColor * a, 0.0);
}`;

const DOWNSAMPLE_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
void main() {
  vec2 o = uTexel * .5;
  outColor = .25 * (texture(uSource, vUv + vec2(-o.x, -o.y)) + texture(uSource, vUv + vec2(o.x, -o.y))
    + texture(uSource, vUv + vec2(-o.x, o.y)) + texture(uSource, vUv + vec2(o.x, o.y)));
}`;

const BLUR_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uStep;
out vec4 outColor;
void main() {
  vec4 sum = texture(uSource, vUv) * .2270270270;
  sum += (texture(uSource, vUv + uStep * 1.3846153846) + texture(uSource, vUv - uStep * 1.3846153846)) * .3162162162;
  sum += (texture(uSource, vUv + uStep * 3.2307692308) + texture(uSource, vUv - uStep * 3.2307692308)) * .0702702703;
  outColor = sum;
}`;

const COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uGlow;
uniform float uGlowGain, uExposure;
out vec4 outColor;
void main() {
  vec3 light = texture(uScene, vUv).rgb + texture(uGlow, vUv).rgb * uGlowGain;
  vec3 c = vec3(1.0) - exp(-light * uExposure);
  c = pow(c, vec3(.56));
  // A little noise against banding in the dark falloff.
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.0;
  c = clamp(c, 0.0, 1.0);
  // Premultiplied light on a transparent canvas: OBS and the wallpaper show through, and the
  // light theme inverts it into ink like the other modes (hue kept by the CSS hue-rotate).
  outColor = vec4(c, max(max(c.r, c.g), c.b));
}`;

const POINT_UNIFORMS = [...gradientUniforms, "uFinish", "uBands", "uBandCount", "uView", "uRatio", "uSize", "uMaxPoint", "uGain", "uTime", "uSpin", "uRipple", "uLoud", "uBass", "uMid",
  "uHigh", "uWave", "uWaveAge", "uRoll", "uTilt", "uTwinkle", "uColorA", "uColorB", "uColorC"] as const;

interface GlResources {
  points: Program;
  downsample: Program;
  blur: Program;
  composite: Program;
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  emptyVao: WebGLVertexArrayObject;
  bands: WebGLTexture;
  halfFloat: boolean;
  maxPoint: number;
  /** How many points the buffer holds (the quality level's layout). */
  uploaded: number;
  scene?: RenderTarget;
  glowA?: RenderTarget;
  glowB?: RenderTarget;
}

/**
 * Particle Bloom as a VisualizerScene. It takes the canvas's webgl2 context
 * (never a 2D one); when that or any GL resource cannot be made, failure()
 * says why, nothing is drawn, and the page puts the spectrum on a new canvas.
 * A lost context pauses drawing and the resources are rebuilt on restore.
 */
export function createParticleBloomScene(
  canvas: VisualizerSurface,
  initialOptions: VisualizerSceneOptions,
  helpers: ParticleBloomHelpers,
  onFps?: (fps: number) => void
): VisualizerScene {
  let options = initialOptions;
  const structure = helpers.visualizerSceneStructure(options);
  let failure: string | undefined;
  let lost = false;
  let disposed = false;
  let gl: GL | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false
    }) as GL | null;
  } catch (error) {
    failure = `webgl2: ${(error as Error).message}`;
  }
  if (!gl && !failure) failure = "webgl2 unavailable";

  // MusicDynamics reads these live; update() writes new slider values into them.
  const musicSettings = { sensitivity: options.settings.sensitivity, decaySpeed: options.settings.decaySpeed };
  const music = new MusicDynamics(musicSettings);
  const drive = createBloomDrive(BLOOM_BANDS);
  const bandBytes = new Uint8Array(BLOOM_BANDS);
  const gradient = new Gradient(options.aurora);
  const colours = bloomColours(helpers.parseAccent(options.accent));
  let targetColours = colours;
  let colourTime = 0;
  let accent = options.accent;
  let resources: GlResources | undefined;
  let layout: VisualizerLayout | undefined;
  let nextDue = 0, lastDraw = 0, clock = 0;
  let fpsFrames = 0, fpsStarted = 0;
  let resting = false, pausedAt = -1, stillSince = -1;

  const playingOf = () => options.playing ?? options.playbackActive;
  const pointCount = () => bloomPointCount(options.budget?.particleScale);
  /** The glow's share of the canvas: half at medium and high, a quarter at low. */
  const glowDivisor = () => (options.budget?.particleScale ?? 1) < .8 ? 4 : 2;

  const release = () => {
    if (!gl || !resources) return;
    const r = resources;
    resources = undefined;
    if (gl.isContextLost()) return;
    for (const program of [r.points, r.downsample, r.blur, r.composite]) gl.deleteProgram(program.program);
    gl.deleteVertexArray(r.vao);
    gl.deleteVertexArray(r.emptyVao);
    gl.deleteBuffer(r.buffer);
    gl.deleteTexture(r.bands);
    deleteTarget(gl, r.scene);
    deleteTarget(gl, r.glowA);
    deleteTarget(gl, r.glowB);
  };

  const sizeTargets = () => {
    if (!gl || !resources || !layout) return;
    const width = Math.max(1, layout.width), height = Math.max(1, layout.height);
    const divisor = glowDivisor();
    const glowWidth = Math.max(1, Math.round(width / divisor)), glowHeight = Math.max(1, Math.round(height / divisor));
    const r = resources;
    if (r.scene?.width !== width || r.scene?.height !== height) {
      deleteTarget(gl, r.scene);
      r.scene = undefined;
      r.scene = createTarget(gl, width, height, r.halfFloat);
    }
    if (r.glowA?.width !== glowWidth || r.glowA?.height !== glowHeight) {
      deleteTarget(gl, r.glowA);
      deleteTarget(gl, r.glowB);
      r.glowA = r.glowB = undefined;
      r.glowA = createTarget(gl, glowWidth, glowHeight, r.halfFloat);
      r.glowB = createTarget(gl, glowWidth, glowHeight, r.halfFloat);
    }
  };

  const build = () => {
    if (!gl || disposed) return;
    try {
      const halfFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
      const points = createProgram(gl, POINT_VERTEX, POINT_FRAGMENT, POINT_UNIFORMS);
      const downsample = createProgram(gl, FULLSCREEN_VERTEX, DOWNSAMPLE_FRAGMENT, ["uSource", "uTexel"]);
      const blur = createProgram(gl, FULLSCREEN_VERTEX, BLUR_FRAGMENT, ["uSource", "uStep"]);
      const composite = createProgram(gl, FULLSCREEN_VERTEX, COMPOSITE_FRAGMENT, ["uScene", "uGlow", "uGlowGain", "uExposure"]);
      const vao = gl.createVertexArray(), emptyVao = gl.createVertexArray(), buffer = gl.createBuffer(), bands = gl.createTexture();
      if (!vao || !emptyVao || !buffer || !bands) throw new GlSetupError("buffer allocation failed");
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const uploaded = pointCount();
      gl.bufferData(gl.ARRAY_BUFFER, bloomPoints(uploaded), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, FLOATS_PER_POINT * 4, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, FLOATS_PER_POINT * 4, 16);
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, bands);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BLOOM_BANDS, 1, 0, gl.RED, gl.UNSIGNED_BYTE, bandBytes);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
      resources = { points, downsample, blur, composite, vao, emptyVao, buffer, bands, halfFloat, maxPoint: range ? range[1] : 64, uploaded };
      sizeTargets();
      failure = undefined;
    } catch (error) {
      release();
      if (!gl.isContextLost()) failure = (error as Error).message || "GL setup failed";
    }
  };

  const target = canvas as unknown as EventTarget;
  function onLost(event: Event) {
    event.preventDefault();
    lost = true;
    resources = undefined;
  }
  function onRestore() {
    lost = false;
    build();
    resting = false;
  }
  if (gl) {
    target.addEventListener?.("webglcontextlost", onLost);
    target.addEventListener?.("webglcontextrestored", onRestore);
    build();
  }

  const pass = (program: Program, target: RenderTarget | undefined, width: number, height: number) => {
    const context = gl!;
    context.bindFramebuffer(context.FRAMEBUFFER, target ? target.framebuffer : null);
    context.viewport(0, 0, width, height);
    context.useProgram(program.program);
  };

  const render = () => {
    const context = gl!, r = resources!, size = layout!;
    if (!r.scene || !r.glowA || !r.glowB) return;
    const u = r.points.uniforms;
    // The ring fills about 72% of the width (perspective included), or less when the canvas is short.
    const aspect = size.width / Math.max(1, size.height);
    const scale = Math.min(.65 * aspect, 1.0);
    const count = pointCount();
    // A new quality level lays the points out again (a level change, not a slider drag).
    if (r.uploaded !== count) {
      context.bindBuffer(context.ARRAY_BUFFER, r.buffer);
      context.bufferData(context.ARRAY_BUFFER, bloomPoints(count), context.STATIC_DRAW);
      r.uploaded = count;
    }
    const settings = options.settings;
    const calm = Boolean(options.calm);
    context.bindTexture(context.TEXTURE_2D, r.bands);
    for (let i = 0; i < BLOOM_BANDS; i++) bandBytes[i] = Math.round(Math.max(0, Math.min(1, drive.bands[i])) * 255);
    context.texSubImage2D(context.TEXTURE_2D, 0, 0, 0, BLOOM_BANDS, 1, context.RED, context.UNSIGNED_BYTE, bandBytes);

    pass(r.points, r.scene, r.scene.width, r.scene.height);
    context.clearColor(0, 0, 0, 0);
    context.clear(context.COLOR_BUFFER_BIT);
    context.enable(context.BLEND);
    context.blendFunc(context.ONE, context.ONE);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, r.bands);
    context.uniform1i(u.uBands, 0);
    context.uniform1f(u.uBandCount, BLOOM_BANDS);
    context.uniform2f(u.uView, aspect, scale);
    context.uniform1f(u.uRatio, size.ratio);
    context.uniform1f(u.uSize, 1.3 + Math.max(.5, Math.min(4, settings.lineWidth)) * .5);
    context.uniform1f(u.uMaxPoint, r.maxPoint);
    // Fewer points each carry a little more light, so the levels look alike.
    context.uniform1f(u.uFinish, options.aurora?.refined ? 1 : 0);
    context.uniform1f(u.uGain, .38 * Math.sqrt(BLOOM_MEDIUM_POINTS / count) * (r.halfFloat ? 1 : .8));
    context.uniform1f(u.uTime, clock);
    context.uniform1f(u.uSpin, drive.spin);
    context.uniform1f(u.uRipple, drive.ripple);
    context.uniform1f(u.uLoud, drive.loud);
    context.uniform1f(u.uBass, drive.bass);
    context.uniform1f(u.uMid, drive.mid);
    context.uniform1f(u.uHigh, drive.high);
    const flash = Math.max(0, Math.min(2, settings.flashStrength ?? 1)) * (calm ? .4 : 1);
    context.uniform1f(u.uWave, bloomWave(drive) * flash);
    context.uniform1f(u.uWaveAge, drive.waveAge);
    context.uniform1f(u.uRoll, drive.roll);
    context.uniform1f(u.uTilt, TILT);
    context.uniform1f(u.uTwinkle, Math.max(0, Math.min(2, settings.glintAmount ?? 1)) * .9);
    gradient.bind(context,r.points);
    context.uniform3fv(u.uColorA, colours[0]);
    context.uniform3fv(u.uColorB, colours[1]);
    context.uniform3fv(u.uColorC, colours[2]);
    context.bindVertexArray(r.vao);
    context.drawArrays(context.POINTS, 0, count);
    context.disable(context.BLEND);

    // Glow: down to the glow size, then two widening separable blurs.
    context.bindVertexArray(r.emptyVao);
    pass(r.downsample, r.glowA, r.glowA.width, r.glowA.height);
    context.bindTexture(context.TEXTURE_2D, r.scene.texture);
    context.uniform1i(r.downsample.uniforms.uSource, 0);
    context.uniform2f(r.downsample.uniforms.uTexel, 1 / r.scene.width, 1 / r.scene.height);
    context.drawArrays(context.TRIANGLES, 0, 3);
    for (const spread of [1, 2.4]) {
      pass(r.blur, r.glowB, r.glowB.width, r.glowB.height);
      context.bindTexture(context.TEXTURE_2D, r.glowA.texture);
      context.uniform1i(r.blur.uniforms.uSource, 0);
      context.uniform2f(r.blur.uniforms.uStep, spread / r.glowA.width, 0);
      context.drawArrays(context.TRIANGLES, 0, 3);
      pass(r.blur, r.glowA, r.glowA.width, r.glowA.height);
      context.bindTexture(context.TEXTURE_2D, r.glowB.texture);
      context.uniform2f(r.blur.uniforms.uStep, 0, spread / r.glowB.height);
      context.drawArrays(context.TRIANGLES, 0, 3);
    }

    pass(r.composite, undefined, size.width, size.height);
    const c = r.composite.uniforms;
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, r.scene.texture);
    context.uniform1i(c.uScene, 0);
    context.activeTexture(context.TEXTURE1);
    context.bindTexture(context.TEXTURE_2D, r.glowA.texture);
    context.uniform1i(c.uGlow, 1);
    context.activeTexture(context.TEXTURE0);
    context.uniform1f(c.uGlowGain, .3 * Math.max(0, Math.min(2, options.glowStrength ?? 1)));
    context.uniform1f(c.uExposure, 2.65);
    context.drawArrays(context.TRIANGLES, 0, 3);
    context.bindVertexArray(null);
  };

  const draw = (now: number, audio: VisualizerAudioSource) => {
    if (resting || disposed || lost || failure || !gl || !resources || !layout) return;
    const frameInterval = 1000 / helpers.visualizerTargetFps(options);
    if (nextDue === 0 || now - nextDue > frameInterval) nextDue = now;
    if (!frameIsDue(now, nextDue)) return;
    // A long gap (hidden window, rest) is not replayed: one capped step.
    const dt = lastDraw ? Math.min(.1, Math.max(.001, (now - lastDraw) / 1000)) : 1 / 60;
    lastDraw = now;
    nextDue = nextFrameDue(now, nextDue, frameInterval);
    fpsFrames++;
    if (!fpsStarted) fpsStarted = now;
    if (now - fpsStarted >= 750) {
      onFps?.(Math.round(fpsFrames * 1000 / (now - fpsStarted)));
      fpsFrames = 0;
      fpsStarted = now;
    }

    const playing = playingOf();
    const data = audio.getFrequencyData();
    const meters = audio.meters();
    music.calm = Boolean(options.calm);
    music.update(data, meters.sampleRate, now / 1000, dt);
    const speed = Math.max(0, options.settings.animationSpeed ?? 1) * (options.calm ? .5 : 1);
    stepBloomDrive(drive, data, meters.sampleRate, {
      low: music.low, mid: music.mid, high: music.high, level: music.level,
      beatHit: music.beatHit, beatStrength: music.beatStrength,
      leftRms: meters.leftRms, rightRms: meters.rightRms, playing
    }, dt, options.settings.sensitivity, speed);
    if (colourTime > 0) {
      const k = Math.min(1,dt/colourTime);
      for (let i=0;i<3;i++) for (let channel=0;channel<3;channel++)
        colours[i][channel] += (targetColours[i][channel]-colours[i][channel])*k;
      colourTime = Math.max(0,colourTime-dt);
    }
    gradient.advance(dt);
    clock += dt * drive.motion;
    render();

    if (playing) {
      pausedAt = -1;
      stillSince = -1;
      return;
    }
    if (pausedAt < 0) pausedAt = now;
    if (bloomSettled(drive)) {
      if (stillSince < 0) stillSince = now;
    } else stillSince = -1;
    if ((stillSince >= 0 && now - stillSince >= REST_AFTER_STILL_MS) || now - pausedAt > REST_LATEST_MS) resting = true;
  };

  const wake = () => {
    resting = false;
    pausedAt = -1;
    stillSince = -1;
  };

  return {
    resize(next) {
      wake();
      layout = next;
      if (canvas.width !== next.width) canvas.width = next.width;
      if (canvas.height !== next.height) canvas.height = next.height;
      if (!gl || lost || !resources) return;
      try {
        sizeTargets();
      } catch (error) {
        release();
        failure = (error as Error).message;
      }
    },
    setLensImage() {},
    setLensFocus() {},
    draw,
    pointer() {},
    update(next) {
      if (helpers.visualizerSceneStructure(next) !== structure) return false;
      const glowChanged = (next.budget?.particleScale ?? 1) < .8 !== (options.budget?.particleScale ?? 1) < .8;
      gradient.update(next.aurora);
      options = next;
      musicSettings.sensitivity = next.settings.sensitivity;
      musicSettings.decaySpeed = next.settings.decaySpeed;
      if (next.accent !== accent) {
        accent = next.accent;
        targetColours = bloomColours(helpers.parseAccent(accent));
        colourTime = .45;
      }
      if (glowChanged && resources && !lost) {
        try { sizeTargets(); } catch (error) { release(); failure = (error as Error).message; }
      }
      wake();
      return true;
    },
    carry: () => undefined,
    resting: () => resting || Boolean(failure),
    wake,
    failure: () => failure,
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); },
    dispose() {
      if (disposed) return;
      target.removeEventListener?.("webglcontextlost",onLost);
      target.removeEventListener?.("webglcontextrestored",onRestore);
      release();
      disposed = true;
    }
  };
}
