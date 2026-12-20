import { box, brass, clearLidBacking, clearLidLights, deck, fastener, glow, grad, grain, nameplate, oval, pin, texture, trim, type Paint } from "./materials";
import { bearing, pitch, ruby, sapphire, springAxis, train } from "./boxDrive";
import { barrel, trackX } from "./motion";

const focal = 3700;
const brassEdge="#271c13 #a0805c #efe2cc #6d5239 #221b19 #ad8f6b #392e24";
const enamel="#08090b #212325 #141519 #0c0d0f #1c1e21 #07080a";
// Turned shafts take a strip reflection. Milled parts reflect the same
// light across a broad brushed face, with highlights confined to bevels.
const turned="#171517 #735238 #a07e53 #f1dcb8 #806142 #43301e #1e1815 #524436 #201d1b";
const steel="#171618 #7a7571 #e1dbcf #878684 #4c4b50 #1f1f22 #524e48 #231e1c";
const patina="#2d2117 #a1815c #805f40 #533e2b #614d39 #241e18";

function rod(c: Paint, x: number, y: number, w: number, h: number, color=turned) {
  const r=Math.min(2,w*.2,h*.22);
  box(c,x,y,w,h,r,grad(c,x,y,0,h,color),"#100d0aab",.75);
  c.save(); c.clip();
  c.fillStyle=grad(c,x,y,w,0,"#10080142 #fff3cf11 #0000 #10090117 #13090467");
  c.fillRect(x,y,w,h); c.restore();
  box(c,x+1,y+.6,w-2,.7,.3,grad(c,x,y,w,0,"#725739 #e4ceab #806546"));
}

function block(c: Paint, x: number, y: number, w: number, h: number, finishes?: ImageBitmap) {
  box(c,x,y,w,h,3,grad(c,x,y,w,h,enamel),"#0a0604",2);
  texture(c,finishes,"graphite",x,y,w,h,.3);
  box(c,x,y,w,2,1,grad(c,x,y,w,0,brassEdge));
}

function machined(c: Paint, x: number, y: number, w: number, h: number, metals?: ImageBitmap) {
  const bevel=Math.min(3,h*.24);
  box(c,x,y,w,h,1.8,grad(c,x,y,w,h*.25,patina),"#130e0aba",.8);
  texture(c,metals,"champagne",x,y,w,h,.46,"soft-light");
  c.save(); c.clip();
  c.fillStyle=grad(c,x,y,0,h,"#fff1ca22 #eec37d0c #0c05001e #100a0459");
  c.fillRect(x,y,w,h);
  c.fillStyle=grad(c,x,y,w,0,"#5a3c21 #edd4a4 #c49253 #866036");
  c.fillRect(x,y,w,bevel);
  c.fillStyle=grad(c,x,y,w,0,"#342215 #76532d #452e16 #221405");
  c.fillRect(x,y+h-bevel,w,bevel);
  c.fillStyle="#ffdfa08c"; c.fillRect(x+.4,y+bevel,.8,h-2*bevel);
  c.fillStyle="#24160899"; c.fillRect(x+w-1.6,y+bevel,1.6,h-2*bevel);
  c.restore();
}

function pivot(c: Paint, x:number, y:number, r:number, finishes?:ImageBitmap) {
  glow(c,x+1.3,y+2,r*1.65,r*1.65,"#080505eb #100903ad #0000");
  oval(c,x,y,r+1.7,r+1.7,grad(c,x,y-r,0,2*r,"#241708 #100c08 #b28b58"));
  fastener(c,x,y,r,finishes);
  oval(c,x,y,r,r,"#3a211139");
}

function sleeve(c: Paint,x: number,finishes?: ImageBitmap, metals?: ImageBitmap) {
  block(c,x-32,358,64,44,finishes);
  machined(c,x-33,364,66,10,metals);
  glow(c,x+1,374,37,8,"#080504e6 #100a039f #0000");
  for(const s of [-1,1]){
    const a=x+s*43;
    rod(c,a-7,314,14,51);
    rod(c,a-s*6-1.5,317,3,45,steel);
    glow(c,a-s*7,341,6,22,"#0a060492 #1a0e053c #0000");
  }
  // Split bearing block. The upper crown and darker lower half meet
  // around the axle, with a recessed slotted fastener on the face.
  box(c,x-29,304,58,62,4,grad(c,x-28,305,56,10,patina),"#20150da8",1);
  texture(c,metals,"champagne",x-29,304,58,62,.55,"soft-light");
  c.save(); c.clip();
  c.fillStyle=grad(c,x,304,1.6,62,"#120800a3 #ffe0a135 #fff3c24d #f0c18017 #33140024 #21110061 #130907a6");
  c.fillRect(x-29,304,58,62);
  c.fillStyle=grad(c,x-29,0,58,0,"#241403b0 #fff1bf19 #0000 #160b0344 #1008029a");
  c.fillRect(x-29,304,58,62);
  c.restore();
  box(c,x-27,305,54,1.3,.5,grad(c,x-27,0,54,0,brassEdge));
  box(c,x-27,306.3,54,1,.5,grad(c,x-27,0,54,0,patina));
  for(const side of [-1,1]){
    const p=x+side*27;
    box(c,p-1,308,2,54,1,grad(c,0,308,0,54,side<0 ? turned : patina));
  }
  box(c,x-28,353,56,1.6,.4,"#180f099c");
  box(c,x-27,354.6,54,.85,.4,"#f5d49a58");
  pivot(c,x,341,7.1,finishes);
}

function column(c: Paint, x: number, metals?: ImageBitmap) {
  const reflection=grad(c,x,0,12,0,"#27190e #674320 #dbb57b #b48a52 #805632 #422a17 #2e1c0c #96734b #352011");
  box(c,x,395,12,179,1,reflection);
  texture(c,metals,"champagne",x,395,12,179,.22,"soft-light");
  c.save(); c.clip();
  c.fillStyle=grad(c,x,395,0,181,"#100804e6 #170d043b #fff3c111 #10070110 #180d0550 #110903d1");
  c.fillRect(x,395,12,181);
  c.restore();
  for (const y of [402,414,552,564]){
    glow(c,x+6,y+7,11,6,"#0e0803d1 #0000");
    box(c,x-3,y,18,7,1.5,grad(c,x-3,0,18,0,patina));
    box(c,x-2,y,16,1.2,.5,grad(c,x-2,0,16,0,brassEdge));
    box(c,x-2,y+5,16,2,.6,"#29180db5");
  }
}

// In this fixed front view only the near half of each turned ring is
// visible. Its centre line bows away from the middle of the barrel.
// A complete ellipse would also show the far lip over the front surface.
function drumCollar(c: Paint, side: number) {
  const {y,radius}=barrel;
  const centre=(trackX(0)+trackX(barrel.tracks-1))/2;
  const shoulder=(trackX(barrel.tracks-1)-trackX(0))/2+11;
  c.save(); c.translate(centre+side*shoulder,y); c.scale(side,1);
  // Local +X points towards the bearing on either end. The camera distance
  // matches the feet below. Adjacent bevels share the same edge projection.
  const arc=(x:number, rise:number, reverse=false)=>{
    const r=radius+rise;
    const half=Math.PI/2;
    c.ellipse(x,0,(shoulder+x)*r/focal,r,0,reverse?half:-half,reverse?-half:half,reverse);
  };
  const band=(a:number,b:number,ra:number,rb:number,fill:CanvasGradient|string)=>{
    c.beginPath(); arc(a,ra); arc(b,rb,true); c.closePath();
    c.fillStyle=fill; c.fill();
  };
  const edge=grad(c,0,-radius,0,2*radius,"#7d6041 #f8eacd #a88765 #ffebca #71502e #c3955d #422f21 #0e0d0e");
  const recess=grad(c,0,-radius,0,2*radius,"#422619 #291604 #936636 #311b0a #110802 #291408");
  const polish=c.createLinearGradient(0,-radius,0,radius);
  for(const [stop,color] of [
    [0,"#91602e"],[.023,"#ead2ad"],[.058,"#67330d"],[.108,"#d1ac7b"],
    [.21,"#593619"],[.31,"#87552a"],[.385,"#d8b98c"],[.42,"#fff2d5"],
    [.48,"#9e7349"],[.57,"#744018"],[.65,"#281508"],[.71,"#b08b57"],
    [.78,"#56331a"],[.89,"#1a0f09"],[.98,"#89542c"],[1,"#241205"]
  ] as const) polish.addColorStop(stop,color);
  band(-3,0,0,0,"#2d140733");
  band(0,26,0,0,recess);
  // Three raised lands, each with a bright chamfer and a recessed seam.
  for(const [x,w,h] of [[0,5,1.2],[6,9,2.6],[16,9,2]]) {
    band(x,x+1.5,0,h,edge);
    band(x+1.4,x+w-1,h,h,polish);
    band(x+w-1.1,x+w,h,0,"#4b240db0");
    band(x+w,x+w+1,0,0,recess);
  }
  c.restore();
}

function drum(c: Paint, finishes?: ImageBitmap, metals?: ImageBitmap) {
  // One broad key and a narrower reflected strip on clean champagne brass.
  const light=c.createLinearGradient(0,230,0,450);
  for(const [at,tint] of [
    [0,"#452f1c"],[.014,"#c6aa81"],[.022,"#f3e4c9"],[.043,"#735032"],
    [.07,"#886138"],[.102,"#d3b486"],[.118,"#e5cba2"],[.154,"#aa8454"],
    [.214,"#815934"],[.255,"#805732"],[.307,"#a27747"],[.354,"#cda981"],
    [.39,"#f8e9cf"],[.425,"#d6b98e"],[.46,"#b58c60"],[.495,"#bfa079"],
    [.555,"#936a40"],[.63,"#674123"],[.676,"#5e3c22"],[.704,"#805932"],
    [.727,"#b98e5c"],[.749,"#895e36"],[.804,"#5a3c21"],[.90,"#342214"],[1,"#150f0a"]
  ] as const)light.addColorStop(at,tint);
  box(c,422,barrel.y-barrel.radius,763,2*barrel.radius,0,light);
  c.save(); c.clip();
  // Use only the fine brushing from the atlas. Its baked reflections must
  // not add a second set of bands or false highlights near the comb.
  if (metals) {
    c.save(); c.globalAlpha=.22; c.imageSmoothingQuality="high";
    c.globalCompositeOperation="soft-light";
    c.drawImage(metals,24,18,1488,185,414,230,777,220);
    c.restore();
  } else if(finishes){
    c.save(); c.translate(420,450); c.rotate(-Math.PI/2);
    c.globalCompositeOperation="soft-light"; c.globalAlpha=.16;
    for(let i=0;i<5;i++)c.drawImage(finishes,50+282*i,265,268,230,0,155*i,220,155);
    c.restore();
  }
  c.fillStyle=grad(c,422,230,763,0,"#26150674 #57270614 #fff2d008 #6438090c #4321061c #3318084e #dba66608 #33190362");
  c.fillRect(414,230,777,220);
  // Short hairlines along the turned surface, cached with the drum.
  c.save(); c.translate(422,450); c.rotate(-Math.PI/2);
  c.beginPath(); c.rect(0,0,220,763);
  grain(c,0,0,220,763,.048);
  c.restore();
  glow(c,642,315,286,55,"#fff3db32 #ffe4bd10 #0000");
  glow(c,614,315,208,8,"#fffbe08a #fff2dc38 #0000");
  glow(c,1092,309,117,62,"#ffedd924 #ffe6c10c #0000");
  c.restore();
  for(const side of [-1,1]) drumCollar(c,side);
}

function diamond(c: Paint,x:number,y:number,r:number) {
  c.save();c.translate(x,y);c.rotate(Math.PI/4);
  box(c,-r,-r,2*r,2*r,1,grad(c,-r,-r,r*2,r*2,r<10?patina:enamel),grad(c,-r,-r,r*2,r*2,r<10?turned:brassEdge),r<10 ? .8 : 1.5);
  c.restore();
}

function frame(c:Paint, finishes?: ImageBitmap, metals?:ImageBitmap) {
  for(const [x,y,w] of [[319,629,239],[816,645,906],[1240,616,134],[1478,623,219]]){
    glow(c,x,y,w*.75,26,"#030303 #080402ea #12090200");
    glow(c,x,y+2,w*.64,10,"#020101 #070401e8 #08030100");
  }
  glow(c,319,390,60,21,"#040302e2 #0000");
  block(c,279,575,84,58,finishes);
  block(c,1189,577,96,42,finishes); machined(c,1193,574,88,10,metals);
  block(c,1223,385,30,190,finishes);
  for(const x of [1209,1252])column(c,x,metals);
  glow(c,1235,404,44,20,"#080401ab #0000");
  glow(c,1237,584,47,7,"#090604aa #0000");
  for(let i=0;i<5;i++)diamond(c,1237,450+i*22,4.6);
  ruby(c,1237,421,10);
  // The spring barrel returns through the left cheek. Keep the split
  // bearings stationary, with the transmission behind the front plate.
  block(c,309,343,33,120,finishes);
  for(const x of [313,328])box(c,x,360,6,37,2,grad(c,x,0,6,0,brass));
  // Separate exposed lengths share the same horizontal cylinder reflection.
  rod(c,291,326,136,32,steel);
  rod(c,1183,326,146,32,steel);
  for(const x of [360,1235])sleeve(c,x,finishes,metals);
  rod(c,1285,319,10,44);
  rod(c,1295,322,8,37,steel);
  block(c,train.lower.x-32,591,64,51,finishes);
  block(c,1541,585,66,41,finishes);
  block(c,1558,253,29,334,finishes);
  for(const x of [1560,1579])box(c,x,265,5,321,1,grad(c,x,0,5,0,brass));
  for(const y of [274,570])rod(c,1552,y,42,11);
  // A skeleton bridge around the two depth planes. A dark gap is left
  // between the pillars, so the exposed pinion reads against the glass.
  for(const path of [
    [[1435,616],[1435,541],[1389,361],[1389,242],[1474,240],[1532,239],[1572,264],[1572,286],[1494,413],[1435,542]],
    [[1389,240],[1348,248],[1315,287],[1306,349],[1316,401],[1346,441],[1398,465]],
    [[1389,361],[1494,413]]
  ]){
    c.beginPath();for(const [x,y]of path)c.lineTo(x,y);
    c.lineJoin="round";c.lineCap="round";
    c.lineWidth=23;c.strokeStyle="#140b05";c.stroke();
    c.lineWidth=20;c.strokeStyle=grad(c,1310,275,268,152,brassEdge);c.stroke();
    c.lineWidth=16;c.strokeStyle=grad(c,1310,275,268,152,enamel);c.stroke();
  }
  for(const g of [train.middle,train.lower,train.idle]){
    const r=pitch(g);
    oval(c,g.x,g.y,r*.84,r*.84,"#1e1710");
    const turns=g===train.lower ? 5 : 2;
    c.beginPath();
    for(let j=0;j<=turns*54;j++){
      const a=j*Math.PI/27, d=r*(.25+.46*j/(turns*54));
      c.lineTo(g.x+d*Math.cos(a),g.y+d*Math.sin(a));
    }
    c.strokeStyle=grad(c,g.x-35,g.y-43,65,85,brassEdge);c.lineWidth=2.1;c.stroke();
  }
  for(const g of Object.values(train))glow(c,g.x,g.y+6,pitch(g)*1.22,pitch(g)*1.25,"#070503 #0805037a #06040373 #0000");
  bearing(c,1572,261,15);bearing(c,1572,286,15);pin(c,1573,558,8);
  oval(c,springAxis.x,springAxis.y,108,108,grad(c,208,382,204,206,brassEdge));
  oval(c,springAxis.x,springAxis.y,103,103,"#110f0d");
  oval(c,springAxis.x,springAxis.y,99,99,grad(c,319,400,0,199,enamel));
  for(const x of [237,401]){
    glow(c,x+1,639,49,11,"#050302 #0c0806de #0000");
    machined(c,x-21,609,42,30,metals);
    oval(c,x,612,12,12,grad(c,x-9,601,16,22,patina));
    glow(c,x,612,18,16,"#1c10079c #0000");
  }
}

function rail(c: Paint, finishes?: ImageBitmap, metals?: ImageBitmap) {
  block(c,428,505,771,142,finishes);
  box(c,428,530,771,117,2,grad(c,0,530,0,117,"#050405d9 #0a0c101a #11151a25 #05050885"));
  box(c,426,506,774,25,2,grad(c,426,0,774,0,"#4a3521 #af8a60 #88694a #dfbc8c #60442b #2d2016 #7e6348 #3e2e20"),"#3e210e",2);
  texture(c,metals ?? finishes,"champagne",426,506,774,25,metals ? .39 : .25);
  box(c,426,506,774,25,2,grad(c,426,506,0,25,"#24191191 #ffe4be0c #21130831 #120e0bad"));
  for(const y of [506,528,543,584,624])box(c,440,y,747,1.7,.3,grad(c,441,y,747,0,brassEdge));
  for(let i=0;i<8;i++){
    const x=477+i*96.6;
    fastener(c,472+i*98,518,7.6,finishes);
    diamond(c,x,585,22.5);bearing(c,x,585,12.6);
  }
  for(const side of [-1,1]){
    c.beginPath();c.moveTo(319,535);c.quadraticCurveTo(319+33*side,572,319+61*side,579);
    c.lineTo(319+79*side,559);c.moveTo(319+102*side,497);
    c.lineTo(319+109*side,558);c.lineTo(319+side*82,613);
    c.lineJoin="round";
    c.lineWidth=15;c.strokeStyle="#110d09bf";c.stroke();
    c.lineWidth=13;c.strokeStyle=grad(c,0,493,0,120,"#7a6447 #c3a275 #594025 #927244 #513616");c.stroke();
    c.lineWidth=11;c.strokeStyle=grad(c,0,493,0,120,"#161410 #47423c #282623 #211e1d #3b3731 #191713");c.stroke();
    pivot(c,319+102*side,497,6,finishes);pivot(c,319+side*82,613,7.5,finishes);
  }
  sapphire(c,springAxis.x,springAxis.y,32);
  bearing(c,319,533,12);
}

// Local camera for the pedestal. In design units, z increases towards the
// viewer. Both mounts share the same eye, ground plane and focal length.
function isolator(c: Paint, x: number, metals?: ImageBitmap) {
  const eye = 392, centre = 885, floor = 816;
  const side = x - centre;
  const normal = Math.atan2(-side, focal);
  const distance = Math.hypot(side, focal);
  const project = (radius: number, y: number, angle: number) => {
    const a = angle + normal;
    const scale = focal / (focal - radius * Math.cos(a));
    return [centre + (side + radius * Math.sin(a)) * scale, eye + (y - eye) * scale] as const;
  };
  function arc(radius: number, y: number, reverse = false) {
    const limit = Math.acos(radius / distance);
    for (let i = 0; i <= 48; i++) {
      const t = (i / 24 - 1) * limit;
      c.lineTo(...project(radius, y, reverse ? -t : t));
    }
  }
  function band(radius: number, top: number, bottom: number, colors: string) {
    const limit = Math.acos(radius / distance);
    const left = project(radius, top, -limit)[0], right = project(radius, top, limit)[0];
    c.beginPath(); arc(radius, top); arc(radius, bottom, true); c.closePath();
    c.fillStyle = grad(c, left, top, right - left, (bottom - top) * .11, colors);
    c.fill();
  }

  // Two soft strip lights reflected towards the viewer on the floor.
  glow(c,x,floor+18,124,49,"#cb975a54 #c58a422b #0000");
  for (const [dx,w] of [[-29,32],[30,27]]) {
    glow(c,x+dx,floor+21,w,39,"#f8cd915c #dea3642c #0000");
    glow(c,x+dx,floor+17,w*.48,17,"#fff1c544 #ffe7c00f #0000");
  }
  glow(c,x+6,floor,151,22,"#000 #000e #0007 #0000");
  glow(c,x,floor+4,81,12,"#000 #000 #000d #0000");

  band(57,801,floor,"#050506 #181615 #363537 #121212 #09090a #161515 #2a2724 #100e0e #030303");
  band(57,floor-2,floor,"#060507 #161515 #090909 #030303 #070604");
  band(59,797,807,"#26170c #946731 #f1ca84 #47331d #26190b #c69652 #39230d");
  band(60,770,804.8,"#1d1208 #774e28 #a57e50 #d5b591 #f5e6ca #cfb088 #a07c50 #6f5333 #553e26 #765432 #a07a4b #dbbf98 #e1caa2 #a07642 #4a311b #261709");
  texture(c,metals,"champagne",x-62,776,124,40,.36,"soft-light");
  c.save(); c.clip();
  c.fillStyle = grad(c,0,783,0,29,"#060403e5 #1e10076b #24180816 #fff3ca09 #fff0bf24");
  c.fillRect(x-65,780,130,35);
  // Lathe marks are arcs on the cylinder. They are cached with the frame.
  for (let i = 0; i < 42; i++) {
    c.beginPath(); arc(60,783+i*.52);
    c.lineWidth=.26 + .21 * Math.sin(i*12.2)**2;
    c.strokeStyle=i%3===0 ? "#2e1a0a35" : "#fff4db26"; c.stroke();
  }
  c.restore();
  band(60,803.5,805,"#78552e #f6d899 #fff5ca #896029 #4c3117 #b08142 #f5dfb2 #5e3a19");
  band(59,805,806,"#382514 #795630 #180e08 #2c1807 #170c07");
}

function plinth(c: Paint, finishes?: ImageBitmap, metals?: ImageBitmap) {
  glow(c,884,801,876,70,"#000 #000e #000a #0000");
  glow(c,884,841,782,45,"#d6ab7333 #af87511b #0000");
  glow(c,884,798,861,32,"#000 #000 #000e #0000");
  for(const x of [194,1576]) isolator(c,x,metals);

  deck(c,68,538,1637,155,134,grad(c,0,538,0,155,"#130c07 #462618 #73432a #321b0f"),"#100907");
  if (finishes) texture(c,finishes,"walnut",68,538,1637,155,.78);
  else grain(c,68,538,1637,155);
  c.save(); c.clip();
  c.fillStyle=grad(c,0,538,0,151,"#070609e6 #140f1088 #24161035 #09080b89");
  c.fillRect(68,538,1637,155);
  for (const x of [234,398,1207,1267,1431,1576]) {
    glow(c,x,653,52,44,"#e49a533d #ffae5a12 #0000");
    glow(c,x,651,14,33,"#ffde9557 #efa75612 #0000");
  }
  c.restore();

  box(c,61,686,1646,100,4,grad(c,61,686,1646,0,
    "#080808 #343334 #242426 #111112 #0d0c0c #252425 #131313 #09090a #0c0b0b"),"#080706",1.5);
  if (metals) {
    c.save(); c.clip(); c.globalAlpha=.59; c.imageSmoothingQuality="high";
    c.drawImage(metals,8,780,1520,228,61,686,1646,100);
    c.restore();
  } else {
    texture(c,finishes,"graphite",61,686,1646,100,.51);
    grain(c,61,686,1646,100,.052);
  }
  box(c,61,687,1646,98,3,grad(c,61,0,1646,0,
    "#05070b9e #13171b38 #0305075e #08090c55 #04050988 #14191d4c #0a0b1090 #050609a0"));
  box(c,61,687,1646,98,3,grad(c,0,687,0,98,"#d9e3f00d #0003 #0003 #0002 #0005"));
  glow(c,372,697,317,10,"#d2b49413 #0000");
  for(const x of [62,1701]) box(c,x,688,5,95,2,grad(c,x,0,5,0,"#191717 #cbc2b0 #585454 #0b0a09"));
  trim(c,64,681,1640,1.57);
  box(c,64,687,1640,2,1,grad(c,64,0,1640,0,"#e1bb83 #fff2d9 #cba368 #715337 #4e3923 #fff1d4 #e2b875"));
  box(c,63,782,1642,2,1,grad(c,63,0,1642,0,"#88817855 #0005 #342d29 #0009 #7a6c5a66"));
}

export function enclosure(back:Paint, front:Paint, accent:string, logo?:ImageBitmap, finishes?:ImageBitmap, kit?:ImageBitmap, metals?:ImageBitmap){
  for(const c of [back,front]) {
    c.save();
    c.translate(84,81); c.scale(1600/1098,594/379); c.translate(-51,-91);
  }
  // Let the selected skin show through. Keep colour on the rim and on
  // individual strikes, away from the broad face of the cover.
  back.globalAlpha=.24;
  clearLidBacking(back,"#6b6259");
  back.globalAlpha=1;
  back.beginPath(); back.roundRect(56,95,1088,373,[{x:111,y:137},{x:111,y:137},6,6]);
  back.clip();
  glow(back,600,266,562,261,"#15131045 #1817162b #14141400");
  glow(back,427,238,373,185,"#ffd1932c #edb77410 #0000");
  glow(back,956,231,205,212,"#96bbd61f #7089a00b #0000");
  if(kit){
    // Use the kit for refracted edges only. Its baked softbox is in a
    // different position and would double the shoulder reflection.
    front.save(); front.beginPath();
    front.rect(39,76,1125,407);
    front.roundRect(67,106,1066,352,[{x:104,y:116},{x:104,y:116},5,5]);
    front.clip("evenodd"); front.globalAlpha=.13;
    front.drawImage(kit,0,0,2150,593,43,79,1114,399);
    front.restore();
  }
  front.save();front.globalAlpha=.19;clearLidLights(front,accent);front.restore();
  back.restore();front.restore();
  for(const d of [1,5,11,15]){
    front.beginPath();front.roundRect(84+d,80+d,1600-2*d,595-d,[184-d,184-d,7,7]);
    front.strokeStyle=grad(front,86,78,0,608,d===5 ? "#060805db #0e151fcc #0009 #08101cc2 #020101ca" : "#ced6dba6 #fff6e38f #e5d8be49 #bccee565 #ffd59973");
    front.lineWidth=d===5?2.7:d===1?1.85:1.18;front.stroke();
  }
  // Short catches on the rolled rim, clear between the two light sources.
  glow(front,443,85,287,15,"#ffdea761 #ffc47f1f #0000");
  glow(front,443,85,136,3,"#fff5deb0 #ffda8c26 #0000");
  glow(front,1417,84,194,8,"#d8e9ff46 #a7b9da1e #0000");
  // A softbox reflection only on the upper left shoulder of the glass.
  for (let d=-4; d<=4; d++) {
    front.save(); front.beginPath();
    front.moveTo(122-d,232+d);
    front.bezierCurveTo(140-d,153,187,111-d,270,112-d);
    front.lineTo(342+d,113-d); front.lineTo(238+d,226+d); front.closePath(); front.clip();
    glow(front,188,171,157,104,"#fff6df0c #f9f1de08 #f9f9ff02 #0000");
    front.restore();
  }
  for(const x of [94,1674]) {
    glow(front,x,410,8,218,"#efeeef5d #aba6a420 #0000");
    glow(front,x,656,5,20,"#fff5dca9 #e9dbc13b #0000");
  }
  plinth(back,finishes,metals);
  for(const x of [122,1651]){
    oval(back,x,736,13.4,13.4,"#060404");
    oval(back,x,736,12,12,grad(back,x-9,724,20,26,brassEdge));
    box(back,x-11,734.8,22,2.5,.6,"#1b0e07");
  }
  back.save();back.translate(885,734);back.scale(1.12,1.12);back.translate(-600,0);
  nameplate(back,"MB-05",0,logo,1164);back.restore();
  frame(back,finishes,metals);drum(back,finishes,metals);
  glow(back,812,459,425,61,"#040201 #080502da #090504aa #0000");
  box(back,437,445,748,67,2,grad(back,0,445,0,66,"#19110c #100906 #080605 #302118"));
  rail(front,finishes,metals);
}
