import { stage, glint, label, trim, brass, box, deck, glow, grad, grain, oval, walnut, type Paint } from "./materials";
import { shapes, sizes, type PhysicalMotion } from "./motion";
import type { Device } from "./device";
import type { VisualizerPanelArt, VisualizerSceneOptions } from "../visualizerScene";

function board(c: Paint, accent: string) {
  stage(c,accent,608);
  glow(c, 600, 590, 595, 60, "#000f #000a #0000");
  deck(c, 62, 143, 1076, 468, 132, grad(c, 0, 553, 0, 56, walnut), "#130907", 25);
  grain(c, 62, 540, 1076, 75);
  deck(c, 62, 106, 1076, 457, 132, grad(c, 62, 0, 1076, 0, walnut), "#542d20", 25);
  grain(c, 62, 105, 1076, 460);
  box(c,66,560,1068,49,13,grad(c,66,0,1068,0,"#0c0907 #372114 #211510 #121318 #0d0d0f #402617 #100b07"));
  grain(c,66,560,1068,49,.054);
  trim(c,78,560,1044,.8);
  trim(c,82,598,1036,.6);
  box(c,95,566,1010,27,5,grad(c,95,0,1010,0,"#151419 #39312b #121317 #08090b #202128 #101116 #302825 #0b0b0d"),"#18100a");
  grain(c,95,566,1010,27,.043);
  label(c,600,584,"ASTRELIS    /    CY–02");
  for(const x of [121,1079]) {
    oval(c,x,579,6,6,"#0c0807");
    oval(c,x,579,4.3,4.3,grad(c,x-5,575,10,9,"#432203 #ffe8b3 #2c1507 #fcc57a"));
  }
  glow(c,400,550,385,24,"#fea53555 #fab55824 #0000");
  glow(c,914,553,192,13,accent+"36 "+accent+"0f #0000");
  deck(c, 85, 116, 1030, 421, 118, grad(c, 0, 400, 0, 140, "#100e0c #020204 #130c0a"), "#2e160d");
  for (const x of [117, 1083]) {
    box(c, x - 18, 482, 36, 55, 9, grad(c, x - 18, 0, 36, 0, brass));
    oval(c, x, 530, 19, 5, "#1209047a");
  }
  glow(c,593,520,488,20,"#ffc166b3 #ffac483c #0000");
  trim(c,151,509,898,.59);
  deck(c, 89, 78, 1022, 426, 117, grad(c, 0, 484, 0, 20, "#36211a #f8b964 #43250c"), "#301508");
  deck(c, 89, 68, 1022, 424, 117, grad(c, 200, 68, 180, 460, "#0a0e14 #14151b #0b1017 #050a10"), "#ce955e");
  c.save(); c.clip();
  glow(c, 412, 204, 495, 380, "#ffd4a41d #ffcb8709 #0000");
  glow(c, 1004, 248, 172, 330, accent + "20 " + accent + "09 #0000");
  let seed = 332;
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  for (let j = 0; j < 60000; j++) {
    c.fillStyle = j % 2 ? "#fff1bb0b" : "#0003"; c.fillRect(90 + rand() * 1022, 68 + rand() * 425, 1, 1);
  }
  for(let i=0;i<=100;i++){
    const x=137+i*9.25;
    box(c,x,487-(i%10?0:3),.8,i%10?3:6,0,"#ffc77b96");
  }
  c.restore();
  deck(c,93,71,1014,417,116,"#0000",grad(c,93,0,1014,0,"#d7954d #512a0a #a57742 #4a2811 #553919 #dba053"));
  glint(c,372,492,82,.87);glint(c,810,71,52,.67);
  glow(c, 600, 492, 494, 3, "#ffefc8 #fbc8867a #0000");
}
function posts(c: Paint) {
  for (const [x, y, r] of [[217, 73, 15], [983, 73, 15], [115, 480, 19], [1085, 480, 19]]) {
    glow(c, x + 10, y + 4, r * 2, r, "#000e #0007 #0000");
    box(c, x - r, y - 23, r * 2, 27, 6, grad(c, x - r, 0, r * 2, 0, brass), "#2c1808");
    for(const dy of [0,4,14]){
      oval(c,x,y-dy,r,2.8,"#150d0888");
      box(c,x-r,y-dy-.7,r*2,1,.5,grad(c,x-r,y,r*2,0,brass));
    }
    glint(c,x-3,y-22,40,.8);
    oval(c, x, y - 21, r, r * .53, "#ffeec9");
    const g = c.createConicGradient(.12, x, y - 22);
    ["#552d0b", "#ffe2a7", "#703e17", "#d99c4b", "#582d0e", "#fff1d1", "#925420", "#ffc36c", "#552d0b"].forEach((s, i) => g.addColorStop(i / 8, s));
    oval(c, x, y - 22, r, r * .53, g);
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
    v+=vec2(cos(theta),sin(theta))*force.y*(.32+.53*seed);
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
    if(p.y<.009||p.y>.991)v.y*=-.52;
    p=clamp(p,.009,.991);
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
  vec2 p=vec2(600.+(state.x-.5)*mix(780.,1012.,depth),71.+419.*depth);
  float hill=sin(11.*state.x+3.*state.y)*.5+.5;
  float height=flight.x+seed*seed*(3.+4.*hill);
  float light=.7+.3*hill;
  p+=view.w>0.?vec2(2.+height*.44,2.):vec2(0.,-height);
  gl_Position=vec4((p/vec2(600,330)-1.)*fit*vec2(1,-1),0,1);
  float sparkle=pow(max(0.,cos(id*1.54+view.y*(2.+size))),26.)*(.45+.75*view.z);
  float gleam=step(.97,fract(id*.354701))*sparkle;
  grainInfo=vec2(gleam,seed);
  float point=1.77+size*size*2.38+.72*depth;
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

export function sand(d: Device, get: () => VisualizerSceneOptions, art?: VisualizerPanelArt) {
  const g = d.gl, count = sizes[d.tier].grains;
  const back = d.layer(c => {
    if (!art) return board(c, d.accent);
    stage(c, d.accent, 610);
    c.drawImage(art.panel, 0, 0, 1200, 660);
  });
  // Repeat the raised fasteners over the moving grains.
  const front = d.layer(c => {
    if (!art) return posts(c);
    const scale = art.panel.width / 1200;
    for (const [x, y, r] of [[116, 481, 20], [1084, 481, 20], [217, 82, 17], [983, 82, 17]]) {
      c.save();
      c.beginPath();
      c.roundRect(x-r, y-32, 2*r, 39, 10);
      c.clip();
      c.drawImage(art.panel, (x-r)*scale, (y-32)*scale, 2*r*scale, 39*scale, x-r, y-32, 2*r, 39);
      c.restore();
    }
  });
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
    g.uniform1f(u.jump, Math.min(272, burst * (160 + 140 * m.bass)));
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
