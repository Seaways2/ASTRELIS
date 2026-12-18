import { cabinet, fastener, texture, box, deck, glow, grad, oval, type Paint } from "./materials";
import { shapes, sizes, type PhysicalMotion } from "./motion";
import type { Device } from "./device";
import type { VisualizerSceneOptions } from "../visualizerScene";

// Rectified camera. The near and far edges determine the vanishing point.
// Heights are in design units at the front edge; positive is above the tray.
const plate = { rear: 858, front: 1012, y: 153, depth: 285 };
const ratio = plate.front / plate.rear;
const focal = 3100;
// Interpolate camera-space height before dividing by depth. Using screen
// height here would push the rear edge (and its grains) above the rim.
const nearY = plate.y + plate.depth - 330;
const fall = nearY - (plate.y - 330) * ratio;
const pitch = Math.atan(fall / ((ratio - 1) * focal));
const rise = Math.cos(pitch), tilt = Math.sin(pitch) / focal;
export function projectPlate(u: number, v: number, h = 0) {
  const z = 1 + (ratio - 1) * (1 - v) - h * tilt;
  return [600 + (u - .5) * plate.front / z,
    330 + (nearY - fall * (1 - v) - h * rise) / z];
}
const mounts = [.079, .921].flatMap(v => [.032, .968].map(u => ({u, v})));
const floorHeight = -49;
const finish = "#2b211a #907044 #ffebbc #ad8753 #614628 #34291d #211c1a #665131 #d9ae70 #412f1b";

// Draw the same physical circle at every height. Its tangent vectors include
// the shear at the corners as well as depth foreshortening.
function plane(c: Paint, u: number, v: number, h: number, paint: () => void) {
  const [x,y] = projectPlate(u,v,h);
  const scale = 1 / (1 + (ratio - 1) * (1-v) - h * tilt);
  c.save();
  c.transform(scale, 0, (x-600)*rise/focal*scale, (Math.sin(pitch)+(y-330)*rise/focal)*scale, x, y);
  paint();
  c.restore();
}

function pillar(c: Paint, u: number, v: number, base: number, top: number, radius: number,
  atlas?: ImageBitmap, dark = false) {
  const [x,y] = projectPlate(u,v,base), [tx,ty] = projectPlate(u,v,top);
  const r = radius / (1 + (ratio - 1) * (1-v) - top * tilt);
  const metal = grad(c,tx-r,ty,2*r,0,dark ? "#070606 #4c4844 #1f1e20 #070808 #464446 #0b0907" : finish);
  plane(c,u,v,base,()=>oval(c,0,0,radius,radius,"#18120d"));
  c.beginPath();
  c.moveTo(tx-r,ty); c.lineTo(tx+r,ty); c.lineTo(x+r,y);
  c.bezierCurveTo(x+r,y+r*.67,x-r,y+r*.67,x-r,y); c.closePath();
  c.fillStyle=metal; c.fill();
  texture(c,atlas,dark ? "graphite" : "champagne",tx-r-1,ty,r*2+2,y-ty+r,.21);
  plane(c,u,v,top,()=>oval(c,0,0,radius,radius,dark ? "#29262a" : "#af8d5b"));
}

function board(c: Paint, accent: string, logo?: ImageBitmap, atlas?: ImageBitmap) {
  cabinet(c,"CY-02",482,accent,104,logo,atlas);
  const [left,bottom]=projectPlate(-.058,1,floorHeight);
  const [rear,start]=projectPlate(-.058,0,floorHeight);
  const width = 2*(600-left);
  deck(c,left,start,width,bottom-start,rear-left,grad(c,0,start,0,bottom-start,"#31241f #201914 #110e0c"),"#8b7252");
  texture(c,atlas,"walnut",left,start,width,bottom-start,.66);
  c.save(); c.clip();
  box(c,left,start,width,bottom-start,0,grad(c,left,0,width,0,"#05060a60 #07040399 #000b #1007049c #05060a56"));
  glow(c,600,443,568,63,"#000 #030305fa #0000");
  c.restore();
  for (const {u,v} of mounts) {
    plane(c,u,v,floorHeight,()=>glow(c,3,0,55,45,"#000 #000d #0000"));
    pillar(c,u,v,floorHeight,-43,21,atlas,true);
    pillar(c,u,v,-43,-40,19,atlas);
    pillar(c,u,v,-40,-13,15,atlas,true);
    pillar(c,u,v,-18,-8,19,atlas);
  }

  const [x,end]=projectPlate(0,1);
  const inset = (plate.front-plate.rear)*.5;
  const rim = grad(c,x,0,plate.front,0,finish);
  deck(c,x,plate.y+11,plate.front,plate.depth,inset,"#110f0e","#33291e");
  box(c,x+1,end-11,plate.front-2,21,9,grad(c,0,end-6,0,16,"#262224 #080809 #211d1b"));
  texture(c,atlas,"graphite",x,end-10,plate.front,20,.33);
  box(c,x+8,end+7,plate.front-16,1.1,.5,rim);
  deck(c,x,plate.y,plate.front,plate.depth,inset,rim,"#ffe4b290");
  deck(c,x+4,plate.y+2,plate.front-8,plate.depth-5,inset-1,"#121316","#251b12",10);
  texture(c,atlas,"ceramic",x,plate.y,plate.front,plate.depth,.46);
  c.save(); c.clip();
  glow(c,350,206,540,302,"#f2ddbd1a #ffdfae08 #0000");
  glow(c,995,233,396,268,accent+"13 "+accent+"05 #0000");
  box(c,x,plate.y,plate.front,plate.depth,0,grad(c,0,plate.y,0,plate.depth,"#0009 #0001 #0002 #0005"));
  c.restore();
}

function posts(c: Paint, _logo?: ImageBitmap, atlas?: ImageBitmap) {
  for (const {u,v} of mounts) {
    plane(c,u,v,0,()=>glow(c,6,2,44,38,"#000 #000e #0000"));
    pillar(c,u,v,0,4,23,atlas,true);
    pillar(c,u,v,4,7,21,atlas);
    pillar(c,u,v,7,10,19,atlas,true);
    pillar(c,u,v,10,19,20,atlas);
    plane(c,u,v,19,()=>fastener(c,0,0,19,atlas));
  }
}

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
  float offset=(fract(id*.75487766)+fract(id*.32471796)-1.)*.012;
  float migrating=4.*clock.z*(1.-clock.z);
  if(force.y>0. && hash(id*.0727+clock.y)<clamp(.19*force.y,.10,.25)){
    float theta=hash(id+clock.y)*6.283;
    v+=vec2(cos(theta),sin(theta))*force.y*(.23+.38*seed);
    lift.y=jump*(.32+.68*seed);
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
    v+=h*(nodal*force.x*clock.w*(.21+.39*seed)*step(.049,seed)+agitation);
    v*=exp(-h*(lift.x>0.?6.:14.));
    p+=h*v;
    if(p.x<.009||p.x>.991)v.x*=-.52;
    if(p.y<.034||p.y>.978)v.y*=-.52;
    p=clamp(p,vec2(.009,.034),vec2(.991,.978));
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
  float light=.7+.3*hill;
  float h=view.w>0.?0.:height;
  float z=1.+${ratio-1}*(1.-depth)-h*${tilt};
  vec2 p=vec2(600.,330.)+vec2((state.x-.5)*${plate.front}.,
    ${nearY}.-${fall}*(1.-depth)-h*${rise})/z;
  if(view.w>.5 && view.w<1.5)p+=vec2(1.5+height*.44,1.5)/z;
  gl_Position=vec4((p/vec2(600,330)-1.)*fit*vec2(1,-1),0,1);
  float sparkle=pow(max(0.,cos(id*1.54+view.y*(2.+size))),26.)*(.45+.75*view.z);
  float gleam=step(.97,fract(id*.354701))*sparkle;
  grainInfo=vec2(gleam,seed);
  float point=(2.25+size*size*2.55)/z;
  if(view.w>1.5){
    gl_PointSize=max(3.,view.x*(point*4.5+10.*gleam));
    tint=vec3(.95,.47,.105)*(.14+.08*hill+.22*gleam);
  }else{
    gl_PointSize=max(1.35,view.x*(point+gleam*9.+view.w*2.));
    tint=view.w>0.?vec3(0.):mix(vec3(.45,.16,.033),vec3(1.15,.82,.37),seed)*light+vec3(1.,.86,.6)*(sparkle*.8+.12);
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

export function sand(d: Device, get: () => VisualizerSceneOptions) {
  const g = d.gl, count = sizes[d.tier].grains;
  const back = d.layer((c, mark, atlas) => board(c, d.accent, mark, atlas), true);
  const front = d.layer(posts, true);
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
  let index = 0;
  return (m: PhysicalMotion) => {
    const s = get().settings;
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
    for (const shadow of [1,2,0]) {
      g.uniform4f(points.uniforms.view, d.scale * (d.tier === 0 ? 1.32 : d.tier === 2 ? .82 : 1), m.time, m.high, shadow);
      g.drawArrays(g.POINTS, 0, shadow===2 ? count/4 : count);
    }
    g.bindVertexArray(null); front();
  };
}
