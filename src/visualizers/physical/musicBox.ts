import { lidStops, satinBrass, stage, trim, nameplate, fastener, texture, brass, cabinet, canopy, box, glow, oval, grad, grain, pin, layer, type Paint } from "./materials";
import type { PhysicalMotion } from "./motion";
import { gearTrain } from "./musicBoxGears";
import type { VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";

const gold = "#21120a #864819 #f2ac50 #fff2c7 #dd9540 #8d4b12 #3c1e06 #1a110c #0b0909";
const axle = 267, radius = 67, contact = .59;
const tine = (i: number) => 205 + i * 17;
const nickel = "#1f1d1b #e6d8b5 #746f6b #2c2a29 #0e0d10 #77644c #efe0b8 #302319";

// Symmetric fulcrums, flat against the same walnut bed as the comb clamp.
function journal(c: Paint, x: number, finishes?: ImageBitmap) {
  glow(c,x,350,58,19,"#000 #000a #0000");
  box(c,x-30,334,60,20,4,grad(c,x-30,0,60,0,brass),"#120905");
  box(c,x-31,333,62,11,4,grad(c,x-31,0,62,0,"#865522 #f6cc83 #b68945 #f1d598 #6a3d1b"),"#422916");
  texture(c,finishes,"champagne",x-31,333,62,11,.37);
  box(c,x-22,262,44,76,7,grad(c,x-22,0,44,0,"#3c250b #e5b069 #85501e #cb904d #4c2c0e"),"#170b06");
  texture(c,finishes,"champagne",x-22,262,44,76,.32);
  box(c,x-24,247,48,55,10,grad(c,0,247,0,55,gold),"#190d06");
  box(c,x-18,226,36,83,12,turnedBrass(c,267,41),"#3e2612");
  texture(c,finishes,"champagne",x-18,226,36,83,.16);
  box(c,x-11,227,22,81,6,grad(c,0,227,0,81,nickel),"#161211");
  box(c,x-8,226,16,82,5,turnedBrass(c,267,41),"#2a190d");
  texture(c,finishes,"champagne",x-8,226,16,82,.28,"soft-light");
  fastener(c,x,321,7.6,finishes);
}
function collar(c: Paint, x: number, finishes?: ImageBitmap) {
  c.save(); c.translate(x,axle);
  box(c,-12,-64,24,128,6,grad(c,0,-64,0,128,nickel),"#171008");
  for (const dx of [-9,3]) {
    box(c,dx,-68,7.5,136,3,turnedBrass(c,0,68),"#25150b");
    texture(c,finishes,"champagne",dx,-68,7.5,136,.17);
    box(c,dx+.55,-64,1,129,.5,grad(c,0,-64,0,129,"#d59d4e7a #fff7c6 #bf893144"));
  }
  c.restore();
}

// Reflection of the strip lights and the dark comb bed in turned brass.
// Position stops by surface angle, so reflections compress towards the rim.
function turnedBrass(c: Paint, y: number, r: number) {
  const light = c.createLinearGradient(0, y-r, 0, y+r);
  for (const [angle, color] of [
    [-90,"#29160b"],[-78,"#ffdf97"],[-72,"#9e601e"],[-57,"#583214"],
    [-46,"#38251b"],[-39,"#805025"],[-31,"#c98a39"],[-24,"#edb965"],
    [-20,"#ffe4a2"],[-16,"#fff1c7"],[-13,"#ffdc8a"],[-6,"#d09343"],
    [3,"#ae6c21"],[9,"#754016"],[15,"#45230d"],[19,"#341c0e"],
    [23,"#6a401e"],[26,"#946134"],[29,"#704621"],[37,"#2a1a10"],
    [46,"#140f0d"],[72,"#a76e32"],[90,"#2a1a0c"]
  ] as const) light.addColorStop(.5 + .5*Math.sin(angle*Math.PI/180),color);
  return light;
}

function barrel(c: Paint, finishes?: ImageBitmap) {
  box(c,179,200,716,134,13,turnedBrass(c,axle,radius),"#402305",2);
  c.save(); c.clip();
  // A lathe leaves circumferential hairlines. Keep the scan's grain at
  // native scale, using neighbouring strips rather than tiling one patch.
  if (finishes) {
    c.save(); c.translate(195,334); c.rotate(-Math.PI/2);
    c.globalCompositeOperation="soft-light"; c.globalAlpha=.30;
    for (let i=0; i<6; i++) {
      c.drawImage(finishes,38+240*i,268,234,232,0,114*i,134,114);
    }
    c.restore();
  }
  const shade = grad(c,194,0,686,0,"#130901cf #562b0015 #fff1ac23 #230f0336 #f2993012 #fff8cb19 #27100242 #ffebac12 #3a1a0344 #ffdb8c2e #1a0d04cc");
  c.fillStyle=shade; c.fillRect(194,200,686,134);
  // The comb is reflected just above the pluck line, shortened by the
  // cylinder. Its gaps should stay dark even under a bright strip light.
  for (let i=0; i<40; i++) {
    const x=tine(i);
    glow(c,x,298,8,12,"#ffdb8e47 #e2a66420 #0000");
    glow(c,x+7,296,3,13,"#180b0654 #180b0622 #0000");
  }
  let seed=171;
  const rnd=()=>(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  for (let i=0; i<2350; i++) {
    const x=195+rnd()*684, y=198+rnd()*90;
    c.globalAlpha=.017+rnd()*.051;
    c.fillStyle=rnd()<.51 ? "#fff0b9" : "#502504";
    c.fillRect(x,y,.24+rnd()*.69,9+rnd()*81);
  }
  c.restore();
  glow(c,384,246,193,10,"#fffae099 #ffebbd36 #0000");
  glow(c,729,248,132,8,"#fff4d080 #fbe09d27 #0000");
  for (const x of [185,889]) collar(c,x,finishes);
  for (const x of [197,876]) glow(c,x,254,17,73,"#100701a9 #39190548 #0000");
}

// Cache the full taper, bevels and brush direction. Only the projected
// length changes during a strike, with the heel fixed under the rail.
function comb(k: number, kit?: ImageBitmap) {
  const stride = 52, height = 110;
  const sampling = Math.min(2.5,Math.max(.5,k*1.15));
  const w=Math.ceil(stride*sampling), h=Math.ceil(height*sampling);
  // Use an exact power-of-two reduction for the mip filter. Leave a
  // transparent pixel above and below each blade at the final scale.
  const scale = sampling <= 1.25 ? 4 : 2;
  const plate = layer(scale,w*10,(h+2)*4);
  let seed=321;
  const blades = Array.from({length:40}, (_,i) => {
    const sx=i%10*w, sy=Math.floor(i/10)*(h+2)+1;
    const d=(i-19.5)*1.45, origin=12-Math.min(0,d);
    plate.save(); plate.translate(sx,sy); plate.scale(w/stride,h/height);
    plate.beginPath(); plate.rect(0,0,stride,height); plate.clip();
    plate.translate(origin,0);

    // Shared softbox seen in brushed stainless steel. A shallow angular
    // change across the comb shifts the reflection along adjacent tines.
    const offset = 9*Math.sin(i*.20-.9) + 1.7*Math.sin(i*2.86);
    const face = plate.createLinearGradient(0,offset-10,0,height+20);
    for (const [stop,color] of [
      [0,"#181515"],[.13,"#504538"],[.22,"#35383f"],[.37,"#737e89"],
      [.46,"#484f59"],[.55,"#333b47"],[.64,"#59626d"],[.715,"#acb7c2"],
      [.75,"#dce2e4"],[.79,"#9aa3ab"],[.86,"#5f6060"],[.91,"#79695a"],[1,"#1f130a"]
    ] as const) face.addColorStop(stop,color);
    const stroke=(u:number,v:number,width:number,color:string|CanvasGradient)=>{
      plate.beginPath(); plate.moveTo(u,0); plate.lineTo(d+v,height);
      plate.lineWidth=width; plate.strokeStyle=color; plate.stroke();
    };
    stroke(6,7,3,grad(plate,0,0,0,height,"#161412 #34363a #19191c #0f0f11"));
    plate.beginPath(); plate.moveTo(-6,0); plate.lineTo(6,0);
    plate.lineTo(d+7,height); plate.lineTo(d-7,height); plate.closePath();
    plate.fillStyle=face; plate.fill();
    plate.save(); plate.clip();
    if (kit) {
      plate.save();
      plate.transform(1,0,d/height,1,0,0);
      // Keep the steel scan as surface detail, independent of its baked light.
      plate.globalCompositeOperation="soft-light";
      plate.globalAlpha=.13;
      plate.drawImage(kit,1808,1216+(i%8)*38*424/2076,64,1810*424/2076,-7,0,14,height);
      plate.restore();
    }
    for (let j=0; j<31; j++) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const u=seed/2147483648-1;
      stroke(u*6,u*7,.25+Math.abs(u)*.15,j%2?"#ffffff22":"#10101422");
    }
    // Ground edges have their own normals. The narrow dark return beside
    // the broad polished bevel separates each blade from the recess.
    stroke(-5.2,-6.2,1.7,grad(plate,0,0,0,height,"#716960 #adb2b3 #cbd2db #899098 #f6f4ea #b7aea3"));
    stroke(5.2,6.2,1.7,grad(plate,0,0,0,height,"#252527 #44464c #232932 #65696c #322f2d"));
    plate.fillStyle="#d6c3a9ad"; plate.fillRect(-6,0,12,1.35);
    plate.restore(); plate.restore();
    return {sx,sy,x:tine(i)-origin};
  });
  const atlas=layer(1,w*10,(h+2)*4);
  atlas.imageSmoothingQuality="medium";
  atlas.drawImage(plate.canvas,0,0,atlas.canvas.width,atlas.canvas.height);
  return (c:Paint, i:number, y:number)=>{
    const b=blades[i];
    c.drawImage(atlas.canvas,b.sx,b.sy,w,h,b.x,y,stride,419-y);
  };
}

// The MB-05 trial kit is packed once in mb05.webp. Preserve the transparent
// margins and register the barrel with the same pivot as the live pins.
function instrument(c: Paint, kit: ImageBitmap, accent: string, logo?: ImageBitmap, finishes?: ImageBitmap) {
  c.save();
  c.imageSmoothingQuality = "medium";
  stage(c,accent,565);
  // Confine the glass tint to the inside of the lid, including in OBS.
  c.save();
  c.beginPath();
  // The glass has elliptical shoulders. Inset the backing by 5 design
  // pixels so its corners never peek through the outer reflection.
  const shoulder = {x:111, y:137};
  c.roundRect(56, 95, 1088, 376, [shoulder, shoulder, 6, 6]);
  c.clip();
  c.fillStyle=grad(c,0,95,0,376,lidStops); c.fillRect(56,95,1088,376);
  glow(c,560,311,545,244,accent+"23 "+accent+"0a #0000");
  glow(c,510,232,385,106,"#ffce8828 #df923d10 #0000");
  c.restore();

  glow(c,600,562,600,58,"#000e #0009 #0000");
  box(c,53,433,1094,44,6,grad(c,0,433,0,44,"#080808 #41403e #141312 #040405"));
  box(c,52,467,1096,8,3,grad(c,0,467,0,8,"#060709 #2d2b26 #080706"));
  box(c,83,350,1034,94,10,grad(c,0,350,0,94,"#3b3026 #17130f #0a0909"));
  if (finishes) texture(c,finishes,"walnut",83,350,1034,94,.28);
  else grain(c,83,350,1034,94,.06);
  for (const foot of [117,1084]) {
    glow(c,foot,590,110,55,"#ffba602e #efae4a11 #0000");
    glow(c,foot,575,101,13,"#000f #010101aa #0000");
  }
  c.drawImage(kit,0,944,2158,266,32,472,1136,106);
  c.save(); c.globalCompositeOperation="soft-light";
  for (const foot of [117,1084]) box(c,foot-39,557,78,18,4,"#ff9d26ca");
  c.restore();
  trim(c,36,474,1128,1.65);
  trim(c,44,555,1112,.45);
  nameplate(c,"MB-05",517,logo,1020);
  glow(c,536,443,466,18,"#060301ef #120801c9 #0000");
  glow(c,1028,425,109,19,"#070302e0 #0703029a #0000");
  box(c,115,254,928,26,6,grad(c,0,254,0,26,gold));
  for (const x of [150,924]) {
    glow(c,x,350,70,18,"#000 #000a #0000");
    c.drawImage(kit,1544,1216,256,384,x-37,229,74,123);
    c.save();
    c.beginPath(); c.ellipse(x,266,29,33,0,0,Math.PI*2); c.clip();
    satinBrass(c,x-30,232,60,68,.75);
    c.restore();
    oval(c,x,266,9,10,grad(c,x-9,256,18,19,brass));
  }
  c.drawImage(kit,0,600,2154,337,175,197,722,140);
  c.save();
  c.beginPath(); c.roundRect(181,201,710,129,19); c.clip();
  satinBrass(c,181,201,710,129,.72);
  // Keep the key reflection narrow, with a darker return from the comb.
  box(c,194,201,682,128,2,grad(c,0,201,0,128,"#210e0428 #ffda7900 #ffc15a00 #2112093b #1b0c055a"));
  glow(c,334,236,175,8,"#fff0c0ad #ffd89253 #0000");
  glow(c,768,248,155,8,"#fff1c08f #ffdb9956 #0000");
  c.restore();
  glow(c,539,337,412,56,"#040302fa #070707bc #0000");
  c.restore();
}

function classic(c: Paint, accent: string, logo?: ImageBitmap, finishes?: ImageBitmap) {
  cabinet(c, "MB-05", 474, accent, 90, logo, finishes);
  glow(c,527,209,499,113,accent+"85 "+accent+"36 #0000");
  glow(c,526,211,376,40,"#ffdca4cc #ffb04742 #0000");
  box(c,86,343,1028,112,16,grad(c,0,352,0,92,"#0d0907 #4a2d19 #281408 #0c0706"),"#170d06");
  if (finishes) texture(c,finishes,"walnut",86,343,1028,112,.54);
  else grain(c,86,343,1028,112,.10);
  glow(c,536,443,466,18,"#060301ef #120801c9 #0000");
  glow(c,1028,425,109,19,"#070302e0 #0703029a #0000");
  box(c, 117, 252, 926, 31, 9, grad(c, 0, 252, 0, 31, gold));
  for (const x of [151,923]) journal(c,x,finishes);
  barrel(c,finishes);
  glow(c,537,370,440,70,"#030304fe #070707d6 #0000");
  // Recess follows the two outer reeds, clear of the journals and drum ends.
  c.beginPath(); c.moveTo(195,318); c.lineTo(878,318);
  c.lineTo(906,419); c.lineTo(167,419); c.closePath();
  c.fillStyle=grad(c,0,318,0,101,"#080604 #151414 #070605");
  c.fill();
  texture(c,finishes,"graphite",167,318,739,101,.20);
}

function bridge(c: Paint, finishes?: ImageBitmap, satin = false) {
  for (const x of [964,1089]) {
    box(c,x-10,416,20,21,3,grad(c,x-10,0,20,0,brass),"#130904");
  }
  box(c, 944, 331, 165, 96, 15, grad(c,944,0,165,0,brass), "#26160b", 2);
  box(c, 946, 331, 161, 87, 12, grad(c,946,331,126,103,"#c18440 #4d270b #a47a40 #4b260c #dfa552"), "#c99554", 1.2);
  if (finishes) texture(c,finishes,"champagne",946,331,161,87,.32);
  else grain(c,946,331,161,87);
  if (satin) {
    c.save(); c.clip();
    satinBrass(c,946,331,161,87,.80);
    c.restore();
  }
  for (const x of [958, 1094]) fastener(c, x, 404, 7, finishes);
  // The gear train sits on a dark stepped bridge behind the open wheels.
  box(c,972,242,69,115,16,grad(c,972,0,69,0,"#24150c #71421a #261607 #100b0b #86592d"),"#0b0704",2);
  box(c,1033,267,44,86,14,grad(c,1033,0,44,0,brass),"#432709");
  box(c,992,218,60,67,18,grad(c,992,0,60,0,"#180e08 #93551a #d59842 #311907 #1a0d07 #a97032"),"#221508");
  for(let j=0;j<10;j++){
    box(c,1001,226+j*3.5,42,3,1,grad(c,1001,0,42,0,nickel),"#0c0b0a");
  }
  box(c,1017,159,10,210,3,grad(c,1017,0,10,0,brass),"#2f1906");
  for (const [y,w,h] of [[209,36,16],[220,46,9],[162,15,5],[186,17,11]]) {
    box(c,1022-w/2,y,w,h,3,grad(c,1022-w/2,0,w,0,brass),"#2e190b");
    oval(c,1022,y,w/2,2,"#f5cc867f");
  }
  for (let i=0; i<4; i++) box(c,1004,210+3*i,36,1,0,"#2a1507cb");
  pin(c,1022,159,6,false);
}
export function musicBox(canvas: VisualizerSurface, get: () => VisualizerSceneOptions, logo?: ImageBitmap, finishes?: ImageBitmap, panel?: ImageBitmap, accent = "#7fbaff") {
  const c = canvas.getContext("2d") as Paint;
  if (!c) throw Error("Canvas unavailable");
  // The detail the layers are painted at. Frames follow the canvas's current
  // size, so a resize draws these layers scaled until the scene repaints them.
  const k = Math.min(canvas.width / 1200, canvas.height / 660);
  const ratio = Math.min(2.5, Math.max(1.5, k)), back = layer(ratio), front = layer(ratio);
  // Ignore old or partial atlases. Both branches share one audio-driven mechanism.
  const kit = panel?.width === 2160 && panel.height === 1672 ? panel : undefined;
  if (kit) instrument(back,kit,accent,logo,finishes);
  else classic(back,accent,logo,finishes);
  bridge(back, finishes, !!kit);
  const gears = gearTrain(back, finishes, kit, k);
  const ball = layer(4,30,30);
  glow(ball,15,17,15,13,"#090503 #100906ad #0000");
  oval(ball,15,15,12,12,grad(ball,14,3,2,24,"#502807 #fcd289 #b46318 #69330d #321707 #160c02 #b67929 #ffcf66 #411904"));
  ball.save(); ball.clip();
  glow(ball,11,10,9,7,"#fff #ffde8ec6 #fdaf4300");
  glow(ball,10,9,3.7,3,"#fff #fffbebdf #0000");
  glow(ball,24,13,4,12,"#fffbdc #ffa929a0 #0000");
  oval(ball,9,21,2.6,1,"#ffefbf");
  ball.restore();
  ball.strokeStyle=grad(ball,1,2,24,23,"#fff3ae #5d320a #f2b347 #4d2309"); ball.lineWidth=.75;
  ball.beginPath(); ball.arc(15,15,11.6,0,Math.PI*2); ball.stroke();
  box(front,138,415,799,37,8,grad(front,0,415,0,37,gold),"#110906",3);
  box(front,138,414,799,25,7,grad(front,138,0,799,0,"#754215 #efba66 #ffe6a4 #bd7d33 #eed396 #c78639 #ffe2a0 #995e25"),"#704019");
  if (finishes) texture(front,finishes,"champagne",138,414,799,25,.34);
  else grain(front,138,414,799,25,.065);
  box(front,141,438,793,12,3,grad(front,141,0,793,0,"#281407 #e0a24e #623112 #301907 #a97538 #462717 #140b07 #9b6530 #1d0e05"));
  if (kit) {
    front.save(); front.globalAlpha=.48;
    front.drawImage(kit,448,1560,1090,110,140,416,795,28);
    front.restore();
    front.save();
    front.beginPath(); front.roundRect(138,414,799,30,7); front.clip();
    satinBrass(front,138,414,799,30,.59);
    for (const x of [310,756]) glow(front,x,423,152,17,"#ffe6b447 #f5b85e15 #0000");
    front.restore();
  }
  box(front,145,415,785,1.2,0,"#fff2bcb5");
  box(front,145,438,785,1.1,0,kit ? "#edc589a8" : "#ffe8a1");
  box(front,165,406,744,8,0,grad(front,0,406,0,8,"#0000 #2b120927 #1b0d067b"));
  box(front,165,414,744,.85,0,"#fff2c4bd");
  for (let j=0; j<6; j++) {
    const x=170+j*147;
    oval(front,x,426,11,10,grad(front,x-10,417,17,19,"#120907 #693907 #ffe4a8"));
    fastener(front,x,426,8.5,finishes);
  }
  if (kit) {
    front.save();
    front.imageSmoothingQuality="high";
    front.globalAlpha=.14;
    front.drawImage(kit,0,0,2150,593,43,79,1114,399);
    front.restore();
    // Match the other instruments' cold edge lights and two overhead lamps
    // on this lid's own outline, without drawing a second glass enclosure.
    front.save();
    front.beginPath();
    const shoulder = {x:116,y:142};
    front.roundRect(51,91,1098,379,[shoulder,shoulder,7,7]);
    front.lineWidth=1.55;
    front.strokeStyle=grad(front,0,91,0,375,"#e5b070db "+accent+"99 #e4f3ffbc "+accent+"b3 #eba662a8");
    front.stroke();
    front.clip();
    for (const side of [-1,1]) {
      const x=600+540*side;
      glow(front,x,247,22,98,accent+"9b "+accent+"38 #0000");
      glow(front,x,245,4,64,"#fafdff "+accent+"85 #0000");
      glow(front,x,447,30,52,"#ffc2736b #eead5924 #0000");
      glow(front,600+side*334,99,266,10,"#fff6ddba #ffb45765 #0000");
      glow(front,600+side*360,110,223,24,"#ffd08e37 #e88e4411 #0000");
    }
    front.restore();
    for (const x of [108,280,930,1091]) glow(front,x,474,84,5,"#fff2d6b8 #ffbe6984 #0000");
  } else {
    canopy(front,90,474);
    for (const x of [198,401,826,994]) glow(front,x,96,102,6,"#fff9d8df #ffaf485d #0000");
  }
  const rivet = layer(4, 10, 14);
  const stud = layer(4, 10, 10);
  oval(stud,5,5,4,4,grad(stud,2,1,6,7,"#d09235 #fffbe7 #d08928 #5a2c0b #ffdf87"));
  oval(stud,5,5,2.8,2.8,grad(stud,1,4,8,2,"#572b0a #fff9d4 #be832c #fadb8a #784311"));
  glow(stud,3.8,3,2.5,1.9,"#fff #fffbcece #0000");
  box(rivet, 1.5, 0, 7, 14, 1, grad(rivet, 1.5, 0, 7, 0, "#230d02 #ffb73a #fff7be #9a500b #290d03 #6f3109 #ffd478"));
  const shadow = layer(3,18,16);
  glow(shadow,9,8,9,8,"#100601f2 #34160075 #0000");
  const blade = comb(k,kit);
  const shaft = grad(c,0,-2,0,5,gold);
  const spindle = grad(c,1017,0,10,0,brass);
  return (motion: PhysicalMotion) => {
    const reeds = motion.reeds;
    if (!reeds) return;
    const { phase, age, strikes, pins } = reeds;
    const options = get(), duration = options.settings.reedSeconds ?? .7;
    const s = Math.min(canvas.width / 1200, canvas.height / 660);
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(s, 0, 0, s, (canvas.width - 1200 * s) / 2, (canvas.height - 660 * s) / 2);
    c.drawImage(back.canvas, 0, 0, 1200, 660);
    for (let i = 0; i < 40; i++) {
      const x = tine(i), t = age[i];
      // Project each 3-D pin base and tip. Cull the rear-facing half.
      for (let j = i * 18; j < (i + 1) * 18; j++) {
        const a = contact - (phase - pins[j]);
        if (a < -Math.PI / 2) continue;
        const z = Math.cos(a), y = axle + radius * Math.sin(a), tip = y + Math.sin(a) * 9;
        c.globalAlpha = Math.min(1, z * 6);
        const capHeight = 1.1 + 4*z;
        c.drawImage(shadow.canvas,x-7,y-2-4*z,18,8+8*z);
        oval(c,x,y,4.3,3*z+1,"#2d1606");
        c.drawImage(rivet.canvas,x-5,Math.min(y,tip)-1,10,Math.abs(tip-y)+3);
        c.drawImage(stud.canvas,x-5,tip-capHeight,10,capHeight*2);
      }
      c.globalAlpha = 1;
      // Stay below 10 Hz so the highest reeds still read as oscillations at 30 fps.
      const release = t - .054;
      const push = release < 0 ? .5 - .5 * Math.cos(Math.PI * t / .054)
        : Math.exp(-5 * release / duration) * Math.cos(release * (42 + i * .48));
      const y = axle + (radius + 9) * Math.sin(contact) + push * strikes[i] * (options.calm ? 6 : 15);
      blade(c,i,y);
      // The pluck glow fades out over .3 s on a squared curve: soft, never a blink.
      if (t < .3) {
        const fade = 1 - t / .3;
        c.save(); c.globalAlpha = strikes[i] * fade * fade * (options.calm ? .3 : 1);
        glow(c,x,y,20,23,"#fff6cd "+accent+"90 #0000");
        glow(c,x,y,2,25,"#fff8c7 #ffac4140 #0000");
        glow(c, x, y, 9, 9, "#fff #ffdf90 #0000"); c.restore();
      }
    }
    // A warm lamp over the comb and barrel follows the section loudness. It
    // swells and fades over seconds, so it shows the music's level without flashing.
    if (reeds.swell > .01) {
      c.save(); c.globalCompositeOperation = "lighter";
      c.globalAlpha = Math.min(1, reeds.swell * 1.2) * (options.calm ? .3 : .62);
      glow(c,536,352,380,64,"#ffcf8a70 #ff9a4030 #0000");
      glow(c,536,302,350,16,"#fff1cc80 "+accent+"30 #0000");
      glow(c,536,236,360,40,"#ffd9952e #ffad5212 #0000");
      c.restore();
    }
    gears(c, phase);
    // Two counterweights orbit the vertical spindle at different depths.
    const angle = phase * 5, x = Math.cos(angle)*49, z = Math.sin(angle);
    const reach = Math.hypot(x,z*9);
    const near = z >= 0 ? 1 : -1;
    // Paint the rear arm behind the post and the front arm over it.
    for (const sign of [-near,near]) {
      const perspective = 1 / (1 - sign*z*49/2350);
      c.save(); c.translate(1022,192); c.rotate(Math.atan2(sign*z*9,sign*x));
      box(c,0,-2,reach*perspective,5,2,shaft);
      c.restore();
      const r = 14*perspective;
      c.drawImage(ball.canvas,1022+sign*x*perspective-r,192+sign*z*9*perspective-r,2*r,2*r);
      if (sign!==near) box(c,1017,181,10,21,0,spindle);
    }
    c.drawImage(front.canvas, 0, 0, 1200, 660);
  };
}
