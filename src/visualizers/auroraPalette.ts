import type { GL, Program } from "./gl/program";

export const presets = {
  aurora: ["00e5ff","2979ff","845eff","f05bce"],
  glacier: ["155ad6","238dff","54dcff","eaf8ff"],
  sunset: ["ffd06b","ff8339","f74781","8849ff"],
  amber: ["8a321b","ffac50","ffcf86","fff0ca"],
  frost: ["43698c","69acd9","91bada","bacde4"],
  jade: ["00b777","17ebb3","3adbec","a3dcff"]
};
export type Palette = { preset: keyof typeof presets | "theme" | "cover"; manual: keyof typeof presets; saturation: number; exposure: number };
export type AuroraOptions = Palette & { refined?: boolean; cover?: readonly string[]; theme: string; liquid: boolean; bands: number; reflection: number; ripple: number; contour?: number };
export const family = ["waveform","particles","pulse","spectrum","mirror","radial","studioVu","particleBloom","liquidAurora","auroraMountains","luminousBloom","particleTunnel","nebulaStorm","pulsar","musicBox"] as const;
export type Member = typeof family[number];
export type Preferences = {
  shared: Palette;
  // A separate preview layer leaves the saved global and per-mode colours intact.
  trial?: { group: Palette; linked: boolean; local: Partial<Record<Member, Palette>> };
  local: Partial<Record<Member, Palette>>;
  liquid: boolean;
  bands: number;
  reflection: number;
  ripple: number;
  contour: number;
};
const limit = (v: unknown, min: number, max: number, fallback = 1) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(v,max)) : fallback;
function validate(p?: Partial<Palette>): Palette {
  const manual = p?.manual && Object.hasOwn(presets,p.manual) ? p.manual : "aurora";
  const preset = p?.preset && (p.preset === "cover" || Object.hasOwn(presets,p.preset)) ? p.preset : "theme";
  return { preset, manual, saturation: limit(p?.saturation,0,1.5), exposure: limit(p?.exposure,.5,1.5) };
}
export function parsePreferences(raw: string | null): Preferences {
  let p: Partial<Preferences> = {};
  try { p = JSON.parse(raw || "{}") ?? {}; } catch { /* keep legacy theme */ }
  const local: Preferences["local"] = {};
  for (const id of family) if (p.local?.[id]) local[id] = validate(p.local[id]);
  let trial: Preferences["trial"];
  if (p.trial && typeof p.trial === "object" && p.trial.group) {
    trial = { group: validate(p.trial.group), linked: p.trial.linked !== false, local: {} };
    for (const id of family) if (p.trial.local?.[id]) trial.local[id] = validate(p.trial.local[id]);
  }
  return { shared: validate(p.shared), local, ...(trial && { trial }), liquid: p.liquid === true,
    bands: p.bands === 64 || p.bands === 256 ? p.bands : 128,
    reflection: limit(p.reflection,0,1,.8), ripple: limit(p.ripple,0,2), contour: limit(p.contour,0,2) };
}

const recommended: Partial<Record<Member, Palette["manual"]>> = {
  waveform: "glacier", particles: "frost", pulse: "amber", spectrum: "frost", radial: "frost", studioVu: "frost"
};
const presetPalette = (manual: Palette["manual"]): Palette => ({ manual, preset: manual, saturation: 1, exposure: 1 });

export function toggleRecommendation(p: Preferences): Preferences {
  if (p.trial) {
    const next = { ...p };
    delete next.trial;
    return next;
  }
  return { ...p, trial: { group: presetPalette("aurora"), linked: true, local: { ...p.local } } };
}

export function groupMember(p: Preferences, id: Member) {
  return id === "particleBloom" || id === "liquidAurora" ||
    id === "nebulaStorm" || id === "pulsar" || id === "auroraMountains" || id === "particleTunnel" || id === "luminousBloom" || (id === "mirror" && p.liquid);
}

export function paletteFor(p: Preferences, id: Member): Palette {
  if (!p.trial) return p.local[id] ?? p.shared;
  if (p.trial.local[id]) return p.trial.local[id];
  if (groupMember(p,id)) return p.trial.linked ? p.trial.group : p.shared;
  const preset = recommended[id];
  return preset ? presetPalette(preset) : p.shared;
}

export function syncPalette(p: Preferences, id: Member, linked: boolean): Preferences {
  const local = { ...(p.trial ?? p).local };
  if (linked) delete local[id];
  else local[id] = { ...paletteFor(p,id) };
  return p.trial ? { ...p, trial: { ...p.trial, local } } : { ...p, local };
}

export function patchPalette(p: Preferences, id: Member, values: Partial<Palette>): Preferences {
  const next = { ...paletteFor(p,id), ...values };
  if (p.trial) {
    const trial = p.trial;
    if (!trial.local[id] && groupMember(p,id) && trial.linked)
      return { ...p, trial: { ...trial, group: next } };
    return { ...p, trial: { ...trial, local: { ...trial.local, [id]: next } } };
  }
  return p.local[id] ? { ...p, local: { ...p.local, [id]: next } } : { ...p, shared: next };
}

function toHex(rgb: ArrayLike<number>) {
  return "#" + Array.from(rgb, value => {
    const c = Math.min(1, Math.max(0, value));
    return Math.round(255 * (c < .0031308 ? c*12.92 : 1.055*c**(1/2.4)-.055)).toString(16).padStart(2,"0");
  }).join("");
}

function linear(hex: string) {
  const rgb = hex.match(/^rgba?\(([^)]+)\)/i);
  const n = parseInt(hex.replace("#","").replace(/^([a-f0-9])([a-f0-9])([a-f0-9])$/i,"$1$1$2$2$3$3"),16);
  const values = rgb ? rgb[1].trim().split(/[,\s]+/).slice(0,3).map(Number) : [16,8,0].map(shift => (n >> shift) & 255);
  return values.map(value => {
    const s = limit(value,0,255,0) / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
}
export function paletteStops(p: AuroraOptions) {
  let colours = presets[p.preset === "theme" || p.preset === "cover" ? p.manual ?? "aurora" : p.preset];
  if (p.preset === "theme") colours = [p.theme, p.theme, p.theme, p.theme];
  if (p.preset === "cover" && p.cover?.[0]) {
    const [a, secondary] = p.cover;
    const b = secondary || a;
    // Artwork can have a single usable swatch. Keep its hue across the ramp.
    colours = [a,a,a,a];
    const first = linear(a), last = linear(b);
    if (first.some((channel,i) => Math.abs(channel-last[i]) > .055)) {
      const blend = (t: number) => toHex(first.map((v,i) => v*(1-t)+last[i]*t));
      colours = [a,blend(.35),blend(.7),b];
    }
  }
  const saturation = p.preset === "theme" ? 1 : p.saturation;
  const exposure = p.preset === "theme" ? 1 : p.exposure;
  return new Float32Array(colours.flatMap(hex => {
    const [r,g,b] = linear(hex);
    const l = .2126*r + .7152*g + .0722*b;
    return [r,g,b].map(v => Math.max(0,l+(v-l)*saturation)*exposure);
  }));
}

/** Single-colour scenes take the body of the same ramp used by the spectrum shaders. */
export function paletteAccent(p: AuroraOptions) {
  return p.preset === "theme" ? p.theme : toHex(paletteStops(p).subarray(3,6));
}

// Four linear-light stops sampled analytically in both shader stages.
export const gradientShader = `
uniform vec3 uStops[4];
uniform float uMix;
vec3 auroraColour(float x) {
  x=clamp(x,0.,1.);
  if(x<.36) return mix(uStops[0],uStops[1],x/.36);
  if(x<.68) return mix(uStops[1],uStops[2],(x-.36)/.32);
  return mix(uStops[2],uStops[3],(x-.68)/.32);
}`;
export const gradientUniforms = ["uStops[0]", "uMix"];
// A gently split hue keeps the two poles and depth layers distinct.
// Generate the ramp on theme changes, never per frame or per fragment.
export function fieldStops(accent: string) {
  const rgb = linear(accent).map(Math.sqrt);
  const peak = Math.max(...rgb, .001);
  const mean = (rgb[0]+rgb[1]+rgb[2])/3;
  const stops = new Float32Array(12);
  for (const [i, angle] of [-.54, -.16, .13, .49].entries()) {
    for (let c=0; c<3; c++) {
      const delta = (rgb[(c+2)%3]-rgb[(c+1)%3])/Math.sqrt(3);
      const v = mean + (rgb[c]-mean)*Math.cos(angle) + delta*Math.sin(angle);
      stops[3*i+c] = Math.min(1,Math.max(.018,v/peak)) ** 2;
    }
  }
  return stops;
}

export class Gradient {
  private current = new Float32Array(12);
  private target = new Float32Array(12);
  private remaining = 0;
  private mix = 0;
  private goal = 0;
  constructor(options?: AuroraOptions, fieldAccent?: string) { this.update(options, fieldAccent); this.advance(.45); }
  update(options?: AuroraOptions, fieldAccent?: string) {
    let stops: Float32Array | undefined;
    if (options && (options.liquid || options.preset !== "theme")) stops = paletteStops(options);
    else if (fieldAccent !== undefined) stops = fieldStops(options?.theme ?? fieldAccent);
    this.goal = stops ? 1 : 0;
    if (stops) {
      this.target.set(stops);
      if (!this.mix) this.current.set(stops);
    }
    this.remaining = .45;
  }
  advance(dt: number) {
    if (!this.remaining) return;
    const k = Math.min(1,dt/this.remaining);
    for (let i=0;i<12;i++) this.current[i] += k*(this.target[i]-this.current[i]);
    this.mix += (this.goal-this.mix)*k;
    this.remaining = Math.max(0,this.remaining-dt);
  }
  bind(gl: GL, program: Program) {
    if (!this.mix && !this.goal) { gl.uniform1f(program.uniforms.uMix,0); return; }
    gl.uniform3fv(program.uniforms["uStops[0]"],this.current);
    gl.uniform1f(program.uniforms.uMix,this.mix);
  }
}
