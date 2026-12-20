import { glow, grad, layer, oval, texture, type Paint } from "./materials";

// Straight rack pinion for MS-03. The MB-05 wheel train lives in boxDrive.
const moduleSize = 2.65;
type Pinion = { teeth: number; pitch: number; tip: number; x: number; y: number; offset: number; rate: number };

function millFace(face: Paint, g: Pinion, spokes: number, finishes: ImageBitmap | undefined) {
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
  face.lineJoin = "round";
  face.strokeStyle = "#582a0d"; face.lineWidth = 1.15; face.stroke();
  face.strokeStyle = "#ffe7a6"; face.lineWidth = .58; face.stroke();
  for (let i = 0; i < 12; i++) {
    face.beginPath(); face.arc(0, 0, root - .5 - i * .44, 0, Math.PI * 2);
    face.strokeStyle = i === 1 || i === 10 ? "#68431bbd" : i % 2 ? "#ffefaa65" : "#8c4f1748";
    face.lineWidth = .43; face.stroke();
  }
}

function cutWheel(g: Pinion, spokes: number, finishes?: ImageBitmap) {
  const r = g.pitch, size = 2 * Math.ceil(g.tip + 2);
  const root = r - 1.18 * moduleSize, hub = r * .36;
  const face = layer(4, size, size);
  face.translate(size / 2, size / 2);
  millFace(face, g, spokes, finishes);
  const side = layer(4, size, size);
  side.drawImage(face.canvas, 0, 0, size, size);
  side.globalCompositeOperation = "source-atop";
  side.fillStyle = "#301708ce"; side.fillRect(0, 0, size, size);

  // The studio reflections and jeweled bearing are stationary in camera space.
  const cap = layer(4, size, size);
  cap.translate(size / 2, size / 2);
  cap.beginPath(); cap.arc(0,0,root - 3,0,Math.PI*2);
  cap.strokeStyle = grad(cap,-r,0,2*r,0,"#35190995 #ffec9d80 #fffbedcf #b66c1a44 #5d2d15a1 #ffda8080 #ffffee9c #672c088f");

  cap.lineWidth = 4; cap.stroke();
  cap.globalAlpha = 1;
  const h = hub * .91;
  glow(cap, 0, 2, h*1.5, h*1.5, "#120c06 #180904cb #0000");
  const ring = (s: number, stops: string) => oval(cap,0,0,h*s,h*s,grad(cap,-h*s,-h*s,2*h*s,2*h*s,stops));
  ring(1, "#402510 #fff7c5 #af7127 #251305 #ffcc69");
  ring(.82, "#1b0f09 #6e360c #ffdc87");
  ring(.71, "#ffe7af #fff5cb #9c5412 #593112 #ffce7d");
  ring(.46, "#1d0b08 #5b2c10 #efe09a");
  ring(.35, "#ce4869 #710822 #1e0112 #bd2445");
  oval(cap,-h*.12,-h*.16,1.3,.95,"#fff4d3");

  const flank = side.canvas, teeth = face.canvas;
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
