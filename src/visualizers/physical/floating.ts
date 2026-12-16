import { FULLSCREEN_VERTEX } from "../gl/program";
import type { VisualizerPanelArt, VisualizerSceneOptions } from "../visualizerScene";
import type { Device, Render } from "./device";
import { glint, glow, oval, stage } from "./materials";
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
  return body+reflection/(1.+.52*max(reflection.r,max(reflection.g,reflection.b)));
}

// Curved cover glass catches fixed studio reflections, separate from the
// moving highlights in the fluid. The centre stays optically clear.
vec3 cover(vec2 p,float radius) {
  float edge=1.-radius;
  float sky=beam(p.y-.29,.31)*abs(p.x);
  float foot=beam(p.y+.56,.23)*abs(p.x);
  float crown=beam(p.x-.11,.29)*max(p.y,0.);
  float base=beam(p.x+.08,.48)*max(-p.y,0.);
  vec3 blue=mix(ice,tint,.22);
  vec3 source=blue*sky+amber*(foot+crown+.58*base);
  vec3 shine=source*(.54*beam(edge-.022,.012)+.32*beam(edge-.068,.022));
  shine+=source*.30*beam(edge-.065,.13)*light.x;
  shine+=vec3(.86,.94,1.)*sky*beam(edge-.077-.027*p.y,.009);
  shine+=ivory*(foot+.94*crown+.61*base)*beam(edge-.036+.009*p.x,.008);
  shine+=blue*.10*spot((p-vec2(-.48,.62))/vec2(.42,.17));
  shine+=ivory*.27*spot((p-vec2(.12,.947))/vec2(.12,.027));
  return shine;
}
void main() {
  vec2 p=((vUv-.5)*vec2(1200.,660.)/fit-vec2(0.,39.))/212.;
  float radius=length(p);
  if(radius>1.+pixel) discard;
  float sd=field(vec3(p,0.),0.);
  float shadow=field(vec3(p-vec2(-.045,-.066),0.),0.);
  // Recessed opal diffuser with the same amber key and blue fill as FF-01.
  float edge=1.-radius;
  float lamp=spot((p-vec2(-.032,-.11))/vec2(.72,.64));
  vec3 blue=mix(ice,tint,.28);
  vec3 milk=vec3(.016,.025,.042)+blue*.089*beam(radius-.79,.21);
  milk+=vec3(.96,.59,.28)*lamp*(.91+.19*light.y);
  milk+=ivory*.54*lamp*lamp;
  milk+=blue*.24*spot((p-vec2(.66,.28))/vec2(.42,.71));
  milk+=amber*.21*spot((p-vec2(-.6,-.49))/vec2(.4,.46));
  milk*=smoothstep(.0,.19,edge)*.64+.36;
  float penumbra=max(0.,shadow+.085);
  milk*=1.-.30*exp(-52.*penumbra*penumbra)-.13*exp(-max(0.,sd)*16.);
  vec3 color=milk;
  if(sd < pixel) {
    vec3 q=vec3(p,.45);
    float dist=.45;
    for(int i=0;i<STEPS;i++) {
      dist=field(q,1.);
      if(dist<.0006 || q.z<-.09) break;
      q.z-=dist;
    }
    vec3 n=normalAt(q);
    float coverage=1.-smoothstep(-pixel*.84,pixel*.84,sd);
    color=mix(milk,ferrofluid(q,n),coverage);
  }
  color+=cover(p,radius);
  float mask=1.-smoothstep(1.-.6*pixel,1.+.6*pixel,radius);
  result=vec4(color*mask,mask);
}`;

export function floating(d: Device, get: () => VisualizerSceneOptions, drop: Suspension, art?: VisualizerPanelArt): Render {
  const g = d.gl;
  const panel = d.layer(c => {
    // Fit the shared stage lighting to the narrower round enclosure.
    c.save();
    c.translate(600, 0);
    c.scale(.62, 1);
    c.translate(-600, 0);
    stage(c, d.accent, 623);
    c.restore();
    glow(c, 600, 628, 347, 28, "#000e #0007 #0000");
    glow(c, 399, 630, 144, 24, "#ffb44b56 #c78a421f #0000");
    glow(c, 782, 627, 134, 27, d.accent+"39 "+d.accent+"16 #0000");
    if (art) c.drawImage(art.panel, 300, 0, 600, 660);
    else {
      glow(c, 600, 291, 278, 278, "#fff #eee #adb1b8");
      oval(c, 600, 291, 222, 222, "#bf995c");
    }
    // Opaque gasket behind the feathered glass edge prevents the white
    // diffuser in the baked panel from bleeding through at fractional sizes.
    oval(c, 600, 291, 213.7, 213.7, "#251913");
    c.globalCompositeOperation = "screen";
    glow(c, 365, 395, 121, 140, "#ffa45b45 #f5964717 #0000");
    glow(c, 833, 165, 104, 160, d.accent+"55 "+d.accent+"17 #0000");
    glow(c, 630, 78, 123, 58, "#ffd18970 #ffb5441c #0000");
    glint(c, 630, 74, 54, .82);
    glint(c, 756, 446, 29, .61);
    glow(c, 494, 570, 98, 16, "#ffd89265 #ff99330b #0000");
  });
  const steps = [18, 28, 38][d.tier];
  const program = d.program(FULLSCREEN_VERTEX, fragment.replace("STEPS", String(steps)), ["fit", "lobes[0]", "pixel", "tint", "ripple", "light"]);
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
    g.uniform1f(u.pixel, 1 / (212 * d.scale));
    g.uniform3f(u.tint, (rgb >> 16)/255, ((rgb >> 8)&255)/255, (rgb&255)/255);
    g.drawArrays(g.TRIANGLES, 0, 3);
  };
}
