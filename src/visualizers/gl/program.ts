/**
 * Small WebGL2 helpers for the GL scenes (Particle Bloom): compiling and
 * linking with readable errors, a full-screen triangle and render targets.
 * Plain WebGL2 and GLSL ES 3.00, no library.
 */

export type GL = WebGL2RenderingContext;

/** A GL resource could not be made; the scene reports it and the page shows another mode. */
export class GlSetupError extends Error {}

const compile = (gl: GL, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) throw new GlSetupError("createShader failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader) || "unknown error";
    gl.deleteShader(shader);
    throw new GlSetupError(`${type === gl.VERTEX_SHADER ? "vertex" : "fragment"} shader: ${log}`);
  }
  return shader;
};

export interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/** Compiles and links a program and looks up the named uniforms once. */
export function createProgram(gl: GL, vertex: string, fragment: string, uniformNames: readonly string[], attributes: Record<string, number> = {}, feedback?: string[]): Program {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  let fs: WebGLShader;
  try { fs = compile(gl, gl.FRAGMENT_SHADER, fragment); }
  catch (error) { gl.deleteShader(vs); throw error; }
  const program = gl.createProgram();
  if (!program) { gl.deleteShader(vs); gl.deleteShader(fs); throw new GlSetupError("createProgram failed"); }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  for (const [name, location] of Object.entries(attributes)) gl.bindAttribLocation(program, location, name);
  if (feedback) gl.transformFeedbackVaryings(program, feedback, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getProgramInfoLog(program) || "unknown error";
    gl.deleteProgram(program);
    throw new GlSetupError(`link: ${log}`);
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniformNames) uniforms[name] = gl.getUniformLocation(program, name);
  return { program, uniforms };
}

/** The vertex shader of every full-screen pass: one triangle covering the target, uv in 0–1. */
export const FULLSCREEN_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Separable nine-tap Gaussian using paired linear texture samples. */
export const BLUR_FRAGMENT = `#version 300 es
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

export interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

/**
 * A colour target with linear filtering: half-float when the context can
 * render to it (headroom for additive light before tone mapping), 8-bit otherwise.
 */
export function createTarget(gl: GL, width: number, height: number, halfFloat: boolean): RenderTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    throw new GlSetupError("createTexture/createFramebuffer failed");
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (halfFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    throw new GlSetupError(`framebuffer incomplete (${status})`);
  }
  return { framebuffer, texture, width, height };
}

export function deleteTarget(gl: GL, target: RenderTarget | undefined) {
  if (!target) return;
  gl.deleteFramebuffer(target.framebuffer);
  gl.deleteTexture(target.texture);
}
