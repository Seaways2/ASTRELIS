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
export function label(c:Paint,x:number,y:number,id:string){
  c.save();c.font="600 11px Consolas";c.textAlign="center";c.letterSpacing="3px";
  c.fillStyle="#020306";c.fillText(id,x,y+1.2);
  c.fillStyle="#e3c497";c.fillText(id,x,y);c.restore();
}
