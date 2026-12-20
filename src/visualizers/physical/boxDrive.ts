import { box, brass, glow, grad, layer, oval, texture, type Paint } from "./materials";

const pi = Math.PI, tau = pi * 2;
export const springAxis = { x: 319, y: 498 } as const;
const moduleSize = 4.7;
export const pitch = (gear: Wheel) => gear.teeth * moduleSize / 2;
type Wheel = { x: number; y: number; teeth: number; rate: number; offset: number };
export function mesh(a: Wheel, teeth: number, direction: number): Wheel {
  const distance = moduleSize * (a.teeth + teeth) / 2;
  return {
    x: a.x + distance * Math.cos(direction), y: a.y + distance * Math.sin(direction), teeth,
    offset: direction + pi + ((direction - a.offset) * a.teeth - pi) / teeth,
    rate: -a.rate * a.teeth / teeth
  };
}

// Match the 3-D proposal in a fixed front view. X (barrel) → Z (middle
// arbor), then 28 → 22 → 38 below and 28 → 18 / 24 → 12 above.
// Y increases downwards. The rear plane projects 12 px above the front.
const middle = { x: 1389, y: 361, teeth: 28, rate: 1, offset: 0 };
const idle = mesh(middle, 22, .46);
const lower = mesh(idle, 38, 2);
const upper = mesh(middle, 18, -pi/2);
const compound = { ...upper, teeth: 24 };
const fast = mesh(compound, 12, 0);
const setBack = 12;
export const train = { middle, idle, lower, upper, compound, fast };
export const governorRate = -fast.rate;
const edge = "#261d16 #b69c76 #e6d1b5 #513b2c #241b13 #a48b6c";
const bronze = "#141315 #5c432f #ab8c64 #edd5b6 #775e43 #352619 #161417";
const light = "#2d2019 #d5bc99 #5a422e #dfcdb0 #694f37 #29231c #e5d5ba";

function ring(c: Paint, r: number, w: number, stops: string) {
  c.beginPath(); c.arc(0,0,r,0,tau); c.lineWidth = w;
  c.strokeStyle = grad(c,-r,-r*.72,r*2,r*1.44,stops); c.stroke();
}

export function bearing(c: Paint, x: number, y: number, r: number) {
  c.save(); c.translate(x,y); c.scale(r/24,r/24);
  glow(c,0,3,32,32,"#090504 #0c0705cc #0000");
  const disk = (s: number, stops: string) => oval(c,0,0,s,s,grad(c,-s,-s*.76,s*2,s*1.52,stops));
  disk(24,edge); disk(22,bronze); disk(19,edge); disk(16,"#281504 #191311 #d99844");
  disk(14,light); disk(11,"#070608 #1b1613 #080606 #453121");
  ring(c,11.5,1,"#1c0f08 #462919 #ffedc9");
  glow(c,-12,-15,9,4,"#ffffe8 #fff4bd4c #0000"); c.restore();
}

export function ruby(c: Paint, x: number, y: number, r: number) {
  bearing(c,x,y,r);
  rubyStone(c,x,y,r*.444);
}

function rubyStone(c: Paint, x: number, y: number, s: number) {
  // Keep the body colour concentric. Only the small softbox glint is off-axis.
  const stone=c.createRadialGradient(x,y,0,x,y,s);
  ["#ff7160","#e92837","#bb071d","#730619","#27040e"].forEach((v,i)=>stone.addColorStop(i/4,v));
  oval(c,x,y,s,s,stone);
  glow(c,x+.28*s,y+.36*s,.53*s,.38*s,"#ff754d99 #df123800");
  oval(c,x-.23*s,y-.29*s,.17*s,.126*s,"#fff6dd");
}

type Point = [number, number];

export function sapphire(c: Paint, x: number, y: number, r: number) {
  bearing(c,x,y,r);
  c.save(); c.translate(x,y);
  const s=r*.525;
  oval(c,0,0,s*1.055,s*1.055,"#0d111d");
  ring(c,s*1.065,s*.044,light);
  oval(c,0,0,s,s,"#103586");
  // Round brilliant crown. The octagonal table shows the reflected pavilion
  // beneath it. All facets are baked into the fixed front plate.
  const point = (i: number, radius: number): Point => {
    const a=(i-.5)*pi/4;
    return [s*radius*Math.cos(a),s*radius*Math.sin(a)];
  };
  const facet = (color: string, first: Point, ...others: Point[]) => {
    c.beginPath(); c.moveTo(...first);
    for(const p of others)c.lineTo(...p);
    c.closePath(); c.fillStyle=color; c.fill();
  };
  const mains=["#061541","#539aff","#1235ab","#061943","#2953b6","#a1d5ff","#326de3","#051439"];
  const stars=["#2f76f6","#0b3899","#7acaff","#17339c","#1547b7","#70b5ff","#a2daff","#1a4cca"];
  const flashes=["#95edff","#041352","#4493ff","#0f2e98","#2554da","#081039","#508fff","#102577"];
  for(let i=0;i<8;i++){
    const a=point(i,.52), b=point(i+1,.52), tip=point(i+.5,.74);
    const edgeA=point(i,1), edgeB=point(i+1,1), mid=point(i+.5,1);
    facet(mains[i],a,point(i-.5,.74),edgeA,tip);
    facet(stars[i],a,b,tip);
    facet(i%2?"#0a297f":"#3976df",edgeA,mid,tip);
    facet(i%2?"#73baff":"#081e59",mid,edgeB,tip);
    const arrow=point(i+.5,.33);
    facet(flashes[i],[0,0],a,arrow,b);
    facet(mains[(i+3)%8],arrow,a,b);
  }
  c.beginPath(); c.moveTo(...point(0,.52));
  for(let i=1;i<8;i++)c.lineTo(...point(i,.52));
  c.closePath(); c.fillStyle=grad(c,0,-s*.52,0,s*1.04,"#9bdcff66 #276bdf12 #0a238c44"); c.fill();
  c.lineWidth=s*.025; c.strokeStyle="#b4eaff99"; c.stroke();
  const depth=c.createRadialGradient(0,0,0,0,0,s);
  depth.addColorStop(0,"#020c369c"); depth.addColorStop(.46,"#06176400");
  depth.addColorStop(.8,"#011e6800"); depth.addColorStop(1,"#020920aa");
  oval(c,0,0,s,s,depth);
  glow(c,-s*.41,-s*.38,s*.31,s*.29,"#ffffff #c9efffa0 #9dbaff00");
  glow(c,s*.44,s*.42,s*.35,s*.32,"#dbffff #43c4ff97 #287fff00");
  c.restore();
}

function spokes(c: Paint, r: number, count: number) {
  for (let i=0; i<count; i++) {
    c.save(); c.rotate(tau*i/count);
    for (const side of [1,-1]) {
      c.save(); c.scale(1,side);
      c.beginPath(); c.moveTo(.2*r,0); c.bezierCurveTo(.33*r,-.131*r,.58*r,-.116*r,.75*r,0);
      c.lineTo(.70*r,.039*r); c.bezierCurveTo(.55*r,-.065*r,.39*r,-.080*r,.26*r,.064*r);
      c.closePath(); c.fillStyle=grad(c,0,-.105*r,0,.126*r,"#151316 #b68a56 #5b402a #1c1713"); c.fill();
      c.lineWidth=1.04; c.strokeStyle=grad(c,.2*r,0,.55*r,0,"#604229 #f7d8a4 #b68b5a #78634a"); c.stroke(); c.restore();
    }
    c.restore();
  }
}

// Involute flanks at a common 20° pressure angle, relieved at the root.
// The upper compound pinion and the governor pinion use 25° to avoid undercut.
export function toothProfile(g: Wheel) {
  const r = pitch(g), root=r-1.23*moduleSize, tip=r+.92*moduleSize;
  const pressure = (g===compound || g===fast ? 25 : 20)*pi/180;
  const base=r*Math.cos(pressure);
  const half = (radius: number) => {
    const a=Math.acos(Math.min(1,base/radius));
    return pi/(2*g.teeth) - .18/r + Math.tan(pressure)-pressure - Math.tan(a)+a;
  };
  const points: [number, number][]=[];
  for (const sign of [-1,1]) {
    for (let j=0; j<=8; j++) {
      const t=sign<0 ? j : 8-j, rad=root+(tip-root)*t/8;
      const u=sign*half(rad);
      points.push([rad*Math.cos(u),rad*Math.sin(u)]);
    }
  }
  return points;
}

function blank(c: Paint, g: Wheel, finishes?: ImageBitmap) {
  const r = pitch(g), root=r-1.23*moduleSize, tip=r+.92*moduleSize;
  const drilled = g===upper || g===fast;
  const bore = r*.705;
  const profile=toothProfile(g);
  c.beginPath();
  for (let i=0; i<g.teeth; i++) {
    const a=tau*i/g.teeth;
    const cos=Math.cos(a), sin=Math.sin(a);
    for(const [x,y] of profile)c.lineTo(x*cos-y*sin,y*cos+x*sin);
  }
  c.closePath();
  if (drilled) {
    for(let i=0;i<7;i++){
      const x=r*.553*Math.cos(i*tau/7), y=r*.553*Math.sin(i*tau/7);
      c.moveTo(x+r*.13,y); c.arc(x,y,r*.13,0,tau,true);
    }
  } else {
    c.moveTo(bore,0); c.arc(0,0,bore,0,tau,true);
  }
  c.fillStyle="#6b4f34"; c.fill("evenodd");
  c.save(); c.clip("evenodd");
  texture(c,finishes,"champagne",-tip,-tip,tip*2,tip*2,.39);
  for (let i=0;i<g.teeth;i++) {
    c.save(); c.rotate(i*tau/g.teeth);
    c.fillStyle=grad(c,0,-4,0,8,"#211813 #bc9f79 #7b5d3a #463220 #161518");
    c.fillRect(root,-4,11,8); c.restore();
  }
  c.restore(); c.lineJoin="round";
  c.lineWidth=1.45; c.strokeStyle="#492307"; c.stroke();
  c.lineWidth=.74; c.strokeStyle="#c29662"; c.stroke();
  if (!drilled) spokes(c,r,g===lower?6:5);
}

// Turned brass collet on the fixed cap. Opposing reflections keep the
// visible seat centred on the arbor even when the whole hub is only 10px.
function wheelHub(c: Paint, pitchRadius: number) {
  const r=pitchRadius*.323, seat=Math.min(22,r);
  glow(c,0,0,r*1.21,r*1.21,"#100906 #130903da #0000");
  oval(c,0,0,r,r,"#26170c");
  const outer=grad(c,-r,-r*.4,2*r,.8*r,"#6f492a #edc893 #966338 #412511 #99663b #eac693 #704a2a");
  oval(c,0,0,r*.94,r*.94,outer);
  ring(c,r*.94,.055*r,"#ac794d #ffeece #9e673a #fce5bb #ac794d");
  // The large wheel exposes a wider shoulder around the standard setting.
  if(r>seat) {
    ring(c,.855*r,.042*r,"#432611 #865932 #321b0b #865932 #432611");
    ring(c,.818*r,.025*r,"#b37e41 #ffdeb1 #91602d #ffdeb1 #b37e41");
  }
  const lip=grad(c,-seat*.54,seat,seat*1.08,-2*seat,"#533217 #be8b50 #fff1cd #986335 #532f19 #996634 #ffebc3 #c49059 #533217");
  oval(c,0,0,seat*.83,seat*.83,"#352010");
  oval(c,0,0,seat*.76,seat*.76,lip);
  oval(c,0,0,seat*.56,seat*.56,"#200f0b");
  ring(c,seat*.59,seat*.058,"#ac7d4c #fff0cc #b88549 #ffebbf #aa794a");
  rubyStone(c,0,0,seat*.444);
}

function wheel(g: Wheel, scale: number, finishes?: ImageBitmap) {
  const r=pitch(g), w=2*Math.ceil(r+7);
  const pixels=Math.ceil(w*Math.max(.9,scale*1.18)/2)*2;
  const bake=layer(3,w,w); bake.translate(w/2,w/2);
  blank(bake,g,finishes);
  const face=layer(1,pixels,pixels), side=layer(1,pixels,pixels);
  face.imageSmoothingQuality="medium"; face.drawImage(bake.canvas,0,0,pixels,pixels);
  side.drawImage(face.canvas,0,0); side.globalCompositeOperation="source-atop";
  side.fillStyle="#341b09ca"; side.fillRect(0,0,pixels,pixels);
  const cap=layer(2,w,w); cap.translate(w/2,w/2);
  const rim=r-1.23*moduleSize-r*.705;
  ring(cap,r-5.8-rim/2,rim, "#e8cca785 #684c3567 #28170c91 #ac8c6642 #21150880 #ceaf8588");
  // The brushed metal rotates under fixed strip lights. Confine these
  // reflections to the continuous ring so that the apertures stay empty.
  const strip = cap.createLinearGradient(-r,-r*.58,r,r*.58);
  strip.addColorStop(0,"#181311b8");
  strip.addColorStop(.086,"#55331c43");
  strip.addColorStop(.16,"#ffebcc8e");
  strip.addColorStop(.21,"#deb37b1f");
  strip.addColorStop(.37,"#26181185");
  strip.addColorStop(.62,"#090a0ea6");
  strip.addColorStop(.79,"#d6dce33b");
  strip.addColorStop(.84,"#ebc99156");
  strip.addColorStop(1,"#38271b9c");
  cap.beginPath(); cap.arc(0,0,r-5.8-rim/2,0,tau);
  cap.lineWidth=rim; cap.strokeStyle=strip; cap.stroke();
  ring(cap,r-6.4,1.05,light);
  ring(cap,r*.705+1.8,.85,"#241604 #945f2a #100901");
  for(let j=1; j<rim-.5; j+=1.42){
    cap.beginPath();cap.arc(0,0,r-5.8-j,0,tau);cap.lineWidth=.52;
    cap.strokeStyle="#3d1d0a38";cap.stroke();
  }
  for (const d of [0,rim-.75]) ring(cap,r-5.8-d,1.45,light);
  wheelHub(cap,r);
  return (c: Paint, phase: number) => {
    const a=g.offset+g.rate*phase;
    c.save(); c.translate(g.x,g.y); c.rotate(a);
    const dx=Math.sin(a),dy=Math.cos(a);
    for (let j=4;j>0;j-=2) c.drawImage(side.canvas,-w/2+j*dx,-w/2+j*dy,w,w);
    c.drawImage(face.canvas,-w/2,-w/2,w,w);
    c.restore(); c.drawImage(cap.canvas,g.x-w/2,g.y-w/2,w,w);
  };
}

function mainspring(scale: number, finishes?: ImageBitmap) {
  const w=220, dial=layer(Math.ceil(Math.max(1.25,scale)*4)/4,w,w);
  dial.translate(110,110); spokes(dial,119,4);
  ring(dial,89,12,"#322719 #976e41 #543922 #ae8c63 #49321d");
  dial.beginPath(); dial.arc(0,0,95,0,tau);
  dial.moveTo(83,0); dial.arc(0,0,83,0,tau,true);
  texture(dial,finishes,"champagne",-95,-95,190,190,.31);
  ring(dial,94,1.7,light); ring(dial,83,2,light);
  for(let i=0;i<12;i++){
    dial.rotate(pi/6);
    oval(dial,89,0,4.6,4.6,"#c9a270"); oval(dial,89,0,3.7,3.7,"#170f0c");
  }
  const segments=288;
  return (c: Paint, phase: number) => {
    // Concealed reduction and right-angle return on the left. The outside
    // of the spring follows its cage. Its inner arbor follows the winding ratchet with limited travel.
    const a=-phase/12;
    c.save(); c.translate(springAxis.x,springAxis.y);
    c.beginPath();
    const wind=.85*Math.sin(a);
    for (let i=0;i<=segments;i++) {
      const u=i/segments, r=17+66*u, t=7*tau*u+a+wind*(1-u);
      c.lineTo(r*Math.cos(t),r*Math.sin(t));
    }
    c.strokeStyle="#090706"; c.lineWidth=6; c.stroke();
    c.strokeStyle=grad(c,-65,-65,130,130,"#181513 #d4b287 #644831 #65523d #231d1a #927757");
    c.lineWidth=3.3; c.stroke();
    c.rotate(a); c.drawImage(dial.canvas,-110,-110,220,220); c.restore();
  };
}

// Two 45° pitch cones with an intersecting apex. The crown faces the
// viewer, the barrel pinion lies along X. In the contact meridian both
// pitch edges travel down/up together. Half a tooth separates the tips.
function bevelPair(c:Paint, x:number, y:number, angle:number, vertical=false) {
  c.save();c.translate(x,y);
  if(vertical){c.rotate(Math.PI/2); c.scale(.43,.43);}
  const count=16, step=tau/count;
  // Front-facing crown on the output arbor, partly hidden by its bearing.
  c.save(); c.translate(0,vertical?0:12); c.rotate(angle);
  oval(c,0,0,55,55,"#48280e");
  for(let i=0;i<count;i++){
    c.rotate(step);
    c.beginPath(); c.moveTo(34,-4); c.lineTo(60,-6); c.lineTo(60,6); c.lineTo(34,4);
    c.closePath();c.fillStyle="#87552d";c.fill();
    c.strokeStyle="#dfac69";c.lineWidth=1.5;c.stroke();
  }
  c.restore();
  // The side view shows the shaft, its thrust washer, then only the near
  // half of the cone. A fixed light stripe illuminates the passing flanks.
  box(c,-86,-19,32,38,3,grad(c,0,-19,0,38,bronze),"#241507");
  oval(c,-63,0,7,54,grad(c,0,-54,0,108,light));
  c.beginPath();c.moveTo(-62,-54);c.lineTo(-34,-32);
  c.lineTo(-34,32);c.lineTo(-62,54);c.closePath();
  c.fillStyle=grad(c,0,-54,0,108,"#271707 #70451b #b67833 #392008 #0c0703");c.fill();
  for(let i=0;i<count;i++){
    const t=step*(i+.5)-angle, h=Math.sin(t), z=Math.cos(t);
    if(z<=0)continue;
    const a=60*h,b=35*h,dy=6*z;
    c.beginPath();c.moveTo(-62,a-dy);c.lineTo(-34,b-dy*.6);
    c.lineTo(-34,b+dy*.6);c.lineTo(-62,a+dy);c.closePath();
    c.fillStyle=grad(c,0,a-dy,0,2*dy+.1,"#412304 #ffe6a2 #865024 #281407");
    c.fill();c.lineWidth=.9;c.strokeStyle="#3d2514";c.stroke();
  }
  for(const [dx,h] of [[-72,37],[-65,50]]){
    box(c,dx,-h,6,h*2,3,grad(c,0,-h,0,h*2,light),"#2b1d10");
  }
  c.restore();
}

function regulator(c:Paint, ball:Paint, angle:number){
  const x=fast.x, dx=63*Math.cos(angle), z=Math.sin(angle);
  const near=z>=0 ? 1 : -1;
  // Both struts of each weight terminate at the same moving hinge.
  for(const sign of [-near,near]){
    const y=172+sign*z*16;
    for(const end of [142,202]){
      c.save(); c.translate(x,end); c.rotate(Math.atan2(y-end,sign*dx));
      box(c,0,-2.35,Math.hypot(dx,y-end),4.7,1,grad(c,0,-2.35,0,4.7,bronze)); c.restore();
    }
    const r=18+sign*z;
    c.drawImage(ball.canvas,x+sign*dx-r,y-r,2*r,2*r);
    if(sign!==near){
      box(c,x-6,123,12,99,3,grad(c,x-6,0,12,0,brass));
      for(const y of [128,138,198,207]){
        box(c,x-13,y,26,7,2,grad(c,x-13,0,26,0,brass),"#472b0b");
      }
      c.drawImage(ball.canvas,x-10,113,20,20);
    }
  }
}

export function gearTrain(scale: number, finishes?: ImageBitmap) {
  const rear=[compound,fast].map(g=>wheel(g,scale,finishes));
  const front=[upper,middle,idle,lower].map(g=>wheel(g,scale,finishes));
  const spring=mainspring(scale,finishes);
  const shadow=layer(1.5,132,132);
  glow(shadow,66,66,66,66,"#090403ff #080403e0 #0b05026e #0000");
  const ball=layer(3,40,40);
  oval(ball,20,20,17,17,grad(ball,20,3,0,34,"#caa678 #775431 #291e15 #e6cfa7 #56391d #211b15 #80542a"));
  ball.save();ball.clip();
  glow(ball,12,11,11,10,"#fff #ffeaac8a #0000");
  glow(ball,26,18,6,20,"#fff8dd #ffbe633a #0000");
  ball.restore();
  box(ball,2,18,36,3,1,grad(ball,2,18,36,0,light));
  return (c: Paint, phase: number) => {
    spring(c,phase);
    bevelPair(c,middle.x,340,middle.rate*phase);
    bevelPair(c,fast.x,fast.y-setBack-17,fast.offset+fast.rate*phase,true);
    regulator(c,ball,phase*governorRate);
    c.drawImage(shadow.canvas,middle.x-66,middle.y-66,132,132);
    c.save(); c.translate(0,-setBack);
    for(const draw of rear)draw(c,phase);
    c.restore();
    c.drawImage(shadow.canvas,upper.x-66,upper.y-66,132,132);
    for(const draw of front)draw(c,phase);
  };
}
