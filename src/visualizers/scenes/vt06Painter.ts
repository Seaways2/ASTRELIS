import { mixColors, parseColor } from "../../utils/color";
import type { VisualizerPanelArt, VisualizerSurface } from "../visualizerScene";
import { clearLidBacking, clearLidLights, grad } from "../physical/materials";
import { VU_MARKS, VU_PIN, vuPosition } from "../vuBallistics";

type C = CanvasRenderingContext2D;
const W = 1672, H = 941;
const faces = [535, 1137];
// Filament coordinates measured on the cold plate. Each pair shares its glass profile.
export const tubes = [
  [414, 213, 377, 112], [612, 266, 379, 77], [766, 313, 381, 56],
  [906, 313, 381, 56], [1060, 266, 379, 77], [1258, 213, 377, 112]
] as const;
export function vtFit(width: number, height: number) {
  const scale = Math.min(width / W, height / H);
  return { scale, x: (width-W*scale)/2, y: (height-H*scale)/2 };
}

function halo(c: C, x: number, y: number, w: number, h: number, power: number, colour: string) {
  c.save();
  c.translate(x,y);
  c.scale(w,h);
  c.globalAlpha *= power;
  const g = c.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,colour);
  g.addColorStop(1,colour+"00");
  c.fillStyle = g;
  c.fillRect(-1,-1,2,2);
  c.restore();
}

function hood(c: C, accent: string) {
  c.save();
  c.translate(167,63);
  c.scale(1338/1098,389/379);
  c.translate(-51,-91);
  clearLidBacking(c,accent);
  // The music box has baked bevels in its atlas. Shade the tube case's
  // inner lip here so we don't decode a second machine just for its rim.
  c.save();
  c.beginPath();
  const shoulder={x:116,y:142};
  c.roundRect(51,91,1098,379,[shoulder,shoulder,7,7]);
  c.clip();
  for (const width of [44,30,20,12,6]) {
    c.strokeStyle=grad(c,0,91,0,379,"#fff4d80b #cee4f70e #a3c8e00d #44352b10");
    c.lineWidth=width;
    c.stroke();
  }
  for (const side of [-1,1]) {
    c.fillStyle=grad(c,600+549*side,0,-side*32,0,"#20212951 #e9f5ff4d #26354922 #0000");
    c.fillRect(side<0?51:1117,91,32,379);
  }
  c.restore();
  clearLidLights(c,accent);
  c.restore();
}

// Isolate the real components from the frosted backing of the material sheet.
// The clear lid above is composited exactly once, behind the six bulbs.
function body(c: C, accent: string, art?: VisualizerPanelArt) {
  halo(c,836,852,831,83,.9,"#030407");
  for (const x of [306,1366]) {
    halo(c,x,864,200,24,.8,"#000000");
    halo(c,x,891,133,47,.28,"#e3944d");
  }
  hood(c,accent);
  if (art) {
    c.save();
    c.beginPath();
    c.moveTo(152,453); c.lineTo(232,420); c.lineTo(1440,420); c.lineTo(1520,453);
    c.lineTo(1540,462); c.lineTo(1540,877); c.lineTo(132,877); c.lineTo(132,462); c.closePath();
    for (const [x,,,w] of tubes) {
      const big = w===112, mid = w===77;
      const top = big?116:mid?184:250;
      const rim = big?81:mid?60:45;
      const side = big?95:mid?60:45;
      const base = big?80:mid?57:43;
      c.moveTo(x-base,422);
      for (const sign of [-1,1]) {
        c.save(); c.translate(x,0); c.scale(sign,1);
        // Both halves of the same silhouette, in opposite path directions.
        if (sign<0) {
          c.lineTo(base,394);
          c.bezierCurveTo(base,378,side,367,side,343);
          if (big) {
            c.lineTo(side,top+131);
            c.bezierCurveTo(side,top+105,rim,top+108,rim,top+74);
          } else c.lineTo(rim,top+74);
          c.quadraticCurveTo(rim,top+27,11,top+24);
          c.bezierCurveTo(15,top+11,11,top,0,top);
        } else {
          c.bezierCurveTo(11,top,15,top+11,11,top+24);
          c.quadraticCurveTo(rim,top+27,rim,top+74);
          if (big) c.bezierCurveTo(rim,top+108,side,top+105,side,top+131);
          c.lineTo(side,343);
          c.bezierCurveTo(side,367,base,378,base,394);
          c.lineTo(base,422);
        }
        c.restore();
      }
      c.closePath();
    }
    c.clip();
    c.drawImage(art.panel,0,0,W,H);
    // Tint the glass, leaving the metal tips and the warm dial backlights clear.
    for (const [x,y,,w] of tubes) {
      const g=c.createLinearGradient(x-w*.85,0,x+w*.85,0);
      ["#12264077","#0912249c","#16101033","#29140442","#16101033","#0912249c","#12264077"]
        .forEach((v,i)=>g.addColorStop(i/6,v));
      c.fillStyle=g;
      c.fillRect(x-w*.86,y-14,w*1.72,409-y);
      for (let k=1;k<=16;k++) {
        c.globalAlpha=1-k/16;
        c.fillRect(x-w*.86,y-14-k,w*1.72,1);
      }
      c.globalAlpha=1;
      for (const side of [-1,1]) {
        halo(c,x+side*w*.78,(394+y)/2,4,(398-y)/2,.42,"#afd5ff");
      }
    }
    c.restore();
  } else {
    c.fillStyle="#171619"; c.fillRect(148,455,1376,357);
    c.fillStyle="#ffdc99";
    for (const x of faces) c.fillRect(x-268,514,536,194);
    for (const [x,y,,w] of tubes) {
      c.fillStyle="#42382f"; c.beginPath(); c.roundRect(x-w*.8,y-51,w*1.6,490-y,w*.45); c.fill();
    }
  }
}

// The artwork uses a shallow printed scale. Its centre is not a needle pivot.
const rx=330, ry=144, sweep=Math.asin(218/rx);
const scaleY=718, bezelY=708;
const toMark=bezelY-(scaleY-ry), needleLength=toMark+12;
export function dialAngle(position: number) {
  // Leave just one percent of travel past +3, like the original meter.
  const shown = position > 1 ? 1 + .01 * (Math.min(position,VU_PIN)-1)/(VU_PIN-1) : position;
  return (shown*2-1)*sweep;
}
function dial(c: C, x: number) {
  c.save();
  c.translate(x,scaleY);
  const ink = "#281907", red = "#cc2812";
  const zero = vuPosition(0);
  for (const [a,b,colour] of [[0,zero,ink],[zero,1,red]] as const) {
    c.beginPath(); c.ellipse(0,0,rx,ry,0,dialAngle(a)-Math.PI/2,dialAngle(b)-Math.PI/2);
    c.lineWidth = a ? 4 : 2.3; c.strokeStyle = colour; c.stroke();
  }
  c.textAlign="center"; c.textBaseline="middle"; c.font="bold 20px Arial, sans-serif";
  const marks = [0,...VU_MARKS.map(vuPosition)];
  for (let i=1;i<marks.length;i++) {
    const from=marks[i-1], to=marks[i], count=Math.max(2,Math.round((to-from)*46));
    for (let j=1;j<=count;j++) {
      const p=from+(to-from)*j/count;
      const major=j===count;
      const a=dialAngle(p);
      c.save(); c.translate(rx*Math.sin(a),-ry*Math.cos(a));
      c.rotate(Math.atan2(ry*Math.sin(a),rx*Math.cos(a)));
      c.fillStyle=to>zero?red:ink;
      c.fillRect(major?-1.1:-.65,0,major?2.2:1.3,major?-20:-10);
      if (major) {
        const v=VU_MARKS[i-1];
        c.fillText(v>0?"+"+v:String(v).replace("-","−"),0,-34);
      }
      c.restore();
    }
  }
  c.fillStyle=ink; c.font="38px Georgia, serif"; c.fillText("VU",0,-91);
  c.font="12px sans-serif"; c.fillText(x===faces[0]?"LEFT":"RIGHT",0,-57);
  c.restore();
}

function needle(c: C, x: number, position: number) {
  const a = dialAngle(position);
  // Slide the foot along the lower bezel so the visible shaft stays rigid.
  // Every graduation intersects the needle exactly 12 px below its tip.
  const rise = bezelY - (scaleY - ry * Math.cos(a));
  const run = Math.sign(a) * Math.sqrt(Math.max(0, toMark * toMark - rise * rise));
  const foot = x + rx * Math.sin(a) - run;
  c.save();
  c.beginPath();
  c.roundRect(x-268,514,536,bezelY-514,18);
  c.clip();
  c.translate(foot,bezelY);
  c.rotate(Math.atan2(run,rise));
  c.shadowColor="#52200588"; c.shadowOffsetX=2; c.shadowOffsetY=2; c.shadowBlur=3;
  c.fillStyle="#1b0e06";
  c.beginPath();
  // Extend just under the trim so an inclined shaft never leaves a gap.
  c.moveTo(-1.9,4);
  c.lineTo(-.95,-needleLength);
  c.lineTo(.95,-needleLength);
  c.lineTo(1.9,4);
  c.fill();
  c.restore();
}

// Three bulb sizes, two additive layers per size. Build per accent, then animate
// only their intensities, so there are no per-frame filters on the chassis.
type LayerFactory = (w: number,h: number)=>VisualizerSurface;
// The cold glass already reflects white light. Remove the common grey
// component before additive blending, tapering to silver for neutral themes.
function filamentColours(accent: string) {
  const rgb = parseColor(accent)!;
  const low = Math.min(...rgb), span = Math.max(...rgb) - low;
  const saturation = Math.min(1, span / 48);
  const glow = "#" + rgb.map(channel => {
    const strength = (channel - low) / Math.max(1, span);
    const emission = .69 * (1 - saturation) + saturation * strength;
    return Math.round(255 * emission).toString(16).padStart(2,"0");
  }).join("");
  return { glow, wire: mixColors(glow,"#ffffff",.24), core: mixColors(glow,"#ffffff",.80) };
}

function filament(layer: LayerFactory, i: number, { glow, wire, core }: ReturnType<typeof filamentColours>) {
  const [x,y,b,w]=tubes[i];
  const width=Math.ceil(w*2.6);
  const warm=layer(width,408), hot=layer(width,408);
  const c=warm.getContext("2d") as C, h=hot.getContext("2d") as C;
  for (const ctx of [c,h]) {
    ctx.translate(width/2-x,-60);
    ctx.globalCompositeOperation="lighter";
  }
  for (const centre of [y,b]) {
    halo(c,x,centre,w*.92,w*.48,.49,glow);
    halo(c,x,centre,w*.45,19,.77,glow);
    halo(h,x,centre,w*.22,9,.84,wire);
    for (const offset of [-.108,-.04,.04,.108]) {
      halo(c,x+offset*w,centre,w*.043,8,1,wire);
      halo(h,x+offset*w,centre,w*.035,4,1,core);
    }
    for (const side of [-1,1]) halo(c,x+side*w*.5,centre+8,2,12,.74,glow);
  }
  halo(c,x,b-42,3,27,.86,glow);
  halo(c,x,429,w*.58,8,.34,glow);
  halo(c,x,445,w*.47,9,.64,glow);
  halo(c,x,83,w*1.26,11,.19,glow);
  return {warm,hot,width,hotWidth:Math.ceil(w*.5)};
}

export function createVtPainter(layer: LayerFactory) {
  let lights: ReturnType<typeof filament>[] | undefined;
  let base: VisualizerSurface | undefined, art: VisualizerPanelArt | undefined, logo: ImageBitmap | undefined;
  let fit=vtFit(0,0), accent="#70baff";
  function build() {
    base=layer(W,H);
    const c=base.getContext("2d") as C;
    body(c,accent,art);
    for (const x of faces) dial(c,x);
    c.textAlign="center"; c.fillStyle="#edc27d";
    if (logo) {
      const mask=layer(logo.width,logo.height);
      const m=mask.getContext("2d") as C;
      m.drawImage(logo,0,0); m.globalCompositeOperation="source-in";
      m.fillStyle=c.fillStyle; m.fillRect(0,0,logo.width,logo.height);
      const h=238*logo.height/logo.width;
      c.drawImage(mask,717,770-h/2,238,h);
    } else {
      c.font="25px sans-serif"; c.fillText("A S T R E L I S",836,779);
    }
    c.font="20px Arial, sans-serif"; c.fillText("VT-06",1364,778);
    return base;
  }
  return {
    setAccent(value: string) {
      const next = /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#70baff";
      if (next!==accent) { accent=next; base=undefined; lights=undefined; }
    },
    setLogo(image?: ImageBitmap) { if (image!==logo) { logo=image; base=undefined; } },
    setArt(image?: VisualizerPanelArt) { if (image!==art) { art=image; base=undefined; } },
    resize(w: number,h: number) { fit=vtFit(w,h); },
    paint(c: C,left: number,right: number,available: boolean,levels: Float32Array) {
      c.save(); c.setTransform(fit.scale,0,0,fit.scale,fit.x,fit.y);
      c.imageSmoothingEnabled=true; c.imageSmoothingQuality="high";
      if (!lights) {
        const colours = filamentColours(accent);
        lights = [0,1,2].map(i => filament(layer,i,colours));
      }
      c.drawImage(base??build(),0,0);
      c.save(); c.globalCompositeOperation="lighter";
      c.imageSmoothingQuality="low";
      for (let i=0;i<tubes.length;i++) {
        const level=levels[i];
        if (level<.0001) continue;
        const {warm,hot,width,hotWidth}=lights[Math.min(i,5-i)];
        const x=tubes[i][0]-width/2;
        c.globalAlpha=Math.min(1,level*1.3+Math.min(.095,level*3.8));
        c.drawImage(warm,x,60);
        c.globalAlpha=Math.min(1,level*level*3.35);
        const left=Math.floor((width-hotWidth)/2);
        for (const y of [tubes[i][1],tubes[i][2]]) {
          c.drawImage(hot,left,y-70,hotWidth,20,x+left,y-10,hotWidth,20);
        }
      }
      c.restore();
      needle(c,faces[0],left); needle(c,faces[1],right);
      if (!available) {
        c.font="14px sans-serif"; c.fillStyle="#ffcf92"; c.fillText("NO L/R LEVEL",274,777);
      }
      c.restore();
    }
  };
}
