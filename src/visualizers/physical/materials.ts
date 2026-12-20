// physical-*.webp: custom Cycles bakes. Wood maps by Jenelle van Heerden,
// "Walnut Veneer" (CC0) https://polyhaven.com/a/walnut_veneer
// All dimensions are in a 1200 × 660 design space. Static light and grain
// are baked on resize. Only moving parts are painted on playback frames.
export type Paint = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
export type Fill = string | CanvasGradient;
export const brass = "#120d09 #553112 #c79b5e #fff2ce #8b5629 #301c10 #201912 #50371c #ffe4a0 #442612";
export const steel = "#181b21 #5f5f61 #22232a #13151a #303139 #101214 #0e1016 #3f434d #14151c";
export const walnut = "#180e0b #48271d #592e1b #2c130d #1d100e #361b14 #1f100c";
export function layer(scale: number, w = 1200, h = 660) {
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
  const c = canvas.getContext("2d", { willReadFrequently: true }) as Paint;
  c.scale(scale, scale);
  return c;
}
export function ramp(g: CanvasGradient, colors: string) {
  const stops = colors.split(" ");
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
}
export const grad = (c: Paint, x: number, y: number, w: number, h: number, colors: string) =>
  ramp(c.createLinearGradient(x, y, x + w, y + h), colors);
export function box(c: Paint, x: number, y: number, w: number, h: number, r: number, fill: Fill, stroke?: Fill, line = 1) {
  c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = fill; c.fill();
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = line; c.stroke(); }
}
// Match the satin brass of the MS-03 pistons. Apply to opaque metal on
// cached layers only. The color blend preserves the scan's local contrast.
export function satinBrass(c: Paint, x: number, y: number, w: number, h: number, exposure: number) {
  c.save();
  c.globalCompositeOperation = "color";
  c.fillStyle = "#b77f37e8";
  c.fillRect(x, y, w, h);
  c.globalCompositeOperation = "source-over";
  c.globalAlpha = 1 - exposure;
  c.fillStyle = "#09090c";
  c.fillRect(x, y, w, h);
  c.restore();
}

export function oval(c: Paint, x: number, y: number, w: number, h: number, fill: Fill) {
  c.beginPath(); c.ellipse(x, y, w, h, 0, 0, Math.PI * 2); c.fillStyle = fill; c.fill();
}
export function glow(c: Paint, x: number, y: number, w: number, h: number, color: string) {
  c.save(); c.translate(x, y); c.scale(w, h);
  oval(c, 0, 0, 1, 1, ramp(c.createRadialGradient(0, 0, 0, 0, 0, 1), color)); c.restore();
}
export function grain(c: Paint, x: number, y: number, w: number, h: number, alpha = .095) {
  let seed = 321;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  c.save(); c.clip(); c.globalAlpha = alpha;
  for (let i = 0; i < w * h * .16; i++) {
    c.fillStyle = rnd() < .5 ? "#000" : "#ffe2af";
    c.fillRect(x + rnd() * w, y + rnd() * h, 2 + rnd() ** 5 * 66, rnd() * .52);
  }
  c.restore();
}
export function pin(c: Paint, x: number, y: number, r: number, slit = true) {
  oval(c, x, y + 1, r + 1, r + 1, "#0a0706");
  oval(c, x, y, r, r, grad(c, x - r, y - r, r * 2, r * 2, "#271103 #fff3d7 #81431b #311906 #d38b40"));
  if (slit) { c.save(); c.translate(x, y); c.rotate(.65); box(c, -r * .83, -1, r * 1.66, 2, 1, "#170e0b"); c.restore(); }
}
export function foot(c: Paint, x: number, y: number, w: number) {
  glow(c, x, y + 19, w * 1.9, 16, "#000e #0008 #0000");
  box(c, x - w / 2, y, w, 20, 6, grad(c, x - w / 2, y, w, 0, brass));
  box(c, x - w / 2, y + 14, w, 3, 1, "#120c08ce");
  glow(c, x, y + 28, w * .9, 15, "#edaf6c42 #6c411722 #0000");
}
export function deck(c: Paint, x: number, y: number, w: number, h: number, inset: number, fill: Fill, rim: Fill, r = 14) {
  const a = x + inset, b = x + w - inset;
  c.beginPath(); c.moveTo(a + r, y); c.lineTo(b - r, y); c.quadraticCurveTo(b, y, b + r * .45, y + r * .6);
  c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w + 3, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h); c.quadraticCurveTo(x - 3, y + h, x, y + h - r);
  c.lineTo(a - r * .45, y + r * .6); c.quadraticCurveTo(a, y, a + r, y);
  c.fillStyle = fill; c.fill(); c.strokeStyle = rim; c.lineWidth = 2; c.stroke();
}

// Local studio lighting, painted only into cached device layers.
export function stage(c: Paint, accent: string, floor: number) {
  glow(c,478,257,576,337,"#cd996121 #c689510b #0000");
  glow(c,895,325,332,292,accent+"13 "+accent+"08 #0000");
  glow(c,600,floor,600,52,"#000f #000c #0000");
  glow(c,340,floor+4,322,53,"#fbb55d37 #d78b390a #0000");
  glow(c,910,floor+6,236,38,accent+"24 "+accent+"06 #0000");
}
export function glint(c: Paint,x:number,y:number,w:number,power=1) {
  c.save(); c.globalAlpha*=power;
  glow(c,x,y,w,w*.068,"#fffdee #ffc7816a #f9973800");
  glow(c,x,y,w*.34,w*.31,"#fffde9cf #ffbb692a #0000");
  glow(c,x,y,w*.05,w*.144,"#fff #ffdebbae #0000");
  c.restore();
}
export function trim(c: Paint,x:number,y:number,w:number,scale=1) {
  const strip=grad(c,x,y,w,0,"#371d0c #ba7d37 #fff1ba #93602b #69411b #351e0f #ad753d #f9d494 #352113");
  box(c,x,y,w,5*scale,2*scale,"#070607");
  box(c,x,y,w,2.2*scale,scale,strip);
  box(c,x,y+3.4*scale,w,.45*scale,.2,"#ffffff6b");
}
// Engraved monoline numerals keep their shape on worker canvases without system fonts.
const glyphs: Record<string, number[][]> = {
  C: [[8,1,7,0,2,0,0,2,0,9,2,11,7,11,8,10]],
  Y: [[0,0,4,6,8,0],[4,6,4,11]],
  M: [[0,11,0,0,4,7,8,0,8,11]],
  S: [[8,0,2,0,0,2,0,4,2,5.5,6,5.5,8,7,8,9,6,11,0,11]],
  V: [[0,0,4,11,8,0]],
  B: [[0,0,6,0,8,2,8,4,6,5.5,0,5.5,6,5.5,8,7,8,9,6,11,0,11,0,0]],
  F: [[0,11,0,0,8,0],[0,5.5,6,5.5]],
  "-": [[1.5,5.5,6.5,5.5]],
  0: [[2,0,6,0,8,2,8,9,6,11,2,11,0,9,0,2,2,0]],
  1: [[1,3,4,0,4,11],[1,11,7,11]],
  2: [[0,2,2,0,6,0,8,2,8,4,0,11,8,11]],
  3: [[0,0,8,0,3,5,6,5,8,7,8,9,6,11,0,11]],
  4: [[6,11,6,0,0,8,8,8]],
  5: [[8,0,0,0,0,5,6,5,8,7,8,9,6,11,0,11]]
};
export function nameplate(c: Paint, code: string, y: number, logo?: ImageBitmap, modelX = 1032) {
  c.save();
  c.translate(modelX - 30, y - 5.5);
  c.beginPath();
  for (let i = 0; i < code.length; i++) {
    for (const path of glyphs[code[i]] ?? []) {
      c.moveTo(i * 13 + path[0], path[1]);
      for (let j = 2; j < path.length; j += 2) c.lineTo(i * 13 + path[j], path[j + 1]);
    }
  }
  c.lineJoin = "round"; c.lineWidth = 1.35;
  c.shadowColor = "#000"; c.shadowOffsetY = 1;
  c.strokeStyle = grad(c,0,0,0,11,"#f2d6a4 #c9ac81 #a38864");
  c.stroke();
  c.restore();

  // The VU meters already carry the lockup between the two dials.
  if (!logo || code === "SV-04") return;
  const w = 196, h = w * logo.height / logo.width;
  const stamp = layer(4, w, h);
  stamp.imageSmoothingQuality = "high";
  stamp.drawImage(logo, 0, 0, w, h);
  stamp.globalCompositeOperation = "source-in";
  stamp.fillStyle = grad(stamp,0,0,0,h,"#ac7540 #ffe4ac #fff2cf #e4bd84 #926038");
  stamp.fillRect(0, 0, w, h);
  c.save();
  c.shadowColor = "#000"; c.shadowOffsetY = 1.5;
  c.drawImage(stamp.canvas, 600 - w / 2, y - h / 2, w, h);
  c.restore();
}

// The left 1536 x 1024 of physical-finishes.webp contains four generated
// macro material scans. Sample inside each strip to exclude seams and preserve
// the scale of the brush marks on narrow pieces. All draws are on cached layers.
type Finish = "graphite" | "champagne" | "walnut" | "ceramic";
const strip = { graphite: 0, champagne: 1, walnut: 2, ceramic: 3 };
export function texture(c: Paint, atlas: ImageBitmap | undefined, material: Finish,
  x: number, y: number, w: number, h: number, alpha: number, blend: GlobalCompositeOperation = "source-over") {
  if (!atlas) return;
  const sw = Math.min(1512, Math.max(256, w * 1.7));
  const sh = Math.min(230, Math.max(48, h * 1.85));
  c.save(); c.clip();
  c.imageSmoothingQuality = "high";
  c.globalAlpha *= alpha;
  c.globalCompositeOperation = blend;
  c.drawImage(atlas, 768 - sw / 2, 256 * strip[material] + 128 - sh / 2, sw, sh, x, y, w, h);
  c.restore();
}

// The right-hand tile is an orthographic scan of a turned brass cap.
export function fastener(c: Paint, x: number, y: number, r: number, atlas?: ImageBitmap) {
  if (!atlas) { pin(c,x,y,r); return; }
  oval(c,x,y+.8,r+1.4,r+1.4,"#060505");
  oval(c,x,y,r+.45,r+.45,"#9e7e4d");
  c.save(); c.clip(); c.imageSmoothingQuality = "high";
  c.drawImage(atlas,1543,7,491,498,x-r,y-r,r*2,r*2);
  c.restore();
}

// Neutral smoked glass lets the surrounding theme show through. Densest at
// the bottom where the metal bed casts its shadow, clear at eye level.
export const lidStops = "#24222025 #2925200c #271e1840 #110d0acc";

// MB-05 and VT-06 share a clear cover. Map the 1098 × 379 rim at (51,91)
// to the instrument's deck, keeping the rear tint separate from reflections.
export function clearLidBacking(c: Paint, accent: string) {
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
}

export function clearLidLights(front: Paint, accent: string) {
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
}

// Both passes meet the flat deck. Rounding the lower corners exposes a
// crescent of the background between the tinted pane and its vertical rim.
function lidPath(c: Paint, top: number, base: number, inset = 0) {
  const r = 88 - inset;
  c.beginPath();
  c.roundRect(48 + inset, top + inset, 1104 - 2 * inset, base - top - inset, [r, r, 0, 0]);
}

// Cabinet coordinates are shared by the Canvas and GL compositors.
// Paint once on resize. Leave the centre of the cover optically clear.
export function cabinet(c: Paint, code: string, top: number, accent: string, lid = 104, logo?: ImageBitmap, finishes?: ImageBitmap) {
  stage(c, accent, 555);
  for (const x of [152, 1048]) {
    glow(c, x, 590, 96, 58, "#ffba602d #efae4a11 #0000");
    foot(c, x, 542, 98);
  }
  if (code !== "CY-02") {
    c.save();
    lidPath(c, lid, top);
    c.clip();
    c.fillStyle = grad(c, 0, lid, 0, top-lid, lidStops);
    c.fillRect(48, lid, 1104, top-lid);
    glow(c, 594, top - 76, code === "FF-01" ? 348 : 620, top - lid - 45, "#efc18dba #c48a5158 #72472922 #0000");
    glow(c, 634, top - 70, 302, 112, "#ffe1a750 #f8ad651b #0000");
    c.restore();
  }
  deck(c, 38, top - 42, 1124, 57, 42, grad(c,0,top-42,0,56,"#161416 #302419 #0e0d0e #030405"),"#211e1b");
  texture(c,finishes,"walnut",38,top-42,1124,57,.48);
  box(c, 34, top, 1132, 548-top, 12, grad(c,34,0,1132,0,"#09090c #403b38 #16151a #242226 #332f2c #16171d #0c0c0e #1e1e23 #0c0b0e"), "#0a0806", 3);
  if (finishes) {
    texture(c,finishes,"graphite",34,top,1132,548-top,.73);
    box(c,34,top,1132,548-top,12,grad(c,34,0,1132,0,"#0305089a #1621314a #090b0e78 #1e1c1a51 #050710a3 #15171970 #00030a8f"));
    box(c,36,top+4,1128,10,2,"#26180c");
    texture(c,finishes,"walnut",36,top+4,1128,10,.8);
    box(c,36,top+13,1128,2,1,"#040508da");
    box(c,38,top+15,1124,.8,.4,"#fff0bc5e");
  } else grain(c, 34, top, 1132, 548-top, .069);
  box(c, 35, top, 1130, 548-top, 11, grad(c,0,top,0,548-top,"#fff8ef16 #0000 #110c0e1f #000a"));
  trim(c, 36, top, 1128, 1.65);
  trim(c, 46, 544, 1108, .36);
  const y = (Math.max(487,top) + 548) / 2;
  for (const x of [85,1115]) fastener(c,x,y,8,finishes);
  nameplate(c, code, y, logo);
}

export function canopy(c: Paint, lid: number, base: number) {
  const height = base - lid;
  c.save();
  lidPath(c, lid, base, -2);
  c.clip();
  const edge = grad(c,0,lid,0,height,"#dcac76 #accbff88 #ebfbff #5badfa9c #8396b26b #fec482");
  for (const [inset, line, colour] of [
    [0,2,edge],[3,3,"#ffedd33a"],[7,3,"#cee2ff4b"],[12,7,"#abd5ff14"],[19,2,"#fbdfb11c"]
  ] as const) {
    lidPath(c, lid, base + line, inset);
    c.strokeStyle = colour; c.lineWidth = line; c.stroke();
  }
  for (const side of [-1,1]) {
    const x = 600 + 542*side;
    const wall = 600 + 551*side;
    c.save(); c.translate(wall,lid); c.scale(-side,1);
    c.beginPath(); c.roundRect(0,0,1102,height+95,87); c.clip();
    box(c,0,0,42,height,0,grad(c,0,0,42,0,"#0b0c16af #effaff4a #c6daff0a #00010a6b #5567840d #cedcff0c #fff0"));
    glow(c,14,height*.68,11,height*.47,"#f8e6be21 #f7e3bf0b #fff0");
    glow(c,6,height*.38,1.45,height*.45,"#f3faffcb #dfedff61 #ddd0");
    c.restore();
    glow(c,x,lid+107,22,97,"#bbecff93 #8abfff30 #0000");
    glow(c,x,lid+109,4,68,"#fafdff #7ecaff85 #0000");
    glow(c,x-side*25,lid+153,16,129,"#fff1da18 #ffedd408 #0000");
    glow(c,x-side*204,lid+8,272,11,"#fff6ddc4 #ffb45765 #0000");
    glow(c,x-side*179,lid+22,221,24,"#ffd08e29 #e88e4411 #0000");
    glow(c,x,base-16,36,41,"#ffbf7755 #ffd79c13 #0000");
  }
  // Broad off-axis softbox reflection with a subdued feathered edge.
  lidPath(c, lid, base, 2);
  c.fillStyle = grad(c,78,lid,535,216,"#e7f3ff00 #c4e1ff0e #effaff05 #d1e3ff00 #fff0");
  c.fill();
  c.restore();
  trim(c,39,base-1,1122,1.15);
  for (const x of [108,280,930,1091]) glow(c,x,base,84,5,"#fff2d6b8 #ffbe6984 #0000");
}
