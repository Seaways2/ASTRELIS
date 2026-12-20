import { glow, grad, nameplate, oval, texture, type Fill, type Paint } from "./materials";

// World units are pixels at the front of the vibrating surface. X goes right,
// D away from the viewer, H up. One pinhole camera for the cached solids and
// the GPU particles. Shift the principal point for framing without changing pitch.
const focal = 1790, pitch = 22.3 * Math.PI / 180;
const sin = Math.sin(pitch), cos = Math.cos(pitch);
export const sandHeight = 866 * (1200 / 1817);
export const tray = { half: 498, depth: 714, rim: 9, thickness: 12.5 };
export const plinth = { half: 562, near: -35, far: tray.depth + 36, top: -54, bottom: -156 };
export const shadow = { x: .38, d: .18 };
export const bolt = { x: tray.half - 30, inset: 37, radius: 21.3, height: 19 };

// Homogeneous coefficients, also embedded as constants in the vertex shader.
export const camera = {
  centerY: 310, offset: 36, dy: -sin, hy: -cos, dz: cos / focal, hz: -sin / focal,
};
export function project(x: number, d: number, h: number) {
  const scale = 1 / (1 + camera.dz * d + camera.hz * h);
  return [600 + x * scale, camera.centerY + (camera.offset + camera.dy * d + camera.hy * h) * scale, scale] as const;
}
export function projectPlate(u: number, v: number, h = 0) {
  return project((u - .5) * 2 * tray.half, (1 - v) * tray.depth, h);
}
const mounts = [tray.depth - bolt.inset, bolt.inset].flatMap(d => [-bolt.x, bolt.x].map(x => ({ x, d })));
const eyeDistance = focal*cos - camera.offset*sin;
const brass = "#301a0c #935326 #ffbf65 #fff2cd #cc843b #733910 #311806 #160d08 #6a431f #e6aa60 #543216";
const black = "#080605 #493e34 #1e1916 #050403 #191614 #090807";
const trim = "#563110 #ffe3a7 #99602c #3a210e #ae7335 #ffe1a2 #6d3716 #42200b #edba76 #673b16";

// Project rounded corners in the object's own plane. A constant screen-space
// corner radius or stroke width makes the rear look heavier than the front.
function slab(c: Paint, half: number, near: number, far: number, h: number, radius: number, drop = 0) {
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const cx = (i === 1 || i === 2 ? 1 : -1) * (half - radius);
    const cd = i < 2 ? far - radius : near + radius;
    const silhouette = Math.atan2(Math.abs(cx), eyeDistance + cd) + Math.asin(radius / Math.hypot(cx,eyeDistance+cd));
    for (let j = 0; j <= 18; j++) {
      const a = (i + j / 18 - 2) * Math.PI / 2;
      // Beyond the tangent the visible outline follows the lower front arc.
      const lower = a > silhouette && a < Math.PI-silhouette;
      const [x,y] = project(cx + radius * Math.cos(a), cd - radius * Math.sin(a), lower ? h-drop : h);
      c.lineTo(x,y);
    }
  }
  c.closePath();
}

// The Jacobian maps small horizontal details (turned caps, contact pools)
// to the tangent plane, including the opposite shear on the left and right.
function onPlane(c: Paint, x: number, d: number, h: number, paint: () => void) {
  const [px,py,k] = project(x,d,h);
  c.save();
  c.transform(k,0,(px-600)*camera.dz*k,(-camera.dy+(py-camera.centerY)*camera.dz)*k,px,py);
  paint();
  c.restore();
}

function cylinder(c: Paint, x: number, d: number, bottom: number, top: number, radius: number,
  metal = brass, atlas?: ImageBitmap, occluded = false) {
  // Tangency angles from the camera's horizontal position to the cylinder.
  const distance = eyeDistance + d;
  const facing = Math.atan2(-distance,-x);
  const half = Math.acos(radius / Math.hypot(x,distance));
  const [cx,ty,k] = project(x,d,top), r = radius*k;
  const by = project(x,d,bottom)[1];
  c.beginPath();
  for (const h of [top,bottom]) for (let j=0;j<=40;j++) {
    const a = facing + half*(j/20-1)*(h === top ? 1 : -1);
    const [px,py] = project(x+radius*Math.cos(a),d+radius*Math.sin(a),h);
    c.lineTo(px,py);
  }
  c.closePath();
  c.fillStyle = grad(c,cx-r,0,2*r,0,metal); c.fill();
  texture(c,atlas,"champagne",cx-r*1.2,ty-r*.6,r*2.4,by-ty+1.2*r,.14);
  if (occluded) {
    c.fillStyle = grad(c,0,ty,0,by-ty+r*.5,"#090503f5 #100601c0 #190b0250 #ffb55908 #1f090159");
    c.fill();
  }
  onPlane(c,x,d,top,()=>oval(c,0,0,radius,radius,metal === black ? "#231914" : "#ad7538"));
}

// Map only the flat metal fascia from the supplied art. Evaluate both edges
// at each strip's actual elevation so the sides converge with the columns.
function fascia(c: Paint, art?: ImageBitmap, logo?: ImageBitmap) {
  const { half, near, top, bottom } = plinth;
  const [l,y] = project(-half,near,top);
  const [b,end] = project(-half,near,bottom);
  c.save();
  c.beginPath(); c.moveTo(l,y); c.lineTo(1200-l,y);
  c.lineTo(1200-b+1,end-10); c.quadraticCurveTo(1200-b,end,1190-b,end);
  c.lineTo(b+10,end); c.quadraticCurveTo(b,end,b-1,end-10); c.closePath();
  c.fillStyle = "#100e0d"; c.fill(); c.clip();
  if (art) {
    const rows = 48;
    for (let j = 0; j < rows; j++) {
      const h = top + (bottom-top)*j/rows;
      const [left,py] = project(-half,near,h);
      const next = project(0,near,h+(bottom-top)/rows)[1];
      c.drawImage(art,56,562+139*j/rows,1705,139/rows+.8,left,py,1200-2*left,next-py+.55);
    }
  } else {
    c.fillStyle = grad(c,l,0,1200-2*l,0,"#100d0b #363332 #100e0b #201b19"); c.fill();
    nameplate(c,"CY-02",(y+end)/2,logo);
  }
  c.restore();
}
function cabinet(c: Paint, art?: ImageBitmap, logo?: ImageBitmap, atlas?: ImageBitmap) {
  const { half, near, far, top, bottom } = plinth;
  const floor = bottom - 39;
  const footDepth = near + 62;
  const [,ground] = project(0,footDepth,floor);
  glow(c,600,ground-15,595,54,"#000f #000d #0009 #0000");
  for (const x of [-450,450]) {
    const [px,py,k] = project(x,footDepth,floor);
    glow(c,px,py+21*k,122*k,60*k,"#d37f3670 #89481c20 #0000");
    glow(c,px-14*k,py+33*k,24*k,50*k,"#ffcd8254 #cc88321a #0000");
    onPlane(c,x,footDepth,floor,()=>glow(c,0,0,92,75,"#000 #000e #0000"));
    cylinder(c,x,footDepth,floor,floor+6,54,black);
    cylinder(c,x,footDepth,floor+6,floor+8,55,brass);
    cylinder(c,x,footDepth,floor+8,bottom,56,brass,atlas,true);
  }
  fascia(c,art,logo);
  slab(c,half,near,far,top,13,4);
  c.fillStyle = grad(c,40,0,1120,0,trim); c.fill();
  slab(c,half,near,far,top,13);
  const rear = project(0,far,top)[1];
  c.fillStyle = grad(c,0,rear,0,300,"#482314 #29130c #512918"); c.fill();
  texture(c,atlas,"walnut",25,rear-1,1150,320,.74);
  c.save(); c.clip();
  const [,front] = project(0,near,top);
  // Soft occlusion beneath the floating plate and a warm grazing reflection.
  glow(c,600,front-23,560,45,"#ef942361 #a1542421 #0000");
  const edge = tray.half + tray.rim;
  for (let i=0;i<12;i++) {
    const spread = i*2.2;
    slab(c,edge+spread,-tray.rim-spread,tray.depth+tray.rim+spread,top,18+spread);
    c.fillStyle = "#0502021c"; c.fill();
  }
  glow(c,600,front-47,535,38,"#000e #020101c0 #0000");
  c.restore();
  slab(c,half-1,near+1,far-1,top,12);
  c.strokeStyle = "#ffcd8566"; c.lineWidth = .9; c.stroke();
  for (const {x,d} of mounts) {
    onPlane(c,x,d,top,()=>{
      glow(c,shadow.x*12,-shadow.d*12,45,45,"#000 #000d #0000");
      glow(c,-5,33,25,43,"#ffab5338 #ae5f2318 #0000");
    });
    cylinder(c,x,d,top,top+4,bolt.radius,black);
    cylinder(c,x,d,top+4,-tray.thickness-6,bolt.radius-1,brass,atlas,true);
    cylinder(c,x,d,-tray.thickness-6,-tray.thickness,bolt.radius,black);
  }
}

function outline(c: Paint, band: number, h: number, drop = 0) {
  slab(c,tray.half+band,-band,tray.depth+band,h,9+band,drop);
}

export function plateSurface(c: Paint, accent: string, atlas?: ImageBitmap) {
  outline(c,2,0);
  const rear = projectPlate(.5,0)[1];
  c.fillStyle = grad(c,0,rear,0,211,"#0b0908 #171413 #100e0c #0b0907"); c.fill();
  texture(c,atlas,"ceramic",90,rear-10,1020,240,.24);
  c.save(); c.clip();
  glow(c,350,rear+74,410,160,"#ffc78414 #b9895606 #0000");
  glow(c,865,rear+107,325,172,accent+"0c #0000");
  for (const v of [0,1]) {
    const [,y,k] = projectPlate(.5,v);
    glow(c,600,y,685*k,12*k,"#ff9b2422 #0000");
  }
  c.restore();
}

export function caseFront(c: Paint, art?: ImageBitmap, logo?: ImageBitmap, atlas?: ImageBitmap) {
  const { rim, thickness } = tray;
  const gold = grad(c,92,0,1016,0,trim);
  const [,lip] = project(0,-rim,0);
  const [,base] = project(0,-rim,-thickness);
  c.save();
  // The same projected boundary clips the cabinet, the undercarriage and
  // the bevel. Nothing from the source photograph can fill the opening.
  outline(c,0,0); c.rect(0,0,1200,660); c.clip("evenodd");
  cabinet(c,art,logo,atlas);
  const side = grad(c,0,lip,0,base-lip,"#704124 #30241d #201713 #120e0c #080606");
  outline(c,rim,0,thickness); c.fillStyle = gold; c.fill();
  outline(c,rim,0,thickness-1); c.fillStyle = side; c.fill();
  c.save(); c.clip();
  glow(c,130,lip,260,22,"#ffc98244 #b0622718 #0000");
  glow(c,1060,lip,260,22,"#ffc98244 #b0622718 #0000");
  c.restore();
  const layers: [number,number,Fill][] = [
    [rim,-1.2,gold],
    [rim-.6,0,"#ffdb99"], [rim-2,0,gold], [rim-4,0,"#402310"],
    [rim-5,0,"#150f0a"], [2,0,gold],
  ];
  for (const [width,h,material] of layers) {
    outline(c,width,h); c.fillStyle = material; c.fill();
  }
  c.restore();
  for (const {x,d} of mounts) {
    const { radius:r, height:h } = bolt;
    onPlane(c,x,d,0,()=>glow(c,shadow.x*h,-shadow.d*h,44,38,"#000 #000c #0000"));
    cylinder(c,x,d,0,4,r+1.2,black);
    cylinder(c,x,d,4,7,r+.8,brass);
    cylinder(c,x,d,7,9,r,black);
    cylinder(c,x,d,9,h,r,brass,atlas);
    onPlane(c,x,d,h,()=>{
      oval(c,0,0,r,r,"#f8c98b");
      oval(c,0,0,r-.8,r-.8,grad(c,-r,0,2*r,0,brass));
      if (art) {
        c.save(); c.clip();
        // Orthogonalise the brushed face in UV space. The tangent plane
        // above supplies its projected aspect, rotation and perspective.
        c.drawImage(art,162,438,58,22,-r,-r,2*r,2*r);
        c.restore();
      }
    });
  }
}
