import { satinBrass, glow, grad, layer, oval, texture, type Paint } from "./materials";

// Pitch circles are tangent. One driver tooth advances each wheel exactly one tooth.
const moduleSize = 2.65;
const driver = { x: 994, y: 262, teeth: 28, offset: 0, rate: 1 };
function mesh(a: typeof driver, teeth: number, angle: number) {
  const distance = moduleSize * (a.teeth + teeth) / 2;
  return {
    x: a.x + distance * Math.cos(angle), y: a.y + distance * Math.sin(angle), teeth,
    offset: angle + Math.PI + ((angle - a.offset) * a.teeth - Math.PI) / teeth,
    rate: -a.rate * a.teeth / teeth
  };
}
const idler = mesh(driver, 22, .46);
export const train = [driver, idler, mesh(idler, 38, 2)].map(g => ({
  ...g, pitch: g.teeth * moduleSize / 2, tip: (g.teeth / 2 + .94) * moduleSize
}));

function millFace(face: Paint, g: typeof train[number], spokes: number, finishes: ImageBitmap | undefined, polished: boolean) {
  const r = g.pitch, step = Math.PI / g.teeth, root = r - 1.18 * moduleSize;
  const point = (angle: number, radius: number) => face.lineTo(radius * Math.cos(angle), radius * Math.sin(angle));
  face.beginPath();
  for (let i = 0; i < g.teeth; i++) {
    const a = i * 2 * step;
    point(a - .73 * step, root);
    point(a - .47 * step, r);
    point(a - .225 * step, g.tip);
    point(a + .225 * step, g.tip);
    point(a + .47 * step, r);
    point(a + .73 * step, root);
  }
  face.closePath();
  const inside = root - 6, hub = r * .36;
  for (let i = 0; i < spokes; i++) {
    const a = i * Math.PI * 2 / spokes, b = (i + 1) * Math.PI * 2 / spokes;
    const gap = 3.3 / inside;
    face.moveTo(inside * Math.cos(a + gap), inside * Math.sin(a + gap));
    face.arc(0, 0, inside, a + gap, b - gap);
    face.arc(0, 0, hub, b - .23, a + .23, true);
    face.closePath();
  }
  // Cut right through the blank. The recessed brass sides and the dark bed
  // stay visible between the spokes, even as the teeth pass the next wheel.
  face.fillStyle = "#d39b4f";
  face.fill("evenodd");
  if (finishes) {
    // Keep the grain on the brass alone, including the open spoke cutouts.
    texture(face,finishes,"champagne",-g.tip,-g.tip,2*g.tip,2*g.tip,.35,"source-atop");
  }
  if (polished) {
    // The wheel rotates with its milled spokes and tooth bevels. Leave
    // the continuous annular reflection in the stationary layer below.
    face.save(); face.clip("evenodd");
    for (let i=0; i<spokes; i++) {
      face.save(); face.rotate(i*2*Math.PI/spokes);
      face.fillStyle=grad(face,0,-3.5,0,7,"#64350f #ffedb8 #efc275 #c4822c #a6651e #f1c67b #341a04");
      face.fillRect(hub*.88,-3.6,inside-hub*.88+.4,7.2);
      face.restore();
    }
    for (let i=0; i<g.teeth; i++) {
      face.save(); face.rotate(i*2*step);
      face.fillStyle=grad(face,0,-2.6,0,5.2,"#512608 #ffc660 #fff1b4 #d79d43 #71400e #321507");
      face.fillRect(root,-3,g.tip-root,6);
      face.restore();
    }
    face.restore();
  }
  face.lineJoin = "round";
  face.strokeStyle = "#582a0d"; face.lineWidth = 1.15; face.stroke();
  face.strokeStyle = "#ffe7a6"; face.lineWidth = .58; face.stroke();
  for (let i = 0; i < 12; i++) {
    face.beginPath(); face.arc(0, 0, root - .5 - i * .44, 0, Math.PI * 2);
    face.strokeStyle = i === 1 || i === 10 ? "#68431bbd" : i % 2 ? "#ffefaa65" : "#8c4f1748";
    face.lineWidth = .43; face.stroke();
  }
}

// MB-05 packs each transparent face (including its margin) at four times
// design resolution. The rack pinion uses the same geometry without this art.
const gearX: Record<number, number> = { 38: 0, 28: 448, 22: 792 };

function cutWheel(g: typeof train[number], spokes: number, finishes?: ImageBitmap, polished = false, kit?: ImageBitmap, scale = 4) {
  const r = g.pitch, size = 2 * Math.ceil(g.tip + 2);
  const root = r - 1.18 * moduleSize, hub = r * .36;
  const face = layer(4, size, size);
  if (kit && gearX[g.teeth] !== undefined) {
    face.drawImage(kit, gearX[g.teeth], 1216, 4*size, 4*size, 0, 0, size, size);
  } else {
    face.translate(size / 2, size / 2);
    millFace(face, g, spokes, finishes, polished);
  }
  const side = layer(4, size, size);
  side.drawImage(face.canvas, 0, 0, size, size);
  if (kit) {
    satinBrass(face,0,0,size,size,.68);
    // Restore the original alpha mask, including antialiased tooth edges.
    face.globalCompositeOperation = "destination-in";
    face.drawImage(side.canvas,0,0,size,size);
  }
  side.globalCompositeOperation = "source-atop";
  side.fillStyle = "#301708ce"; side.fillRect(0, 0, size, size);

  // The studio reflections and jeweled bearing are stationary in camera space.
  const cap = layer(4, size, size);
  cap.translate(size / 2, size / 2);
  cap.beginPath(); cap.arc(0,0,root - 3,0,Math.PI*2);
  cap.strokeStyle = grad(cap,-r,0,2*r,0,"#35190995 #ffec9d80 #fffbedcf #b66c1a44 #5d2d15a1 #ffda8080 #ffffee9c #672c088f");
  cap.globalAlpha = kit ? .57 : 1;
  cap.lineWidth = 4; cap.stroke();
  cap.globalAlpha = 1;
  if (polished && !kit) {
    // Radial tool marks catch opposing light panels at fixed azimuths.
    // Only shade the solid annulus, never the open gaps between spokes.
    const band=(root-3)*Math.SQRT1_2;
    cap.beginPath(); cap.arc(0,0,root-3,0,Math.PI*2);
    cap.strokeStyle=grad(cap,-band,band,2*band,-2*band,
      "#fff8d4cf #fff8d42f #471f0355 #471f0372 #471f0369 #471f031f #fff8d498 #471f031f #471f0369 #471f0372 #471f0355 #fff8d42f #fff8d4cf");
    cap.lineWidth=5; cap.stroke();

    for (const d of [.9,5.4]) {
      cap.beginPath(); cap.arc(0,0,root-d,0,Math.PI*2);
      cap.strokeStyle=grad(cap,-r,0,2*r,0,"#4b2a0a #fff7d9 #794010 #fff9d4 #633209");
      cap.lineWidth=.65; cap.stroke();
    }
  }
  const h = hub * .91;
  glow(cap, 0, 2, h*1.5, h*1.5, "#120c06 #180904cb #0000");
  const ring = (s: number, stops: string) => oval(cap,0,0,h*s,h*s,grad(cap,-h*s,-h*s,2*h*s,2*h*s,stops));
  ring(1, "#402510 #fff7c5 #af7127 #251305 #ffcc69");
  ring(.82, "#1b0f09 #6e360c #ffdc87");
  ring(.71, "#ffe7af #fff5cb #9c5412 #593112 #ffce7d");
  ring(.46, "#1d0b08 #5b2c10 #efe09a");
  ring(kit ? .23 : .35, "#ce4869 #710822 #1e0112 #bd2445");
  oval(cap,-h*.12,-h*.16,1.3,.95,"#fff4d3");

  // Minify the 4x artwork once, with a proper area filter. Rotating it
  // directly at 1x undersamples the fine bevels and makes the teeth sparkle.
  // An even side length keeps the centre exactly on the original pivot.
  const pixels = 2 * Math.ceil(size * Math.max(.75, scale*1.05) / 2);
  const prefilter = (source: Paint) => {
    if (pixels >= size*4) return source.canvas;
    const filtered = layer(1,pixels,pixels);
    filtered.imageSmoothingEnabled = true;
    filtered.imageSmoothingQuality = "medium";
    filtered.drawImage(source.canvas,0,0,pixels,pixels);
    return filtered.canvas;
  };
  const flank = prefilter(side), teeth = prefilter(face);
  return (c: Paint, phase: number) => {
    c.save(); c.translate(g.x, g.y);
    const angle = g.offset + phase * g.rate;
    const dx = Math.sin(angle), dy = Math.cos(angle);
    c.save(); c.rotate(angle);
    for (let i = 4; i > 0; i--) {
      // Depth is vertical in screen space, independent of the wheel's angle.
      c.drawImage(flank, -size/2 + i*dx, -size/2 + i*dy, size, size);
    }
    c.drawImage(teeth, -size/2, -size/2, size, size);
    c.restore();
    c.drawImage(cap.canvas, -size/2, -size/2, size, size);
    c.restore();
  };
}

// One reusable pinion for the straight racks under the spectrum. The wheel
// blanks have no directional highlights baked into the moving face.
export function rackPinion(finishes?: ImageBitmap) {
  const teeth = 28, pitch = moduleSize * teeth / 2;
  const draw = cutWheel({x:0,y:0,teeth,pitch,tip:pitch+moduleSize*.94,offset:0,rate:1},6,finishes);
  return {draw, pitch, teeth};
}

export function gearTrain(back: Paint, finishes?: ImageBitmap, kit?: ImageBitmap, scale = 4) {
  const wheels = train.map((g, i) => {
    const r = g.tip;
    glow(back,g.x + 2,g.y + 6,r*1.28,r*1.28,"#060403 #080402df #080402a5 #0000");
    return cutWheel(g, [6,5,5][i], finishes, true, kit, scale);
  });
  return (c: Paint, phase: number) => {
    for (const wheel of wheels) wheel(c, phase);
  };
}
