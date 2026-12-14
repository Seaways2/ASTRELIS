import { createProgram, type GL, type Program } from "../gl/program";
import type { Rgb } from "../galaxyPalette";
import type { VisualizerSurface } from "../visualizerScene";

// One oriented quad per visible star. The simulation supplies both projected
// endpoints so clipping, respawns and pointer motion agree with Canvas 2D.
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec4 segment;
layout(location=1) in vec4 sizes;
layout(location=2) in vec4 alphas;
layout(location=3) in vec4 colour;
uniform vec2 viewport;
out vec2 local;
flat out vec4 radii;
flat out vec4 gains;
flat out vec4 tint;
flat out float span;
void main(){
  vec2 delta=segment.zw-segment.xy;
  span=length(delta);
  vec2 tangent=span>.0001 ? delta/span : vec2(1.,0.);
  float extent=max(max(sizes.x,sizes.y),max(sizes.z,sizes.w))+1.;
  vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
  local=mix(vec2(-extent),vec2(span+extent,extent),corner);
  vec2 pos=segment.xy+tangent*local.x+vec2(-tangent.y,tangent.x)*local.y;
  gl_Position=vec4(pos/viewport*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  radii=sizes;
  gains=alphas;
  tint=colour;
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 local;
flat in vec4 radii;
flat in vec4 gains;
flat in vec4 tint;
flat in float span;
out vec4 result;
void main(){
  float a;
  if(tint.w>0.){
    vec2 p=abs(local);
    float reach=clamp(1.-max(p.x,p.y)/radii.x,0.,1.);
    a=gains.x*reach*clamp(radii.y+.5-min(p.x,p.y),0.,1.);
  } else {
    float r=length(local);
    float line=length(vec2(local.x-clamp(local.x,0.,span),local.y));
    vec4 coverage=clamp(radii+vec4(.5)-vec4(r,line,r,r),0.,1.);
    a=dot(coverage,gains);
  }
  result=vec4(tint.rgb*a,a);
}`;

const STRIDE = 16;

export function createStarfieldGL(canvas: VisualizerSurface, capacity: number) {
  const data = new Float32Array(capacity * STRIDE);
  const events = canvas as unknown as EventTarget;
  let gl: GL | null = null;
  let program: Program | undefined;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let error: string | undefined;
  let used = 0;
  let firstFrame = true;
  let disposed = false;
  const lost = (event: Event) => { event.preventDefault(); error = "WebGL2 context lost"; };
  try {
    gl = canvas.getContext("webgl2", { alpha:true, premultipliedAlpha:true, antialias:false, depth:false, stencil:false }) as GL | null;
    if (!gl || gl.isContextLost()) throw Error("WebGL2 unavailable");
    events.addEventListener?.("webglcontextlost", lost);
    program = createProgram(gl,vertex,fragment,["viewport"]);
    buffer = gl.createBuffer();
    vao = gl.createVertexArray();
    if (!buffer || !vao) throw Error("Starfield buffer allocation failed");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,data.byteLength,gl.DYNAMIC_DRAW);
    for (let i=0;i<4;i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,4,gl.FLOAT,false,STRIDE*4,i*16);
      gl.vertexAttribDivisor(i,1);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE);
    if (gl.getError() !== gl.NO_ERROR) throw Error("Starfield initialization failed");
  } catch (reason) { error = String(reason); }

  return {
    failure: () => error,
    add(x:number,y:number,px:number,py:number,core:number,trail:number,halo:number,flare:number,
      opacity:number,trailAlpha:number,haloAlpha:number,flareAlpha:number,rgb:Rgb,glint=false) {
      data[used++]=x; data[used++]=y; data[used++]=px; data[used++]=py;
      data[used++]=core; data[used++]=trail; data[used++]=halo; data[used++]=flare;
      data[used++]=opacity; data[used++]=trailAlpha; data[used++]=haloAlpha; data[used++]=flareAlpha;
      data[used++]=rgb[0]/255; data[used++]=rgb[1]/255; data[used++]=rgb[2]/255; data[used++]=glint ? 1 : 0;
    },
    flush() {
      if (!gl || !program || disposed || error) return;
      if (gl.isContextLost()) { error="WebGL2 context lost"; return; }
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program.program);
      gl.uniform2f(program.uniforms.viewport,canvas.width,canvas.height);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      if (used) {
        gl.bufferSubData(gl.ARRAY_BUFFER,0,data,0,used);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,used/STRIDE);
        used=0;
      }
      // Validate the first submission before the worker announces readiness.
      if (firstFrame) {
        firstFrame = false;
        const code = gl.getError();
        if (code !== gl.NO_ERROR) error = `WebGL2 first frame failed (${code})`;
      }
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      events.removeEventListener?.("webglcontextlost",lost);
      if (!gl || gl.isContextLost()) return;
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program.program);
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); }
  };
}
