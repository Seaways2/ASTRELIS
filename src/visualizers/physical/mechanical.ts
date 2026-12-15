import type { VisualizerPanelArt } from "../visualizerScene";
import { stage, box, brass, deck, foot, glow, grad, grain, layer, oval, pin, steel, walnut, type Paint } from "./materials";
import type { PhysicalMotion } from "./motion";

function bench(c: Paint, n: number, small: boolean, accent: string) {
  const pitch = 960 / n;
  glow(c, 600, 605, 600, 48, "#000e #000a #0000");
  for (const x of [150, 1050]) foot(c, x, 586, 75);
  box(c, 63, 404, 1074, 183, 16, grad(c, 63, 0, 1074, 0, walnut), "#210f09", 3);
  grain(c, 63, 404, 1074, 183);
  box(c, 73, 558, 1054, 27, 4, grad(c, 0, 558, 0, 27, walnut)); grain(c, 73, 558, 1054, 27);
  deck(c, 63, 322, 1074, 95, 40, grad(c, 63, 0, 1074, 0, walnut), "#76422c"); grain(c, 63, 322, 1074, 95);
  box(c, 106, 406, 988, 155, 5, grad(c, 106, 0, 988, 0, steel), "#735139", 2); grain(c, 106, 406, 988, 155, .075);
  deck(c, 88, 325, 1024, 82, 33, grad(c, 88, 0, 1024, 0, steel), "#9a8777");
  grain(c, 88, 325, 1024, 82, .085);
  deck(c, 88, 325, 1024, 82, 33, grad(c, 0, 325, 0, 82, "#000c #0003 #fff0 #ffd4a52a"), "#e7c69d5c");
  glow(c, 600, 405, 490, 4, "#fffde6ae #ffd5924d #0000");
  for (let i = 0; i < n; i++) {
    const x = 120 + (i + .5) * pitch;
    glow(c, x, 361, 22, 10, "#000e #0009 #0000");
    c.save(); c.translate(x, 379); c.transform(1, 0, (x - 600) * .00066, 1, 0, 0);
    box(c, -2.4, -8, 4.8, 21, 2, "#080709", "#a8998677");
    box(c, -1.6, -7, 2, 18, 1, "#000"); c.restore();
  }
  box(c, 117, 417, 966, 103, 13, grad(c, 0, 417, 0, 103, "#020203 #161212 #060506 #0d0b0b"), "#91694a", 1.6);
  for (const y of [463, 493]) {
    box(c, 128, y, 944, 8, 3, grad(c, 0, y, 0, 8, "#221307 #d29658 #513119 #140b07"));
    for (let x = 128; x < 1072; x += 6) box(c, x, y - 3, 3, 6, 0, "#886239");
  }
  for (let i = 0; i < n; i++) {
    const x = 120 + (i + .5) * pitch;
    box(c, x - 4, 418, 8, 51, 1, grad(c, x - 4, 0, 8, 0, brass));
    box(c, x - 7, 457, 14, 16, 2, grad(c, x - 7, 0, 14, 0, steel), "#07070a");
    box(c, x - 6, 485, 12, 23, 2, grad(c, x - 6, 0, 12, 0, steel), "#100b07");
  }
  box(c, 120, 417, 960, 45, 6, grad(c, 0, 417, 0, 45, "#000f #0007 #0000"));
  for (const x of [118, 1082]) {
    pin(c, x, 546, 5); pin(c, x, 419, 4); pin(c, x, 399, 4);
  }
  if (!small) {
    box(c, 525, 527, 150, 29, 9, grad(c, 525, 0, 150, 0, "#684127 #ffe3ab #ad7646 #81502b"), "#140e08", 2);
    for (const x of [533, 667]) pin(c, x, 542, 3);
    c.font = "bold 15px Georgia"; c.textAlign = "center"; c.fillStyle = "#231305";
    c.fillText("A S T R E L I S", 600, 547);
  }
  glow(c, 1020, 403, 120, 12, accent + "33 " + accent + "0a #0000");
}
function cog(c: Paint) {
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
    c.translate(150 + 60 * j, 490.5);
    c.rotate(-pos[band] * 157 / 19);
    c.drawImage(atlas, (u-33)*scale, 509*scale, 66*scale, 66*scale, -22, -22, 44, 44);
    c.restore();
  }
}

export function mechanical(canvas: HTMLCanvasElement | OffscreenCanvas, n: number, accent: string, small: boolean, art?: VisualizerPanelArt) {
  const c = canvas.getContext("2d") as Paint;
  if (!c) throw Error("Canvas unavailable");
  const k = Math.min(canvas.width / 1200, canvas.height / 660);
  const res = Math.max(1.5, Math.min(2.5, k)), bg = layer(res), wheel = layer(res, 48, 48);
  const atlas = art?.cap;
  if (art && atlas) {
    stage(bg, accent, 604);
    bg.drawImage(art.panel, 0, 300, 1200, 340);
  } else {
    bench(bg, n, small, accent);
    cog(wheel);
  }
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
  if (!atlas) for (let i = 1; i < n; i += 3) {
    const x = 120 + (i + .5) * pitch;
    box(bg, x - 6, 434, 12, 56, 1, grad(bg, x - 6, 0, 12, 0, brass));
    glow(bg, x, 491, 31, 28, "#000e #000c #0000");
  }
  const lamp = layer(res, 84, 144);
  glow(lamp, 42, 31, 42, 31, "#fff9b6 #ff73006e #0000");
  oval(lamp, 42, 31, 7, 8, "#ffac38"); oval(lamp, 42, 31, 4, 6, "#fffbd9");
  glow(lamp, 42, 110, 22, 33, "#f5802777 #ed6d1023 #0000");
  if (!atlas) for (let j = 0; j < 6; j++) {
    const x = 216 + 108 * j + (j >= 3 ? 228 : 0);
    pin(bg, x, 541, 12, false); oval(bg, x, 541, 9, 9, "#3d1e09");
  }
  return (motion: PhysicalMotion) => {
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(k, 0, 0, k, (canvas.width - 1200 * k) / 2, (canvas.height - 660 * k) / 2);
    c.drawImage(bg.canvas, 0, 0, 1200, 660);
    const pos = motion.pistons.position;
    if (atlas) {
      drawMechanism(c, atlas, pos, pitch, r);
    } else for (let i = 0; i < n; i++) {
      const x = 120 + (i + .5) * pitch, y = 332 - pos[i] * 287;
      c.drawImage(rod.canvas, 0, 0, 36 * res, (360 - y) * res, x - 18, y - 8, 36, 360 - y);
      c.drawImage(sleeve.canvas, x - 18, 339, 36, 24);
      if (i % 3 === 1) {
        const p = pos[i] * 157;
        if (n > 32) c.drawImage(rack.canvas, x - 9, 431 - p % 6, 20, 62);
        c.save(); c.translate(x, 488); c.rotate(-p / 19);
        c.drawImage(wheel.canvas, -24, -24, 48, 48); c.restore();
      }
    }
    for (let j = 0; j < 6; j++) {
      const x = 216 + 108 * j + (j >= 3 ? 228 : 0);
      let v = 0;
      for (let i = Math.floor(j * n / 6); i < (j + 1) * n / 6; i++)v = Math.max(v, pos[i]);
      c.globalAlpha = .24 + .76 * Math.sqrt(v);
      c.drawImage(lamp.canvas, x - 42, atlas ? 513.5 : 510, 84, 144); c.globalAlpha = 1;
    }
  };
}
