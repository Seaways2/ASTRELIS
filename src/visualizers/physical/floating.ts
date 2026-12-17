import { FULLSCREEN_VERTEX } from "../gl/program";
import type { VisualizerSceneOptions } from "../visualizerScene";
import type { Device, Render } from "./device";
import { cabinet, canopy, glow, grad, oval } from "./materials";
import type { Suspension } from "./suspension";

// Smooth union of six moving volumes. Projecting the same field onto the
// diffuser gives a moving penumbra and a cheap bound for the ray march.
const fragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
uniform vec2 fit;
uniform vec4 lobes[6];
uniform float pixel;
uniform vec3 tint;
uniform vec2 ripple;
uniform vec2 light;
const vec3 amber=vec3(1.,.55,.205);
const vec3 ice=vec3(.39,.66,1.);
const vec3 ivory=vec3(1.,.91,.75);
float field(vec3 p, float depth) {
  float d=10.;
  for (int i=0; i<6; ++i) {
    vec4 b=lobes[i];
    vec3 delta=p-b.xyz;
    delta.z*=depth;
    float q=length(delta)-b.w;
    float k=.12;
    float overlap=max(k-abs(q-d),0.);
    d=min(d,q)-.25*overlap*overlap/k;
  }
  return d;
}
vec3 normalAt(vec3 p) {
  vec2 e=vec2(.0018,-.0018);
  return normalize(e.xyy*field(p+e.xyy,1.)+e.yyx*field(p+e.yyx,1.)
                 + e.yxy*field(p+e.yxy,1.)+e.xxx*field(p+e.xxx,1.));
}
float spot(vec2 uv) {return exp(-dot(uv,uv));}
float beam(float x,float width) {
  float a=x/max(width,pixel*.72);
  return exp(-a*a);
}
// Broad studio reflections on an absorbing liquid. Keep the light sources
// finite in both directions so folds never turn into long white stripes.
vec3 ferrofluid(vec3 surface, vec3 n) {
  vec3 local=surface-lobes[2].xyz;
  vec3 waves=sin(local.yzx*34.+ripple.x)*cos(local.zxy*23.-ripple.x*.75);
  n=normalize(n+waves*ripple.y*.075);
  vec3 r=reflect(vec3(0.,0.,-1.),n);
  float front=smoothstep(-.25,.58,r.z);
  float depth=smoothstep(-.05,.23,surface.z);
  float edge=1.-clamp(n.z,0.,1.);
  float grazing=edge*edge*edge*edge;
  vec3 warm=mix(ivory,amber,.5);
  vec3 cool=mix(vec3(.78,.85,.95),mix(ice,tint,.22),.48);

  // A dim overhead fill reveals curvature in the black body of the drop.
  vec3 body=vec3(.016,.019,.025)+vec3(.061,.069,.082)*max(0.,n.y+.12)*depth;
  vec2 uv=vec2(r.x+.15*r.y-.09*r.z,r.y+.12*r.x);
  vec2 key=uv-vec2(-.64,.35);
  vec2 fill=uv-vec2(.64,.18);
  vec3 reflection=warm*(.30*spot(key/vec2(.32,.54))+.38*spot(key/vec2(.09,.31)));
  reflection+=cool*(.23*spot(fill/vec2(.31,.64))+.26*spot(fill/vec2(.075,.40)));
  reflection+=vec3(.92,.92,.90)*.34*spot((uv-vec2(-.12,.82))/vec2(.60,.15));
  reflection+=ivory*.24*spot((uv-vec2(-.16,.83))/vec2(.35,.052));
  // A small, low-energy catchlight moves with the surface. Angular
  // filtering keeps it stable as the droplet shrinks or divides.
  float width=sqrt(.035*.035+pixel*pixel*12.);
  reflection+=ivory*.24*(.035/width)*spot((key-vec2(.02,.035))/vec2(width,.20));
  reflection+=cool*.15*(.035/width)*spot((fill-vec2(-.02,.04))/vec2(width,.23));
  reflection*=front;

  // The grazing edge catches the diffuser, with a softer return below.
  vec3 rim=mix(warm,cool,smoothstep(-.48,.53,n.x));
  float back=uv.y-.26-.12*r.x*r.x;
  reflection+=rim*((1.-front)*(.30*beam(back,.34)+.36*beam(back,.073)+.17*beam(uv.y+.62,.16))
                    +grazing*(.53+.36*max(n.y,0.)));
  reflection*=(.85+.15*light.x)*(.84+.16*depth);
  reflection+=rim*.42*pow(1.-max(0.,n.z),3.);
  return body+reflection/(1.+.52*max(reflection.r,max(reflection.g,reflection.b)));
}

uniform vec2 separation;
uniform float radius;
void main() {
  vec2 xy=(vUv-.5)*vec2(1200.,660.)/fit;
  vec2 p=(xy-vec2(0.,52.))/radius;
  if(abs(xy.y+118.)<25. && abs(xy.x)<144.) {
    float lift=clamp(.5+lobes[2].y,0.,1.);
    float shadow=spot((xy-vec2(lobes[2].x*86.,-118.))/vec2(63.+lift*22.,6.+lift*5.));
    result=vec4(0,0,0,shadow*(.93-lift*.32));
    return;
  }
  if (abs(xy.x)>324. || abs(xy.y-52.)>163.) discard;
  float sd=field(vec3(p,0.),0.);
  if(sd>=pixel) {
    if(separation.x<=0.) discard;
    for(int i=0;i<5;++i) {
      float a=float(i)*2.4+.21;
      vec2 offset=vec2((i%2==0?1.:-1.)*(1.03+.69*abs(sin(a))),.66*cos(a+separation.y));
      float r=(.047+.066*fract(4.43*a))*smoothstep(.0,.4,separation.x);
      vec2 q=(p-mix(lobes[2].xy,offset*161./radius,separation.x))/max(.001,r);
      float z=1.-dot(q,q);
      if(z>0.){
        float coverage=smoothstep(0.,pixel*2./max(.001,r),z);
        result=vec4(ferrofluid(vec3(p,0.),vec3(q,sqrt(z)))*coverage,coverage);
        return;
      }
    }
    discard;
  }
  vec3 q=vec3(p,.45);
    float dist=.45;
    for(int i=0;i<STEPS;i++) {
      dist=field(q,1.);
      if(dist<.0006 || q.z<-.09) break;
      q.z-=dist;
    }
    vec3 n=normalAt(q);
    float coverage=1.-smoothstep(-pixel*.84,pixel*.84,sd);
    result=vec4(ferrofluid(q,n)*coverage,coverage);
}`;

export function floating(d: Device, get: () => VisualizerSceneOptions, drop: Suspension): Render {
  const g = d.gl;
  const panel = d.layer((c, mark) => {
    cabinet(c,"FF-01",475,d.accent,104,mark);
    glow(c,600,450,219,18,"#f4b45281 #ffa32e16 #0000");
    const metal=grad(c,458,450,284,0,"#241209 #ffca64 #724119 #ffd68c #4b260e #ffca62 #47220d");
    for (let i=0;i<3;i++) {
      const w=142-i*14, y=460-i*6;
      oval(c,600,y,w,12,metal);
      oval(c,600,y-2,w-1,10,"#472d17");
      oval(c,600,y-3,w-3,10,metal);
    }
  }, true);
  const glass=d.layer(c=>canopy(c,104,475));
  let age=2, radius=201;
  const steps = [18, 28, 38][d.tier];
  const program = d.program(FULLSCREEN_VERTEX, fragment.replace("STEPS", String(steps)), ["fit", "lobes[0]", "pixel", "tint", "ripple", "light", "separation", "radius"]);
  const u = program.uniforms;
  const rgb = parseInt(d.accent.slice(1), 16);
  return motion => {
    const options = get();
    drop.advance(motion, options);
    d.begin();
    panel();
    g.useProgram(program.program);
    g.uniform2fv(u.fit, d.fit);
    g.uniform4fv(u["lobes[0]"], drop.lobes);
    g.uniform2f(u.light, Math.min(2, options.glowStrength ?? 1), options.calm ? .25 : motion.energy);
    g.uniform2f(u.ripple, motion.time*3.3, drop.ripple);
    let extent=.55;
    for(let i=0;i<24;i+=4) extent=Math.max(extent,Math.abs(drop.lobes[i+1])+drop.lobes[i+3]);
    // Leave room to rotate without zooming in and out on every beat.
    const safe = 145 / (extent + .062);
    radius = Math.min(safe, radius + (201 - radius) * (1 - Math.exp(-motion.audioDt / .42)));
    g.uniform1f(u.radius,radius);
    g.uniform1f(u.pixel, 1 / (radius*d.scale));
    g.uniform3f(u.tint, (rgb >> 16)/255, ((rgb >> 8)&255)/255, (rgb&255)/255);
    age+=motion.audioDt;
    if (age>1.2 && motion.impulse>.56 && !options.calm && (options.playing ?? options.playbackActive)) age=0;
    g.uniform2f(u.separation,age>=1.12 ? 0 : Math.sin(age/1.12*Math.PI)**2,motion.time*.48);
    g.drawArrays(g.TRIANGLES, 0, 3);
    glass();
  };
}
