import { box, glow, grad, layer, oval, type Paint } from "./materials";
import { barrel, releaseAngle, trackX, type PhysicalMotion } from "./motion";
import { gearTrain } from "./boxDrive";
import { enclosure } from "./boxFrame";
import type { VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";

const width=1774, height=887, turn=Math.PI*2;
const free=barrel.y+barrel.rest, heel=508, length=heel-free;

// Cubic cantilever, evaluated root→tip. The surface is projected as a pair
// of cubic edges with a fixed tangent at the clamped end. Only the flexing
// blades need to be resurfaced each frame.
function reed(c: Paint, i: number, bend: number, finish: Paint["canvas"], reflection: number, flag: CanvasGradient) {
  const x=trackX(i), root=x+6+(i-19.5)*.78;
  const edge=(s: number, reverse: boolean)=>{
    const p=root+s*7.8, q=x+s*6.45;
    const a=p+(q-p)/3, b=q+(p-q)/3;
    if(reverse)c.bezierCurveTo(b,free+length/3+bend*.5,a,heel-length/3,p,heel);
    else c.bezierCurveTo(a,heel-length/3,b,free+length/3+bend*.5,q,free+bend);
  };
  const y=free+bend;
  // A broad light crosses the polished steel at a slight angle. A fixed
  // tilt per tine avoids both identical stripes and random flicker.
  const tilt=Math.sin(i*2.398)*2.1 + Math.sin(i*.39)*3.5;
  const centre=free+38 + (i-19.5)*.57 + tilt + bend*.42;
  const face=grad(c,x-7,centre-43,3+tilt*.32,89,
    "#211b17 #3e3630 #262628 #1c2128 #434c55 #a9afb2 #353d45 #1b2025 #414b54 #7f8485 #262425");
  c.beginPath();c.moveTo(root-7.8,heel);edge(-1,false);
  c.lineTo(x+6.45,y);edge(1,true);c.closePath();
  c.fillStyle=face;c.fill();c.lineWidth=1.45;c.strokeStyle="#130e0c";c.stroke();
  c.save(); c.clip();
  c.fillStyle=grad(c,x-6,y,13,13*(x-root)/(heel-y),
    "#f8e6ce26 #fafcfe0b #0c111b23 #f2f7ff11 #12161a31");
  c.fillRect(x-22,y,52,heel-y);
  c.globalAlpha=reflection;
  const sx=(i%10)*40, sy=Math.floor(i/10)*90;
  c.drawImage(finish,sx,sy,40,90,x-13,y,40,heel-y);
  c.globalAlpha=1; c.fillStyle=flag;
  c.fillRect(x-22,y,52,heel-y);
  c.restore();
  for(const s of [-1,1]){
    c.beginPath(); c.moveTo(root+7.8*s,heel);edge(s,false);
    c.lineWidth=1.35;
    c.strokeStyle=grad(c,0,y,0,length,s<0?"#ae9472 #bfbab1 #555861 #d4dfe5 #8e857a":"#8d7255 #4e4a48 #15171c #a8b0b8 #373436");
    c.stroke();
  }
  box(c,x-6.4,y,12.8,1.35,.3,"#c3a686");
}

function comb(scale: number,kit?: ImageBitmap, metals?: ImageBitmap){
  const w=50,h=83;
  const atlas=layer(scale,w*10,h*4);
  // Use the same strip of steel on moving and resting tines.
  const polish=layer(1,400,360);
  // The fixed studio flag spans all lanes, including the flexing tines.
  const flag=grad(atlas,440,0,740,0,"#100d0b99 #21191121 #ffe8c20c #090f175b #070b1185 #d1eeff07 #1112158a");
  const reflection=metals ? .28 : .19;
  if (!kit && !metals) {
    // Graceful fallback while the material atlas is loading in the worker.
    for (let x=0; x<400; x++) {
      const v = 88 + Math.round(24*Math.sin(x*9.61) + 18*Math.sin(x*.78));
      polish.fillStyle = "rgb("+v+","+v+","+(v+4)+")";
      polish.fillRect(x,0,1,360);
    }
  }
  for(let i=0;i<barrel.tracks;i++){
    atlas.save();atlas.translate((i%10)*w+18-trackX(i),Math.floor(i/10)*h-free+1);
    // Sample adjacent lanes of one steel sheet so the large reflection
    // continues across the comb. Retain each lane when the tine bends.
    if (metals) {
      const sx=20+i*36;
      polish.drawImage(metals,sx,523,90,228,(i%10)*40,Math.floor(i/10)*90,40,90);
    } else if (kit) polish.drawImage(kit,1808,1216+i%8*7,64,365,(i%10)*40,Math.floor(i/10)*90,40,90);
    reed(atlas,i,0,polish.canvas,reflection,flag);atlas.restore();
  }
  return (c: Paint,i:number,bend:number)=>{
    if(Math.abs(bend)>.06)reed(c,i,bend,polish.canvas,reflection,flag);
    else c.drawImage(atlas.canvas,(i%10)*w*scale,Math.floor(i/10)*h*scale,w*scale,(h-1)*scale,trackX(i)-18,free-1,w,h-1);
  };
}

function pins(){
  const body=layer(3,10,17), cap=layer(3,12,12), shadow=layer(2,18,16);
  box(body,1,0,8,17,.6,grad(body,1,0,8,0,"#201811 #b79970 #faedd0 #87643c #302117 #171413 #a48760"));
  oval(cap,6,6,5,5,grad(cap,2,1,8,10,"#ebd4ac #412d1b #dcb980 #2b1e14"));
  oval(cap,6,6,3.8,3.8,grad(cap,2,7,8,2,"#452e1a #fff3d9 #986c37 #d7b582 #54371a"));
  glow(cap,4,3.5,3,2,"#fff #ffedab88 #0000");
  glow(shadow,9,8,9,8,"#170b04af #421e083c #0000");
  return (c: Paint, x: number, a: number)=>{
    const z=Math.cos(a), s=Math.sin(a);
    const y=barrel.y+barrel.radius*s, tip=barrel.y+barrel.tip*s;
    // On the far side only the material above the silhouette is visible.
    if(z<0 && tip>=barrel.y-barrel.radius)return;
    if(a>releaseAngle+.15)return;
    const start=z<0 ? barrel.y-barrel.radius : y;
    if(z<0)c.globalAlpha=Math.min(1,(start-tip)/4);
    if(z>0)c.drawImage(shadow.canvas,x-7,y-3-5*z,17,7+8*z);
    c.drawImage(body.canvas,x-5,Math.min(start,tip)-.5,10,Math.abs(tip-start)+1);
    const half=1.1+4.4*Math.abs(z);
    c.drawImage(cap.canvas,x-6,tip-half,12,half*2);
    if(z<0)c.globalAlpha=1;
  };
}

export function musicBox(canvas: VisualizerSurface, get: () => VisualizerSceneOptions, logo?: ImageBitmap, finishes?: ImageBitmap, panel?: ImageBitmap, accent = "#7fbaff", materialAtlas?: ImageBitmap) {
  const c=canvas.getContext("2d") as Paint;
  if(!c)throw Error("Canvas unavailable");
  const k=Math.min(canvas.width/width,canvas.height/height);
  const scale=Math.max(1,Math.min(2,Math.ceil(k*4)/4));
  const back=layer(scale,width,height),front=layer(scale,width,height);
  const kit=panel?.width===2160 && panel.height===1672 ? panel : undefined;
  // MB-05 atlas rows, from top: cylindrical gold, flat brass, steel, graphite.
  const metals=materialAtlas?.width===1536 && materialAtlas.height===1024 ? materialAtlas : undefined;
  enclosure(back,front,accent,logo,finishes,kit,metals);
  const lamp=layer(1,840,220);
  glow(lamp,420,156,416,63,"#ffd59720 #ffab5a0b #0000");
  glow(lamp,414,36,347,21,"#ffdb9822 "+accent+"09 #0000");
  const hit=layer(2,42,56);
  glow(hit,21,28,21,28,"#ffebc1 "+accent+"96 #0000");
  glow(hit,21,28,6,16,"#fff #ffbf6490 #0000");
  const gears=gearTrain(k,metals ?? finishes),blade=comb(Math.max(1.5,scale),kit,metals),pin=pins();
  return (motion: PhysicalMotion)=>{
    const reeds=motion.reeds;
    if(!reeds)return;
    const {phase,bend,age,strikes,swell}=reeds;
    const s=Math.min(canvas.width/width,canvas.height/height);
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,canvas.width,canvas.height);
    c.setTransform(s,0,0,s,(canvas.width-width*s)/2,(canvas.height-height*s)/2);
    c.drawImage(back.canvas,0,0,back.canvas.width/scale,back.canvas.height/scale);
    gears(c,phase);
    for(let i=0;i<barrel.tracks;i++){
      const x=trackX(i);
      for(let j=i*barrel.slots;j<(i+1)*barrel.slots;j++){
        const a=releaseAngle+phase-reeds.pins[j];
        pin(c,x,a-turn*Math.floor((a+Math.PI)/turn));
      }
      blade(c,i,bend[i]);
      if(age[i]<.28){
        const y=free+bend[i];
        c.save();c.globalAlpha=strikes[i]*(1-age[i]/.28)**2;
        c.drawImage(hit.canvas,x-21,y-28,42,56);c.restore();
      }
    }
    if(swell>.01){
      c.save();c.globalCompositeOperation="lighter";c.globalAlpha=swell*(get().calm ? .25 : .54);
      c.drawImage(lamp.canvas,386,278,840,220);c.restore();
    }
    c.drawImage(front.canvas,0,0,front.canvas.width/scale,front.canvas.height/scale);
  };
}
