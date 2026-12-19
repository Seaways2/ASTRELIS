import { fastener, texture, cabinet, canopy, box, glow, grad, layer, oval, type Paint } from "./materials";
import { rackPinion } from "./musicBoxGears";
import type { PhysicalMotion } from "./motion";

// A long-lens front elevation. All dimensions are in the same design space,
// including the short reflection and the mechanism behind the inspection glass.
const base = 397, rest = 378, travel = 243, left = 104, span = 992;
const bearingCount = 16, spacing = 960 / bearingCount;
const gold = "#332015 #b38648 #ffe39a #fff7de #bd8542 #6d441e #2c190b #201714 #49311a #e7bc70 #47290e";
const nickel = "#181512 #827869 #e9d6ac #514437 #201c1a #39342d #a19378 #231e1a";
export function pistonLayout(count: number, i: number) {
  const pitch = span / count;
  const r = Math.min(10, pitch * .346);
  return { x: left + (i + .5) * pitch, r, sleeve: Math.min(r * 1.29, pitch * .44) };
}

function piston(r: number, pos: number, finishes?: ImageBitmap) {
  // Machine the shafts at their actual diameters. Crop the lower end as they
  // retract so the cap radius, grain and bevel never change with the signal.
  const rod = layer(4, 32, 272);
  const x = 16, y = 7;
  // Fixed studio lights cross the row at slightly different angles. The
  // reflection moves across the cylindrical wall, never around the tip.
  const warm = rod.createLinearGradient(x-r,0,x+r,0);
  const key = .27 + .085*Math.sin(pos*5.1);
  const rim = .80 + .09*Math.cos(pos*3.9);
  const light: [number,string][] = [
    [0,"#3d2816"], [.08,"#cc9146"], [key-.09,"#ba8240"], [key-.04,"#ffe3a3"],
    [key,"#fffadb"], [key+.065,"#ebb966"], [key+.15,"#92511e"],
    [.52,"#472506"], [.63,"#251709"], [rim-.07,"#372116"], [rim,"#fdda9f"],
    [rim+.045,"#b6823d"], [1,"#261404"]
  ];
  for (const [stop,color] of light) warm.addColorStop(stop,color);
  box(rod,x-r,y,2*r,263,.5,warm);
  texture(rod,finishes,"champagne",x-r,y,2*r,263,.072);
  box(rod,x-r,y,2*r,263,0,grad(rod,0,y,0,263,"#ffcf771a #28130509 #140d091e #0000 #ffdb951f"));
  oval(rod,x,y+1,r,r*.29,"#39230c");
  oval(rod,x,y,r,r*.29,grad(rod,x-r,y,2*r,0,"#a07537 #fff7cc #fff5cb #97612c #fff9db"));
  oval(rod,x,y-.38,r-.8,r*.19,grad(rod,x-r,y,2*r,0,"#774f21 #ffdc8f #fff7dd #d3a151 #865424"));
  glow(rod,x-r*.32,y-.5,r*.68,2.4,"#fffef1 #ffefa662 #0000");
  return rod.canvas;
}

function socket(c: Paint, x: number, r: number, sleeve: number, finishes?: ImageBitmap) {
  const y = base - 10;
  const wall = grad(c,x-sleeve,0,sleeve*2,0,gold);
  // A short inverted reflection in the dark polished bed, cut off by the trim.
  c.save(); c.globalAlpha=.26;
  box(c,x-sleeve,base+1,2*sleeve,8,.6,wall);
  c.restore();
  // Rear of the collar is occluded by the rod. The front lip overlaps it.
  oval(c,x,base+1,sleeve+.8,sleeve*.28,"#120c07");
  box(c,x-sleeve,y,2*sleeve,10,.45,wall);
  texture(c,finishes,"champagne",x-sleeve,y,2*sleeve,10,.16);
  oval(c,x,y,sleeve,sleeve*.27,"#e7bd78");
  oval(c,x,y,r+.55,r*.25,"#39220b");
  oval(c,x,y-.4,r,r*.24,grad(c,x-r,0,r*2,0,gold));
  for (const dy of [2.1,7.5]) {
    box(c,x-sleeve,y+dy,sleeve*2,.82,0,"#221404bf");
    box(c,x-sleeve,y+dy+.87,sleeve*2,.54,0,"#ffe5b082");
  }
}

function platform(bg: Paint, cover: Paint, n: number, finishes?: ImageBitmap) {
  // Low polished bed with a thin walnut reveal and a dark gasket.
  glow(bg,539,363,488,166,"#ffd7914a #d28f4b1e #0000");
  box(bg,79,384,1042,35,9,grad(bg,0,384,0,35,"#200f09 #361d10 #160b06"));
  texture(bg,finishes,"walnut",79,384,1042,35,.78);
  box(bg,80,385,1040,22,8,grad(bg,0,385,0,22,"#201711c9 #070708cc #130e0ae6"));
  box(bg,83,385,1034,1.2,.5,grad(bg,83,0,1034,0,gold));
  for (const x of [91,1109]) {
    box(cover,x-8,380,16,26,3,grad(cover,x-8,0,16,0,nickel));
    fastener(cover,x,395,5.3,finishes);
  }
  for (let i = 0; i < n; i++) {
    const {x,r,sleeve} = pistonLayout(n,i);
    glow(bg,x,base+1,sleeve*1.7,5,"#000 #000a #0000");
    socket(cover,x,r,sleeve,finishes);
  }
  box(cover,80,base+1,1040,8,0,grad(cover,0,base+1,0,8,"#07060615 #08060559 #0c0907dd"));
  box(cover,81,406,1038,1.15,0,grad(cover,81,0,1038,0,gold));
  box(cover,81,408,1038,8,0,grad(cover,0,408,0,8,"#30150558 #1a0b04e5"));
}

// The inspection window has sixteen fixed bearing centres, independent of FFT resolution.
function transmission(bg: Paint, cover: Paint, finishes?: ImageBitmap) {
  const wheel = rackPinion(finishes);
  const y = 467, scale = .5, pitch = wheel.pitch * scale;
  const period = 2*Math.PI*pitch / wheel.teeth;
  box(bg,95,440,1010,54,20,grad(bg,0,440,0,54,"#090805 #45311e #100a08"),"#090705",2);
  texture(bg,finishes,"graphite",95,440,1010,54,.2);
  for (let i = 0; i < bearingCount; i++) {
    const x = 150 + i*spacing;
    glow(bg,x,y,36,28,"#050403 #070402ad #0000");
    box(bg,x-4,442,8,50,0,grad(bg,x-4,0,8,0,nickel));
    box(bg,x-29,442,3.1,50,0,grad(bg,x-29,0,3.1,0,gold));
  }
  for (const cy of [451,481]) {
    box(bg,102,cy,996,3.7,1.6,grad(bg,0,cy,0,3.7,nickel));
  }
  box(cover,96,440,1008,54,20,grad(cover,0,440,0,54,"#050406f8 #08060a60 #27160924 #120c0776 #030203ea"),"#0c0b0b",2);
  box(cover,95,439,1010,56,21,"#0000",grad(cover,0,439,0,56,"#080708 #504137 #cba975"),1.3);
  box(cover,99,443,1002,48,17,grad(cover,99,0,1002,0,"#0003 #ffe3bf0b #0000 #c3e4ff10 #0002"));
  // The watch train lives under a second pane with fixed key and fill light.
  box(cover,99,441,1002,52,19,grad(cover,99,0,1002,0,"#07060578 #1a110705 #0907084d #ffdd8d0e #19100741 #0000 #04040464"));
  for (const x of [116,1084]) fastener(bg,x,y,5,finishes);
  const rack = layer(4,10,68);
  box(rack,2,0,7,68,0,grad(rack,2,0,7,0,nickel));
  for (let i=0; i<16; i++) {
    box(rack,.3,i*period+period*.25,4,period*.5,.4,grad(rack,0,i*period,0,period,"#130c08 #f6d998 #321909"));
  }
  return (c: Paint, positions: Float32Array) => {
    c.save(); c.beginPath(); c.roundRect(96,440,1008,54,20); c.clip();
    for (let i=0; i<bearingCount; i++) {
      const x=150 + i*spacing;
      const band=Math.floor((i+.5)*positions.length/bearingCount);
      const distance=positions[band]*travel*.49;
      // One pitch of linear travel corresponds to exactly one tooth.
      c.drawImage(rack.canvas,x+pitch-1.4,y-period*7-distance%period,10,68);
      c.save(); c.translate(x,y); c.scale(scale,scale);
      wheel.draw(c,-distance/pitch);
      c.restore();
    }
    c.restore();
  };
}

export function mechanical(canvas: HTMLCanvasElement | OffscreenCanvas, n: number, accent: string,
  logo?: ImageBitmap, finishes?: ImageBitmap) {
  const c = canvas.getContext("2d") as Paint;
  if (!c) throw Error("Canvas unavailable");
  const k = Math.min(canvas.width / 1200, canvas.height / 660);
  const res = Math.max(1.5, Math.min(2.5, k)), bg = layer(res), cover = layer(res);
  cabinet(bg,"MS-03",421,accent,97,logo,finishes);
  platform(bg,cover,n,finishes);
  canopy(cover,97,421);
  const wheels = transmission(bg,cover,finishes);
  const {r} = pistonLayout(n,0);
  const rods = Array.from({length:bearingCount}, (_,i)=>piston(r,i/(bearingCount-1),finishes));
  const pistons = Array.from({length:n}, (_,i)=>({
    x:pistonLayout(n,i).x, rod:rods[Math.round(i*(rods.length-1)/(n-1))]
  }));

  // Frames follow the canvas's current size: a resize draws the layers scaled until the scene repaints them.
  return (motion: PhysicalMotion) => {
    const s = Math.min(canvas.width/1200, canvas.height/660);
    c.setTransform(1,0,0,1,0,0);
    c.clearRect(0,0,canvas.width,canvas.height);
    c.setTransform(s,0,0,s,(canvas.width-1200*s)/2,(canvas.height-660*s)/2);
    c.drawImage(bg.canvas,0,0,1200,660);
    const pos=motion.pistons.position;
    for (let i=0;i<n;i++) {
      const {x,rod}=pistons[i];
      const top=rest-travel*pos[i]-7;
      const height=base-6-top;
      c.drawImage(rod,0,0,rod.width,4*height,x-16,top,32,height);
    }
    wheels(c,pos);
    c.drawImage(cover.canvas,0,0,1200,660);
  };
}
