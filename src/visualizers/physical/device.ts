import { createProgram, type GL, type Program } from "../gl/program";
import { layer, type Paint } from "./materials";
import type { PhysicalMotion } from "./motion";

const plane = `#version 300 es
uniform vec2 fit;
out vec2 uv;
void main(){
  uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4((uv*2.-1.)*fit*vec2(1,-1),0,1);
}`;
const surface = `#version 300 es
precision highp float;
uniform sampler2D plate;
in vec2 uv;
out vec4 result;
void main(){
  if(max(abs(uv.x-.5),abs(uv.y-.5))>.5) discard;
  result=texture(plate,uv);
}`;

// Resources belong to one canvas, including partial builds on driver errors.
export class Device {
  private readonly cleanup: (() => void)[] = [];
  readonly plate: Program;
  readonly fit = new Float32Array(2);
  scale = 1;
  constructor(readonly gl: GL, readonly tier: number, public accent: string, private readonly designWidth = 1200, private logo?: ImageBitmap, private finishes?: ImageBitmap, private readonly designHeight = 660) {
    this.resize();
    this.plate = this.program(plane, surface, ["fit", "plate"]);
  }
  resize() {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl;
    this.scale = Math.min(w / this.designWidth, h / this.designHeight);
    this.fit.set([1200 * this.scale / w, 660 * this.scale / h]);
  }
  keep<T>(item: T | null, release: (item: T) => void): T {
    if (!item) throw Error("Physical visualizer resource unavailable");
    this.cleanup.push(() => release(item));
    return item;
  }
  program(v: string, f: string, names: string[], outputs?: string[]) {
    const gl = this.gl;
    return this.keep(createProgram(gl, v, f, names, {}, outputs), p => gl.deleteProgram(p.program));
  }
  buffer() { const g = this.gl; return this.keep(g.createBuffer(), b => g.deleteBuffer(b)); }
  vao() { const g = this.gl; return this.keep(g.createVertexArray(), v => g.deleteVertexArray(v)); }
  private readonly repaintCabinet: (() => void)[] = [];
  setAccent(accent: string) {
    if (accent === this.accent) return;
    this.accent = accent;
    for (const upload of this.repaintCabinet) upload();
  }
  setLogo(logo?: ImageBitmap, finishes?: ImageBitmap) {
    this.logo = logo; this.finishes = finishes;
    for (const upload of this.repaintCabinet) upload();
  }
  layer(paint: (c: Paint, logo?: ImageBitmap, finishes?: ImageBitmap) => void, branded = false) {
    const g = this.gl;
    const tex = this.keep(g.createTexture(), t => g.deleteTexture(t));
    const upload = () => {
      const c = layer(this.tier === 0 ? 1 : this.tier === 1 ? 1.6 : 2);
      paint(c, this.logo, this.finishes);
      g.bindTexture(g.TEXTURE_2D, tex);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, c.canvas);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      c.canvas.width = 1;
    };
    upload();
    // A late brand image should never restart transform feedback or rebuild geometry.
    if (branded) this.repaintCabinet.push(upload);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    return () => {
      g.useProgram(this.plate.program);
      g.uniform2fv(this.plate.uniforms.fit, this.fit);
      g.bindTexture(g.TEXTURE_2D, tex);
      g.drawArrays(g.TRIANGLES, 0, 3);
    };
  }
  begin() {
    const g = this.gl;
    g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight);
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
  }
  dispose() {
    this.repaintCabinet.length = 0;
    const g = this.gl;
    g.bindVertexArray(null); g.useProgram(null);
    for (const release of this.cleanup.splice(0)) release();
  }
}
export type Render = (motion: PhysicalMotion) => void;
