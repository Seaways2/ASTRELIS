import { cloudMap, skyFragment, dustVertex, dustFragment } from "./starfieldDepth";
import { createProgram, createTarget, deleteTarget, FULLSCREEN_VERTEX, type RenderTarget, type GL, type Program } from "../gl/program";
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
uniform vec2 cameraShift;
uniform vec4 optics;
out float bloom;
flat out float border;
out vec2 local;
flat out vec4 radii;
flat out vec4 gains;
flat out vec4 tint;
flat out float span;
void main(){
  vec2 delta=segment.zw-segment.xy;
  span=length(delta);
  vec2 tangent=span>.0001 ? delta/span : vec2(1.,0.);
  float nearStar=smoothstep(.55,1.5,sizes.x/optics.w);
  float hot=smoothstep(.18,.92,-colour.w);
  bloom=colour.w>0. ? 0. : nearStar*(.22+.78*hot)*optics.y;
  if(colour.w<=0.){
    float proximity=smoothstep(.8,1.,nearStar);
    span=min(min(viewport.x,viewport.y)*.19,span*optics.x*(2.5+1.8*bloom));
    span*=mix(1.,.76+.68*proximity,optics.z);
    bloom*=1.-optics.z*(.4-.27*proximity);
  }
  float extent=max(max(sizes.x,sizes.y),max(sizes.z,sizes.w))+1.+bloom*sizes.x*9.;
  border=extent;
  vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
  local=mix(vec2(-extent),vec2(span+extent,extent),corner);
  vec2 pos=segment.xy+cameraShift+tangent*local.x+vec2(-tangent.y,tangent.x)*local.y;
  gl_Position=vec4(pos/viewport*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  radii=sizes;
  radii.y*=(1.+bloom*1.6)*(1.-optics.z*nearStar*.18);
  gains=alphas;
  if(span<.001 && colour.w<=0.) gains.y=0.;
  tint=colour;
  if(colour.w<=0.){
    tint.rgb=mix(colour.rgb,vec3(1.),.11+nearStar*.21);
    if(colour.b>max(colour.r+.35,colour.g*.88) && hot>.34) tint.rgb=mix(tint.rgb,vec3(.15,.94,1.),hot*.72);
  }
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 local;
in float bloom;
flat in float border;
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
    float tail=1.-smoothstep(0.,max(.01,span),local.x);
    float width=max(.3,radii.y*(.35+.65*tail));
    float stroke=clamp(width+.5-line,0.,1.);
    a=coverage.x*gains.x+coverage.z*gains.z+coverage.w*gains.w;
    a+=stroke*gains.y*(.23+tail*1.27);
    float glow=exp(-line/(width*2.6))*(.09+.55*bloom)*tail*gains.y;
    float head=exp(-r/max(.35,radii.x*(.72+1.22*bloom)));
    a+=glow+head*gains.x*(.18+bloom*.86);
    vec3 light=tint.rgb*a+mix(tint.rgb,vec3(1.),.38)*(head*.64+.54*stroke*tail*gains.y)*bloom*gains.x;
    light*=1.-smoothstep(.5*border,border,line);
    light/=1.+.46*light;
    result=vec4(light,max(light.r,max(light.g,light.b)));
    return;
  }
  result=vec4(tint.rgb*a,a);
}`;

const STRIDE = 16;
export interface StarDepth { clouds:number; trails:number; dust:number }
export const starDefaults: StarDepth = { clouds:1, trails:1, dust:1 };

export function createStarfieldGL(canvas: VisualizerSurface, capacity: number) {
  const data = new Float32Array(capacity * STRIDE);
  const events = canvas as unknown as EventTarget;
  let gl: GL | null = null;
  let program: Program | undefined;
  let sky: Program | undefined, dust: Program | undefined;
  let cloud: RenderTarget | undefined;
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
    program = createProgram(gl,vertex,fragment,["viewport","optics","cameraShift"]);
    sky = createProgram(gl,FULLSCREEN_VERTEX,skyFragment,["uMap","uCamera","uLight","uAccent","uOpacity"]);
    dust = createProgram(gl,dustVertex,dustFragment,["uView","uFlight","uPower","uAccent"]);
    const bake = createProgram(gl,FULLSCREEN_VERTEX,cloudMap,[]);
    try {
      cloud = createTarget(gl,1536,960,false);
      gl.bindFramebuffer(gl.FRAMEBUFFER,cloud.framebuffer);
      gl.viewport(0,0,cloud.width,cloud.height);
      gl.useProgram(bake.program);
      gl.drawArrays(gl.TRIANGLES,0,3);
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.deleteProgram(bake.program);
    }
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
      opacity:number,trailAlpha:number,haloAlpha:number,flareAlpha:number,rgb:Rgb,glint=false,seed=0) {
      data[used++]=x; data[used++]=y; data[used++]=px; data[used++]=py;
      data[used++]=core; data[used++]=trail; data[used++]=halo; data[used++]=flare;
      data[used++]=opacity; data[used++]=trailAlpha; data[used++]=haloAlpha; data[used++]=flareAlpha;
      data[used++]=rgb[0]/255; data[used++]=rgb[1]/255; data[used++]=rgb[2]/255; data[used++]=glint ? 1 : -seed;
    },
    flush(cx:number,cy:number,distance:number,speed:number,beat:number,mid:number,accent:Rgb,
      opacity:number,glow:number,glints:number,quality:number,ratio:number,style:StarDepth=starDefaults,refined=false) {
      if (!gl || !program || disposed || error) return;
      if (gl.isContextLost()) { error="WebGL2 context lost"; return; }
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const w=canvas.width,h=canvas.height;
      // Adjust only the projection so steering never changes shared star respawns.
      const shiftX=Math.max(-36,Math.min(36,(cx-w*.5)*(Math.min(.64,.84*h/w)-1)));
      const shiftY=Math.max(-36,Math.min(36,(cy-h*.5)*(Math.min(.64,.84*w/h)-1)));
      cx+=shiftX;
      cy+=shiftY;
      const scale=Math.max(.55,Math.min(2.7,Math.min(w,h)/620));
      if (sky && cloud && style.clouds>0) {
        gl.useProgram(sky.program);
        gl.bindTexture(gl.TEXTURE_2D,cloud.texture);
        gl.uniform1i(sky.uniforms.uMap,0);
        gl.uniform4f(sky.uniforms.uCamera,(cx-w*.5)/h,(h*.5-cy)/h,Math.min(2.8,w/h),distance);
        gl.uniform4f(sky.uniforms.uLight,beat,mid,style.clouds*(refined ? .7 : 1),0);
        gl.uniform3f(sky.uniforms.uAccent,accent[0]/255,accent[1]/255,accent[2]/255);
        gl.uniform1f(sky.uniforms.uOpacity,opacity);
        gl.drawArrays(gl.TRIANGLES,0,3);
      }
      if (dust && style.dust>0) {
        gl.useProgram(dust.program);
        gl.uniform4f(dust.uniforms.uView,w,h,Math.min(w,h),scale);
        gl.uniform4f(dust.uniforms.uFlight,distance,cx,cy,speed*style.trails);
        gl.uniform4f(dust.uniforms.uPower,opacity,beat,glints,0);
        gl.uniform3f(dust.uniforms.uAccent,accent[0]/255,accent[1]/255,accent[2]/255);
        gl.drawArrays(gl.TRIANGLES,0,6*Math.round(7000*style.dust*quality));
      }
      gl.useProgram(program.program);
      gl.uniform2f(program.uniforms.cameraShift,shiftX,shiftY);
      gl.uniform4f(program.uniforms.optics,style.trails,Math.min(1.5,glow),refined ? 1 : 0,ratio);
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
      deleteTarget(gl,cloud);
      if (sky) gl.deleteProgram(sky.program);
      if (dust) gl.deleteProgram(dust.program);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program.program);
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); }
  };
}
