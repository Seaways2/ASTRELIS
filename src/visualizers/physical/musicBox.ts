import { brass, cabinet, canopy, box, glow, oval, grad, grain, pin, layer, type Paint } from "./materials";
import type { PhysicalMotion } from "./motion";
import { gearTrain } from "./musicBoxGears";
import type { VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";

const gold = "#21120a #864819 #f2ac50 #fff2c7 #dd9540 #8d4b12 #3c1e06 #1a110c #0b0909";
const axle = 267, radius = 67, contact = .59;
const tine = (i: number) => 205 + i * 17;
function drum(c: Paint, logo?: ImageBitmap) {
  cabinet(c, "MB-05", 474, "#7fbaff", 90, logo);
  glow(c,520,255,515,165,"#ffcc7940 #b267221f #0000");
  box(c,86,352,1028,92,16,grad(c,0,352,0,92,"#0d0907 #4a2d19 #281408 #0c0706"),"#170d06");
  grain(c,86,352,1028,92,.10);
  box(c, 117, 252, 926, 31, 9, grad(c, 0, 252, 0, 31, gold));
  for (const x of [151, 923]) {
    glow(c, x, 337, 66, 24, "#000 #000b #0000");
    box(c, x - 23, 252, 46, 95, 7, grad(c, x - 23, 0, 46, 0, brass));
    box(c, x - 31, 332, 62, 17, 3, grad(c, x - 31, 0, 62, 0, brass), "#220f04");
    pin(c, x, 325, 7);
    box(c, x - 14, 222, 28, 91, 11, grad(c, 0, 222, 0, 91, gold), "#231000");
    for (let i = 0; i < 3; i++)box(c, x - 10 + i * 8, 225, 3, 84, 1, "#160d066f");
  }
  box(c, 179, 200, 716, 134, 13, grad(c, 0, 200, 0, 134, gold), "#402305", 3);
  grain(c, 179, 200, 716, 134, .077);
  box(c,196,201,676,130,2,grad(c,196,0,676,0,"#270e04b8 #ffe7ad17 #270f0628 #ffdf9b25 #1a0a0373"));
  box(c,196,202,675,126,1,grad(c,0,202,0,126,"#ffe39730 #dfad5a00 #fff4c32b #e7a94a11 #13070460 #0009"));
  glow(c,780,243,138,13,"#fff4ce92 #efd19238 #0000");
  for (const y of [205,210,214,308,312]) {
    box(c,196,y,676,.65,0,"#170b0769");
    box(c,196,y+1,676,.5,0,"#ffdf9859");
  }
  for (const x of [180, 192, 876, 889]) {
    box(c, x - 5, 199, 10, 136, 4, grad(c, 0, 199, 0, 136, gold), "#1b1008", 2);
    box(c, x - 3, 200, 1.2, 131, 1, "#ffe6a1bb");
  }
  glow(c, 427, 247, 278, 15, "#fffbeaaa #ffe3a34a #0000");
  glow(c, 567, 372, 432, 66, "#030304fe #070707d6 #0000");
  box(c, 944, 331, 165, 96, 15, grad(c,944,0,165,0,brass), "#26160b", 2);
  box(c, 946, 331, 161, 87, 12, grad(c,946,331,126,103,"#c18440 #4d270b #a47a40 #4b260c #dfa552"), "#c99554", 1.2);
  grain(c,946,331,161,87);
  for (const x of [958, 1094]) pin(c, x, 404, 7);
  // The gear train sits on a dark stepped bridge behind the open wheels.
  box(c,972,242,69,115,16,grad(c,972,0,69,0,"#24150c #71421a #261607 #100b0b #86592d"),"#0b0704",2);
  box(c,1033,267,44,86,14,grad(c,1033,0,44,0,brass),"#432709");
  box(c,1017,159,10,210,3,grad(c,1017,0,10,0,brass),"#2f1906");
  for (const [y,w,h] of [[209,36,16],[220,46,9],[162,15,5],[186,17,11]]) {
    box(c,1022-w/2,y,w,h,3,grad(c,1022-w/2,0,w,0,brass),"#2e190b");
    oval(c,1022,y,w/2,2,"#f5cc867f");
  }
  for (let i=0; i<4; i++) box(c,1004,210+3*i,36,1,0,"#2a1507cb");
  pin(c,1022,159,6,false);
}
export function musicBox(canvas: VisualizerSurface, get: () => VisualizerSceneOptions, logo?: ImageBitmap) {
  const c = canvas.getContext("2d") as Paint;
  if (!c) throw Error("Canvas unavailable");
  const k = Math.min(canvas.width / 1200, canvas.height / 660);
  const ratio = Math.min(2.5, Math.max(1.5, k)), back = layer(ratio), front = layer(ratio);
  drum(back, logo);
  const gears = gearTrain(back);
  const ball = layer(4,30,30);
  glow(ball,15,17,15,13,"#090503 #100906ad #0000");
  oval(ball,15,15,12,12,grad(ball,4,4,21,22,"#5e340b #ffe9a7 #b7772f #311606 #925816 #ffe496"));
  glow(ball,11,10,9,8,"#fffee4 #ffd4838a #0000");
  glow(ball,10,9,3,3,"#fff #fffbebbf #0000");
  box(front,138,415,799,37,8,grad(front,0,415,0,37,gold),"#110906",3);
  box(front,138,414,799,25,7,grad(front,138,0,799,0,"#754215 #efba66 #ffe6a4 #bd7d33 #eed396 #c78639 #ffe2a0 #995e25"),"#704019");
  grain(front,138,414,799,25,.065);
  box(front,145,415,785,1.2,0,"#fff2bcb5");
  box(front,145,438,785,1.1,0,"#ffe8a1");
  for (let j=0; j<6; j++) {
    const x=170+j*147;
    oval(front,x,426,11,10,grad(front,x-10,417,17,19,"#120907 #693907 #ffe4a8"));
    pin(front,x,426,7.7);
  }
  canopy(front,90,474);
  const rivet = layer(3, 10, 14);
  box(rivet, 2, 0, 6, 14, 1, grad(rivet, 2, 0, 6, 0, brass));
  const steel = Array.from({length:40}, (_, i) => grad(c,0,290 + 14*Math.cos(i*.23),0,146,
    "#1a120e #68564b #a29990 #d9d8d5 #fefbf7 #a19991 #5b5759 #8f8c8e #ded7ca #665547"));
  const shaft = grad(c,0,-2,0,5,gold);
  return (motion: PhysicalMotion) => {
    const reeds = motion.reeds;
    if (!reeds) return;
    const { phase, age, strikes, pins } = reeds;
    const options = get(), duration = options.settings.reedSeconds ?? .7;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(k, 0, 0, k, (canvas.width - 1200 * k) / 2, (canvas.height - 660 * k) / 2);
    c.drawImage(back.canvas, 0, 0, 1200, 660);
    for (let i = 0; i < 40; i++) {
      const x = tine(i), t = age[i];
      // Project each 3-D pin base and tip. Cull the rear-facing half.
      for (let j = i * 18; j < (i + 1) * 18; j++) {
        const a = contact - (phase - pins[j]);
        if (a < -Math.PI / 2) continue;
        const z = Math.cos(a), y = axle + radius * Math.sin(a), tip = y + Math.sin(a) * 9;
        c.globalAlpha = Math.min(1, z * 6);
        oval(c, x + 1, y + 2, 4, 3, "#240f0770");
        oval(c, x, y, 3.7, 2.8*z, "#4a2109");
        c.drawImage(rivet.canvas, x - 5, Math.min(y, tip) - 1, 10, Math.abs(tip - y) + 3);
        oval(c, x, tip, 2.86, 2.8 * z, "#ffedab");
        oval(c, x, tip + .6, 1.7, 1.8 * z, "#ac6523");
      }
      c.globalAlpha = 1;
      // Stay below 10 Hz so the highest reeds still read as oscillations at 30 fps.
      const release = t - .054;
      const push = release < 0 ? .5 - .5 * Math.cos(Math.PI * t / .054)
        : Math.exp(-5 * release / duration) * Math.cos(release * (42 + i * .48));
      const y = axle + (radius + 9) * Math.sin(contact) + push * strikes[i] * (options.calm ? 4 : 9);
      const end = x + (i - 19.5) * 1.75;
      c.beginPath(); c.moveTo(x + 6, y); c.lineTo(x + 7.5, y + 2); c.lineTo(end + 8.5, 419); c.lineTo(end + 6, 419);
      c.fillStyle = "#453b32"; c.fill();
      c.beginPath(); c.moveTo(x - 6, y); c.lineTo(x + 6, y); c.lineTo(end + 7, 419); c.lineTo(end - 7, 419); c.closePath();
      c.fillStyle = steel[i]; c.fill(); c.strokeStyle = "#181417"; c.lineWidth = 1.4; c.stroke();
      c.beginPath(); c.moveTo(x - 5, y); c.lineTo(end - 6, 416); c.strokeStyle = "#fff4e5aa"; c.lineWidth = .84; c.stroke();
      c.fillStyle = "#ffeac681"; c.fillRect(x - 5, y + .8, 10, .7);
      if (t < .16) {
        c.save(); c.globalAlpha = strikes[i] * (1 - t / .16) * (options.calm ? .3 : 1);
        glow(c, x, y, 24, 33, "#fff #ff990086 #0000");
        glow(c, x, y, 9, 9, "#fff #ffdf90 #0000"); c.restore();
      }
    }
    gears(c, phase);
    // Two counterweights orbit the vertical spindle at different depths.
    const angle = phase * 5, x = Math.cos(angle)*49, z = Math.sin(angle);
    c.save(); c.translate(1022,192); c.rotate(Math.atan2(z*9,x));
    const reach = Math.hypot(x,z*9);
    box(c,-reach,-2,2*reach,5,2,shaft);
    c.restore();
    for (const sign of z > 0 ? [-1,1] : [1,-1]) {
      const r = 14 + sign*z*1.5;
      c.drawImage(ball.canvas,1022 + sign*x - r,192 + sign*z*9 - r,2*r,2*r);
    }
    c.drawImage(front.canvas, 0, 0, 1200, 660);
  };
}
