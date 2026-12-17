import { BLUR_FRAGMENT, createProgram, createTarget, deleteTarget, FULLSCREEN_VERTEX, type GL, type Program, type RenderTarget } from "./program";

// The star ring and the flower share the same core, out-of-focus discs and optical response.
export const POINT_FRAGMENT = `#version 300 es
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

export const DOWNSAMPLE_FRAGMENT = `#version 300 es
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

export const COMPOSITE_FRAGMENT = `#version 300 es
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

interface ParticleLight {
  downsample: Program;
  blur: Program;
  composite: Program;
  scene?: RenderTarget;
  glowA?: RenderTarget;
  glowB?: RenderTarget;
}

export function compositeParticles(context: GL, r: ParticleLight, gain: number, exposure: number) {
  if (!r.scene || !r.glowA || !r.glowB) return;
  const pass = (program: Program, target: RenderTarget | undefined, width: number, height: number) => {
    context.bindFramebuffer(context.FRAMEBUFFER, target ? target.framebuffer : null);
    context.viewport(0, 0, width, height);
    context.useProgram(program.program);
  };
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

  pass(r.composite, undefined, r.scene.width, r.scene.height);
  const c = r.composite.uniforms;
  context.activeTexture(context.TEXTURE0);
  context.bindTexture(context.TEXTURE_2D, r.scene.texture);
  context.uniform1i(c.uScene, 0);
  context.activeTexture(context.TEXTURE1);
  context.bindTexture(context.TEXTURE_2D, r.glowA.texture);
  context.uniform1i(c.uGlow, 1);
  context.activeTexture(context.TEXTURE0);
  context.uniform1f(c.uGlowGain, gain);
  context.uniform1f(c.uExposure, exposure);
  context.drawArrays(context.TRIANGLES, 0, 3);
}

// Allocate once per size. The scene target retains highlights until the final tone map.
export function createParticleLight(g: GL) {
  const hdr = !!g.getExtension("EXT_color_buffer_float");
  const programs: Program[] = [];
  function make(fragment: string, uniforms: string[]) {
    const program = createProgram(g, FULLSCREEN_VERTEX, fragment, uniforms);
    programs.push(program);
    return program;
  }
  const disposePrograms = () => programs.forEach(p => g.deleteProgram(p.program));
  let r: ParticleLight;
  try {
    r = {
      downsample: make(DOWNSAMPLE_FRAGMENT, ["uSource","uTexel"]),
      blur: make(BLUR_FRAGMENT, ["uSource","uStep"]),
      composite: make(COMPOSITE_FRAGMENT, ["uScene","uGlow","uGlowGain","uExposure"])
    };
  } catch (e) { disposePrograms(); throw e; }
  function clear() {
    deleteTarget(g,r.scene); deleteTarget(g,r.glowA); deleteTarget(g,r.glowB);
    r.scene = r.glowA = r.glowB = undefined;
  }
  return {
    begin(width: number, height: number, divisor: number) {
      const w = Math.max(1,Math.round(width/divisor)), h = Math.max(1,Math.round(height/divisor));
      if (!r.scene || r.scene.width !== width || r.scene.height !== height || r.glowA?.width !== w || r.glowA.height !== h) {
        clear();
        try {
          r.scene = createTarget(g,width,height,hdr);
          r.glowA = createTarget(g,w,h,hdr);
          r.glowB = createTarget(g,w,h,hdr);
        } catch (e) { clear(); throw e; }
      }
      g.bindFramebuffer(g.FRAMEBUFFER,r.scene.framebuffer);
    },
    finish(glow: number) {
      g.disable(g.BLEND);
      compositeParticles(g,r,glow,hdr ? 2.1 : 2.45);
    },
    dispose() { clear(); disposePrograms(); }
  };
}
