import { camera, tray, shadow, plateSurface, caseFront } from "./sandFrame";
import { shapes, sizes, type PhysicalMotion } from "./motion";
import type { Device } from "./device";
import type { VisualizerPanelArt, VisualizerSceneOptions } from "../visualizerScene";

export { sandHeight } from "./sandFrame";

const evolve = `#version 300 es
precision highp float;
layout(location=0) in vec4 state;
layout(location=1) in vec2 flight;
uniform vec3 prior, nextShape;
uniform vec4 clock,force;
uniform float jump;
out vec4 moved;
out vec2 lift;
float hash(float a){return fract(sin(mod(a,1234.5)*117.14)*3862.413);}
// Analytical value and partial derivatives. Blend fields, not images.
vec3 field(vec2 p,vec3 mode){
  vec2 k=3.141593*mode.xy;
  if(mode.z==0.){
    // Intersect two diagonal nodal families with closed islands around
    // the alternating antinodes. Differentiate the product for stable drift.
    vec2 a=k*p,c=cos(a),dc=-k*sin(a);
    float diagonal=c.x-c.y, island=c.x*c.y+.51;
    return .85*vec3(diagonal*island,dc*(vec2(1.,-1.)*island+c.yx*diagonal));
  }
  vec2 a=k*p,b=k.yx*p;
  vec2 s=sin(a),t=sin(b);
  return vec3(s.x*s.y+mode.z*t.x*t.y,
    k*cos(a)*s.yx+mode.z*k.yx*cos(b)*t.yx);
}
void main(){
  float id=float(gl_VertexID), dt=clock.x;
  vec2 p=state.xy,v=state.zw;
  lift=flight;
  float seed=hash(id*.135);
  // A finite grain radius keeps long notes from collapsing into
  // single-pixel mathematical lines. Each grain keeps its own offset.
  float spread=fract(id*.75487766)+fract(id*.32471796)-1.;
  float offset=spread*(.011+.022*seed*seed*seed);
  float migrating=4.*clock.z*(1.-clock.z);
  // Launch a local patch on each transient instead of shaking the entire bed.
  if(force.y>0.){
    vec2 centre=.22+.56*vec2(hash(floor(clock.y*5.)),hash(floor(clock.y*5.)+8.));
    float local=1.-smoothstep(.08,.48,length((p-centre)*vec2(1.35,1.)));
    if(hash(id*.0727+clock.y)<(.04+.36*local)*min(force.y,1.)){
      float theta=hash(id+clock.y)*6.283;
      v+=vec2(cos(theta),sin(theta))*force.y*(.14+.36*seed)*(.45+.55*local);
      lift.y=jump*(.22+.65*seed)*(.54+.46*local);
    }
  }
  // A short travelling pressure front on every kick. No ballistic lift here.
  vec2 radial=p-vec2(.5);
  float front=force.w*exp(-80.*pow(abs(length(radial)-.5*(1.-force.w)),2.));
  vec2 wave=radial/max(.025,length(radial))*front*(3.+6.*seed);
  // Bound integration at slower display rates. Keep a few free grains.
  int steps=max(1,int(ceil(dt*90.)));
  float h=dt/float(steps);
  for(int j=0;j<steps;j++){
    vec3 f=mix(field(p,prior),field(p,nextShape),clock.z);
    float distanceToNode=f.x-offset*min(17.,length(f.yz));
    vec2 nodal=-2.*distanceToNode*f.yz/(1.+dot(f.yz,f.yz)*.014);
    float t=clock.y*(3.+seed*3.)+id;
    vec2 agitation=vec2(cos(t),sin(t*1.27))*force.z*(.26+seed*2.6)+wave;
    // Allow a fraction of the sand to cross old node intersections as
    // the resonant mode changes. Stable notes lose this extra agitation.
    agitation+=vec2(sin(id+t*.41),cos(id*1.78+t*.47))*migrating*clock.w*(1.+seed*5.);
    // A weak inward force at the clamped edge prevents a bright straight
    // stripe of grains from accumulating along the mechanical stop.
    vec2 rim=max(vec2(0.),vec2(.008,.017)-min(p,1.-p));
    agitation+=sign(.5-p)*rim*clock.w*vec2(42.,30.)*(.3+seed);
    v+=h*(nodal*force.x*clock.w*(.21+.39*seed)*step(.061,seed)+agitation);
    v*=exp(-h*(lift.x>0.?6.:14.));
    p+=h*v;
    if(p.x<.005||p.x>.995)v.x*=-.52;
    if(p.y<.014||p.y>.986)v.y*=-.52;
    p=clamp(p,vec2(.005,.014),vec2(.995,.986));
    lift.y-=h*760.;
    lift.x+=lift.y*h;
    if(lift.x<=0.) lift=vec2(0.);
  }
  moved=vec4(p,v);
  gl_Position=vec4(0.);
}`;
const grainVertex = `#version 300 es
precision highp float;
layout(location=0) in vec4 state;
layout(location=1) in vec2 flight;
uniform vec2 fit;
uniform vec4 view;
out vec3 tint;
out vec2 grainInfo;
void main(){
  float id=float(gl_VertexID);
  float seed=fract(id*.618034), size=fract(id*.376183);
  float depth=state.y;
  float hill=sin(11.*state.x+3.*state.y)*.5+.5;
  float height=flight.x+seed*seed*(3.+4.*hill);
  // The clamped rim barely vibrates. Keep the energetic centre free to jump.
  float edge=min(min(state.x,1.-state.x),min(depth,1.-depth));
  height*=mix(.25,1.,smoothstep(.03,.12,edge));
  float exposure=mix(.84,1.,depth);
  float light=(.72+.28*hill)*exposure;
  float h=view.w>0.?0.:height;
  float d=(1.-depth)*${tray.depth.toFixed(1)};
  float x=(state.x-.5)*${(2*tray.half).toFixed(1)};
  if(view.w>.5 && view.w<1.5){
    x+=height*${shadow.x};
    d+=height*${shadow.d};
  }
  float z=1.+d*${camera.dz}+h*(${camera.hz});
  vec2 p=vec2(x,
    ${camera.offset.toFixed(1)}+d*(${camera.dy})+h*(${camera.hy}))/z;
  p.y+=${(camera.centerY - 330).toFixed(1)};
  gl_Position=vec4(p/vec2(600,330)*fit*vec2(1,-1),0,1);
  float sparkle=pow(max(0.,cos(id*1.54+view.y*(2.+size))),26.)*(.18+.93*view.z);
  float gleam=step(.97,fract(id*.354701))*sparkle*exposure;
  grainInfo=vec2(gleam,seed*exposure);
  float point=(1.8+size*size*2.24)/z;
  if(view.w>1.5){
    gl_PointSize=max(3.,view.x*(point*4.5+10.*gleam));
    tint=vec3(.95,.47,.105)*(.135+.08*hill+.18*gleam)*exposure;
  }else{
    gl_PointSize=max(1.05,view.x*(point+gleam*5.5+view.w*2.));
    tint=view.w>0.?vec3(0.):mix(vec3(.48,.14,.025),vec3(1.16,.76,.30),seed)*light+vec3(1.,.86,.6)*(sparkle*.8+.12)*exposure;
  }
}`;
const grainFragment = `#version 300 es
precision highp float;
in vec3 tint;
in vec2 grainInfo;
uniform vec4 view;
out vec4 result;
void main(){
  vec2 p=gl_PointCoord-.5;
  float r=length(p);
  if(view.w>1.5){
    result=vec4(tint*exp(-r*r*20.),0.);
    return;
  }
  float a=(1.-smoothstep(.18,.5,r))*(view.w>.5?.37:.96);
  vec3 shade=tint*(.80-.64*p.y-.28*p.x);
  if(view.w<.5)shade+=vec3(1.,.9,.65)*exp(-55.*dot(p+.12,p+.12))*(.32+.7*grainInfo.y);
  float ray=view.w<.5?grainInfo.x*exp(-abs(p.x*p.y)*185.-r*3.6):0.;
  result=vec4(shade*a+vec3(1.,.92,.68)*ray,a);
}`;

export function sand(d: Device, get: () => VisualizerSceneOptions, art?: VisualizerPanelArt) {
  const g = d.gl, count = sizes[d.tier].grains;
  const kit = art?.panel.width === 1817 && art.panel.height === 866 ? art.panel : undefined;
  const back = d.layer((c, _logo, atlas) => plateSurface(c, d.accent, atlas), true);
  const front = d.layer((c, logo, atlas) => caseFront(c, kit, logo, atlas), true);
  const sim = d.program(evolve, "#version 300 es\nvoid main(){}", ["prior", "nextShape", "clock", "force", "jump"], ["moved", "lift"]);
  const points = d.program(grainVertex, grainFragment, ["fit", "view"]);
  const data = new Float32Array(count * 6);
  let seed = 37301;
  for (let i = 0; i < data.length; i += 6)for (let j = 0; j < 2; j++)data[i + j] = .01 + .98 * ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const pair = [0, 1].map(() => {
    const buffer = d.buffer(), vao = d.vao();
    g.bindVertexArray(vao);
    g.bindBuffer(g.ARRAY_BUFFER, buffer);
    g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_COPY);
    for (let j = 0; j < 2; j++) {
      g.enableVertexAttribArray(j); g.vertexAttribPointer(j, j ? 2 : 4, g.FLOAT, false, 24, j * 16);
    }
    return { buffer, vao };
  });
  g.bindBuffer(g.ARRAY_BUFFER, null);
  const feedback = d.keep(g.createTransformFeedback(), f => g.deleteTransformFeedback(f));
  // Freeze the specular phase once the last vibrations decay, even if
  // playback remains active with silent samples.
  let index = 0, shimmer = 0;
  return (m: PhysicalMotion) => {
    const s = get().settings;
    if (m.energy > .001) shimmer += m.dt * Math.min(1, 3*m.energy);
    d.begin(); back();
    const u = sim.uniforms;
    g.useProgram(sim.program);
    g.uniform3fv(u.prior, shapes[m.from]); g.uniform3fv(u.nextShape, shapes[m.to]);
    g.uniform4f(u.clock, m.dt, m.time, m.mix * m.mix * (3 - 2 * m.mix), Math.min(1, 2 * m.energy));
    const burst = m.burst * (s.sandScatter ?? 1);
    g.uniform4f(u.force, s.sandGather ?? 1, burst, m.vibration * Math.min(1, 3 * m.energy), m.sandWave);
    g.uniform1f(u.jump, Math.min(192, burst * (125 + 94 * m.bass)));
    g.bindVertexArray(pair[index].vao); index = 1 - index;
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, feedback);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, pair[index].buffer);
    g.enable(g.RASTERIZER_DISCARD);
    g.beginTransformFeedback(g.POINTS);
    g.drawArrays(g.POINTS, 0, count);
    g.endTransformFeedback();
    g.disable(g.RASTERIZER_DISCARD);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null);
    g.bindVertexArray(pair[index].vao);
    g.useProgram(points.program);
    g.uniform2fv(points.uniforms.fit, d.fit);
    for (const pass of [1,2,0]) {
      g.uniform4f(points.uniforms.view, d.scale * (d.tier === 0 ? 1.32 : d.tier === 2 ? .82 : 1), shimmer, m.high, pass);
      g.drawArrays(g.POINTS, 0, pass === 2 ? count/4 : count);
    }
    g.bindVertexArray(null); front();
  };
}
