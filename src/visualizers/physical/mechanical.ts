import type { VisualizerPanelArt } from "../visualizerScene";
import { cabinet, canopy, box, brass, glow, grad, layer, oval, pin, type Paint } from "./materials";
import type { PhysicalMotion } from "./motion";

export function cog(c: Paint) {
  const rim = grad(c, 6, 7, 36, 36, "#592a0c #e7ad6a #644019 #ffa448 #3c200b");
  c.beginPath();
  for (let j = 0; j < 80; j++) {
    const a = j * Math.PI / 40, r = (j % 4 < 2 ? 21 : 17.5);
    c.lineTo(24 + r * Math.cos(a), 24 + r * Math.sin(a));
  }
  c.closePath(); c.fillStyle = rim; c.fill(); c.strokeStyle = "#e3a867"; c.lineWidth = .7; c.stroke();
  oval(c, 24, 24, 15, 15, "#34170d"); oval(c, 24, 24, 14, 14, rim);
  for (let i = 0; i < 6; i++) oval(c, 24 + Math.cos(i * Math.PI / 3) * 10, 24 + Math.sin(i * Math.PI / 3) * 10, 2.3, 2.3, "#321a0c");
  pin(c, 24, 24, 6);
}
// The moving-parts atlas shares the body's 1200 × 660 design coordinates.
// Crop shafts to length to keep the highlights and turned tips undistorted.
function drawMechanism(c: Paint, atlas: ImageBitmap, pos: ArrayLike<number>, pitch: number, r: number) {
  const scale = atlas.width / 1200;
  const width = r / 10;
  for (let i = 0; i < pos.length; i++) {
    const x = 120 + (i + .5) * pitch, y = 332 - pos[i] * 287;
    const u = 80 + 115 * Math.round(i * 9 / (pos.length - 1));
    c.drawImage(atlas, (u-12)*scale, 56*scale, 24*scale, (348-y)*scale, x-12*width, y-6, 24*width, 348-y);
    c.drawImage(atlas, (u-14)*scale, 436*scale, 28*scale, 35*scale, x-14*width, 332, 28*width, 30);
  }
  // The machined housing has 16 bearings regardless of the spectral resolution.
  for (let j = 0; j < 16; j++) {
    const u = 80 + 115 * Math.round(j * 9 / 15);
    const band = Math.floor((j + .5) * pos.length / 16);
    c.save();
    c.translate(150 + 60 * j, 418); c.scale(1, 1/.89);
    c.rotate(-pos[band] * 157 / 19);
    c.drawImage(atlas, (u-33)*scale, 509*scale, 66*scale, 66*scale, -22, -22, 44, 44);
    c.restore();
  }
}

export function mechanical(canvas: HTMLCanvasElement | OffscreenCanvas, n: number, accent: string, _small: boolean, art?: VisualizerPanelArt, logo?: ImageBitmap) {
  const c = canvas.getContext("2d") as Paint;
  if (!c) throw Error("Canvas unavailable");
  const k = Math.min(canvas.width / 1200, canvas.height / 660);
  const res = Math.max(1.5, Math.min(2.5, k)), bg = layer(res), wheel = layer(res, 48, 48);
  const atlas = art?.cap ?? art?.panel;
  cabinet(bg,"MS-03",421,accent,97,logo);
  box(bg,97,441,1006,51,23,"#0b0807","#6c5131",1.8);
  const cover = layer(res);
  canopy(cover,97,421);
  box(cover,97,441,1006,51,23,grad(cover,0,441,0,51,"#010205eb #17141857 #0302069c"),"#796343",1.6);
  if (!atlas) cog(wheel);
  const pitch = 960 / n, r = Math.min(10, pitch * .374);
  const rod = layer(res, 36, 330);
  box(rod, 18 - r, 8, r * 2, 312, 1, grad(rod, 18 - r, 0, r * 2, 0, "#1e1008 #f5bc69 #683209 #3b1b0b #1c1010 #371907 #a86521 #ffda81 #341606"));
  box(rod, 18 - r, 8, 1, 310, 0, "#ffefbdbe");
  box(rod, 18 + r - 2, 16, 1, 300, 0, accent + "73");
  box(rod, 18 - r - 1, 300, r * 2 + 2, 19, 2, grad(rod, 18 - r - 1, 0, r * 2 + 2, 0, brass));
  oval(rod, 18, 8, r, 4, "#ffecc3"); oval(rod, 18, 7, r - .7, 3.7, grad(rod, 18 - r, 4, r * 2, 4, "#804320 #ffffec #fffac1 #bb7b34 #fff9db"));
  glow(rod, 18, 8, 16, 10, "#fff7c6ac #ffb14830 #0000");
  const sleeve = layer(res, 36, 24), rack = layer(res, 20, 62);
  box(sleeve, 17 - r, 4, 2 * r + 2, 17, 2, grad(sleeve, 17 - r, 0, 2 * r + 2, 0, brass), "#1d1009");
  oval(sleeve, 18, 4, r + 1, 2, "#ffe0a2"); oval(sleeve, 18, 3, r - .4, 2, "#46270d");
  if (n > 32) for (let j = 0; j < 10; j++)box(rack, 0, 6 * j, 6, 3, 0, "#ad7740");
  for(let i=0;i<n;i++) {
    const x=120+(i+.5)*pitch;
    glow(bg,x,414,16,6,"#ffeeb980 #ffb4423a #0000");
    box(bg,x-3,442,6,32,1,grad(bg,x-3,0,6,0,brass));
  }
  return (motion: PhysicalMotion) => {
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(k, 0, 0, k, (canvas.width - 1200 * k) / 2, (canvas.height - 660 * k) / 2);
    c.drawImage(bg.canvas, 0, 0, 1200, 660);
    c.save(); c.translate(0,95); c.scale(1,.89);
    const pos = motion.pistons.position;
    // The reflected tips fade over the first few millimetres of the plinth.
    c.save();
    for (let i = 0; i < n; i++) {
      c.globalAlpha = .09 + .36 * pos[i];
      const depth = 2 + pos[i] * 5;
      c.drawImage(rod.canvas, 0, 4 * res, 36 * res, 17 * res,
        120 + (i + .5) * pitch - 18, 362, 36, depth);
    }
    c.restore();
    if (atlas) {
      drawMechanism(c, atlas, pos, pitch, r);
    } else for (let i = 0; i < n; i++) {
      const x = 120 + (i + .5) * pitch, y = 332 - pos[i] * 287;
      c.drawImage(rod.canvas, 0, 0, 36 * res, (360 - y) * res, x - 18, y - 8, 36, 360 - y);
      c.drawImage(sleeve.canvas, x - 18, 339, 36, 24);
      if (i % 3 === 1) {
        const p = pos[i] * 157;
        if (n > 32) c.drawImage(rack.canvas, x - 9, 397 - p % 6, 20, 44);
        c.save(); c.translate(x, 418); c.rotate(-p / 19);
        c.drawImage(wheel.canvas, -24, -24, 48, 48); c.restore();
      }
    }
    c.restore();
    c.drawImage(cover.canvas,0,0,1200,660);
  };
}
