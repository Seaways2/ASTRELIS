import { FULLSCREEN_VERTEX } from "../gl/program";
import type { VisualizerSceneOptions } from "../visualizerScene";
import type { Device, Render } from "./device";
import { texture, cabinet, canopy, glow, grad, oval, type Paint } from "./materials";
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
  n=normalize(n+waves*ripple.y*.044);
  vec3 r=reflect(vec3(0.,0.,-1.),n);
  float front=smoothstep(-.25,.58,r.z);
  float depth=smoothstep(-.05,.23,surface.z);
  float edge=1.-clamp(n.z,0.,1.);
  float grazing=edge*edge*edge*edge;
  vec3 warm=mix(ivory,amber,.63);
  vec3 cool=mix(vec3(.78,.85,.95),mix(ice,tint,.22),.48);

  // A dim overhead fill reveals curvature in the black body of the drop.
  vec3 body=vec3(.009,.011,.016)+vec3(.036,.042,.051)*max(0.,n.y+.12)*depth;
  vec2 uv=vec2(r.x+.15*r.y-.09*r.z,r.y+.12*r.x);
  vec2 key=uv-vec2(-.64,.35);
  vec2 fill=uv-vec2(.64,.18);
  vec3 reflection=warm*(.16*spot(key/vec2(.37,.56))+.32*spot(key/vec2(.09,.31)));
  reflection+=cool*(.13*spot(fill/vec2(.31,.64))+.29*spot(fill/vec2(.085,.40)));
  reflection+=vec3(.92,.92,.90)*.24*spot((uv-vec2(-.12,.82))/vec2(.60,.15));
  reflection+=ivory*.32*spot((uv-vec2(-.16,.83))/vec2(.35,.047));
  // A small, low-energy catchlight moves with the surface. Angular
  // filtering keeps it stable as the droplet shrinks or divides.
  float width=sqrt(.035*.035+pixel*pixel*12.);
  reflection+=ivory*.24*(.035/width)*spot((key-vec2(.02,.035))/vec2(width,.20));
  reflection+=cool*.15*(.035/width)*spot((fill-vec2(-.02,.04))/vec2(width,.23));
  // The plinth reflects as a narrow, curved return on the lower surface.
  // Let the black body absorb the room between it and the softbox above.
  float bounce=spot((uv-vec2(-.44,-.73))/vec2(.35,.145));
  reflection+=mix(amber,ivory,.25)*bounce*.175;
  // Thin highlights belong to the curved edge, keeping the centre dark.
  float strip=beam(uv.y-.63+.12*uv.x,.052)*beam(uv.x+.55,.24);
  reflection+=ivory*.33*strip;
  reflection+=cool*.095*spot((uv-vec2(.48,-.70))/vec2(.32,.12));
  reflection*=front;

  // The grazing edge catches the diffuser, with a softer return below.
  vec3 rim=mix(warm,cool,smoothstep(-.48,.53,n.x));
  float back=uv.y-.26-.12*r.x*r.x;
  reflection+=rim*((1.-front)*(.23*beam(back,.27)+.71*beam(back,.061)+.14*beam(uv.y+.62,.16))
                    +grazing*(.53+.36*max(n.y,0.)));
  reflection*=(.85+.15*light.x)*(.84+.16*depth);
  reflection+=rim*.43*grazing;
  return body+reflection/(1.+.52*max(reflection.r,max(reflection.g,reflection.b)));
}

uniform vec2 separation;
uniform float radius;
// light.y is the magnet's eased drive (bass and beat, swelling over ~.1 s and
// fading over ~.5 s): a warm field rising from the base, never a flash.
vec3 aura(vec2 xy) {
  vec2 h=(xy-vec2(0.,-104.))/vec2(176.,74.);
  float rise=smoothstep(-132.,-114.,xy.y);
  return mix(amber,tint,.3)*light.y*.3*exp(-1.5*dot(h,h))*rise;
}
void main() {
  vec2 xy=(vUv-.5)*vec2(1200.,660.)/fit;
  vec2 p=(xy-vec2(0.,52.))/radius;
  vec3 halo=aura(xy);
  // Map the six live lobes to the same ellipse as the stage insert.
  // A higher drop has a broader, fainter penumbra. Fade before the bevel.
  vec2 deck=(xy-vec2(0.,-120.))/vec2(150.,13.5);
  float edge=dot(deck,deck);
  if(edge<1.) {
    float shadow=0.;
    for(int i=0;i<6;i++) {
      vec4 b=lobes[i];
      float lift=clamp(.48+.68*b.y,0.,1.);
      vec2 centre=vec2(b.x*radius/150.,b.z*.8);
      float blur=.12+lift*.24;
      vec2 spread=vec2(b.w*radius/150.,b.w)+blur;
      float weight=b.w/(b.w+blur);
      shadow=max(shadow,spot((deck-centre)/spread)*weight);
    }
    float a=shadow*(1.-smoothstep(.52,1.,edge))*.91;
    // The inlay itself glows with the field, under the drop's shadow.
    vec3 inlay=mix(amber,tint,.3)*light.y*.42*(1.-smoothstep(.1,1.,edge));
    result=vec4((inlay+halo)*(1.-a),a);
    return;
  }
  bool lit=dot(halo,halo)>1e-6;
  if (abs(xy.x)>324. || abs(xy.y-52.)>163.) {
    if(!lit) discard;
    result=vec4(halo,0.);
    return;
  }
  float sd=field(vec3(p,0.),0.);
  if(sd>=pixel) {
    if(separation.x<=0.) {
      if(!lit) discard;
      result=vec4(halo,0.);
      return;
    }
    for(int i=0;i<5;++i) {
      float a=float(i)*2.4+.21;
      vec2 offset=vec2((i%2==0?1.:-1.)*(1.03+.69*abs(sin(a))),.66*cos(a+separation.y));
      float r=(.047+.066*fract(4.43*a))*smoothstep(.0,.4,separation.x);
      vec2 q=(p-mix(lobes[2].xy,offset*161./radius,separation.x))/max(.001,r);
      float z=1.-dot(q,q);
      if(z>0.){
        float coverage=smoothstep(0.,pixel*2./max(.001,r),z);
        result=vec4(ferrofluid(vec3(p,0.),vec3(q,sqrt(z)))*coverage+halo*(1.-coverage),coverage);
        return;
      }
    }
    if(!lit) discard;
    result=vec4(halo,0.);
    return;
  }
  vec3 q=vec3(p,.54);
    float dist=.54;
    for(int i=0;i<STEPS;i++) {
      dist=field(q,1.);
      if(dist<.0006 || q.z<-.09) break;
      q.z-=dist;
    }
    vec3 n=normalAt(q);
    float coverage=1.-smoothstep(-pixel*.84,pixel*.84,sd);
    result=vec4(ferrofluid(q,n)*coverage+halo*(1.-coverage),coverage);
}`;

// A single turned bearing inset into the wood, seen at a shallow elevation.
// The concentric inlays share a plane and therefore one foreshortening ratio.
function magneticBase(c: Paint, finishes?: ImageBitmap) {
  glow(c,600,456,237,20,"#030202f3 #090604c8 #0000");
  const side = grad(c,441,0,318,0,"#291a0a #a37940 #ffebbe #896132 #26190f #73563a #f6da9d #5f4124 #27180a");
  oval(c,600,457,159,14.31,"#080705");
  oval(c,600,456,159,14.31,side);
  oval(c,600,454,159,14.31,"#191718");
  oval(c,600,452,159,14.31,side);
  texture(c,finishes,"champagne",441,437,318,30,.24);
  const disc = (r: number, stops: string) => oval(c,600,450,r,r*.09,grad(c,600-r,0,2*r,0,stops));
  disc(159,"#774419 #f6dc9d #ae875c #ffe9b7 #653e20");
  disc(156,"#282521 #120e0e #4d3b29 #241e18 #070709");
  disc(152,"#71492a #ffcb78 #fff0c3 #ffcb78 #71492a");
  disc(150,"#231911 #735938 #ac8958 #735938 #231911");
  texture(c,finishes,"graphite",450,436,300,28,.66);
  disc(131,"#805a2a #efd195 #624222 #f4d592 #805a2a");
  disc(128,"#271b0d #ad7c3d #634728 #ad7c3d #271b0d");
  texture(c,finishes,"champagne",472,438,256,24,.39);
  glow(c,600,451,147,13,"#ffe8b959 #e79d442b #0000");
  glow(c,516,462,72,2.6,"#fff4ca90 #f7a9462d #0000");
  glow(c,695,462,50,1.8,"#fff4ca6d #f7a94622 #0000");
}

export function floating(d: Device, get: () => VisualizerSceneOptions, drop: Suspension): Render {
  const g = d.gl;
  const panel = d.layer((c, mark, finishes) => {
    cabinet(c,"FF-01",475,d.accent,104,mark,finishes);
    magneticBase(c, finishes);
  }, true);
  const glass=d.layer(c=>canopy(c,104,475));
  const restingRadius=221;
  let age=2, radius=restingRadius, drive=0;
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
    // The magnet's light: bass and beat swell it over ~.1 s, it settles over ~.5 s.
    const pull = Math.min(1, .6 * motion.bass + .45 * motion.kick + .3 * motion.energy) * (options.calm ? .35 : 1);
    drive += (pull - drive) * (1 - Math.exp(-motion.audioDt / (pull > drive ? .1 : .5)));
    g.uniform2f(u.light, Math.min(2, options.glowStrength ?? 1), drive);
    g.uniform2f(u.ripple, motion.time*3.3, drop.ripple);
    let extent=.55;
    for(let i=0;i<24;i+=4) extent=Math.max(extent,Math.abs(drop.lobes[i+1])+drop.lobes[i+3]);
    // Leave room to rotate without zooming in and out on every beat.
    const safe = 145 / (extent + .062);
    radius = Math.min(safe, radius + (restingRadius - radius) * (1 - Math.exp(-motion.audioDt / .42)));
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
