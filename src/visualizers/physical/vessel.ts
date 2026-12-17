import { stage, trim, glint, nameplate, box, glow, grad, grain, brass, pin, foot, type Paint } from "./materials";

export function vessel(c: Paint, accent: string, panel?: ImageBitmap, logo?: ImageBitmap) {
  stage(c,accent,612);
  if (panel) {
    c.drawImage(panel, 0, 488, 1200, 140);
  } else {
    glow(c, 600, 610, 590, 48, "#000f #000a #0000");
    for (const x of [184, 1016]) foot(c, x, 593, 104);
    box(c, 89, 526, 1022, 76, 25, grad(c, 89, 0, 1022, 0, "#070607 #885c3c #2c2826 #0e1012 #111316 #1e2025 #38393a #141517 #14171d #4b5360 #070708"), "#130d09", 3);
    grain(c, 89, 526, 1022, 76, .076);
    box(c, 96, 589, 1008, 10, 5, grad(c, 0, 589, 0, 10, "#0000 #0007"));
    box(c, 90, 522, 1020, 18, 11, grad(c, 90, 0, 1020, 0, brass), "#1a120a");
    box(c, 91, 525, 1018, 9, 5, grad(c, 91, 0, 1018, 0, "#4c2e0c #1b181a #8d6130 #efc07e #515364 #171921 #482d19"));
    trim(c,101,592,998,.9);
    trim(c,108,541,984,.7);
    for (const x of [188, 1012]) {
      pin(c,x,568,12);
      glint(c,x-5,562,21,.75);
    }
    nameplate(c,"FF-01",568,logo,932);
    glow(c, 668, 541, 180, 5, "#ffd090a1 #fcd07630 #0000");
  }
  box(c, 82, 28, 1036, 501, 106, grad(c, 0, 28, 0, 501, "#050911 #111926 #342c2c #614536 #0d0d10"), "#201b17", 3);
  c.save(); c.clip();
  glow(c, 595, 390, 520, 343, "#fffde5 #ffd397 #e6914d7f #0000");
  glow(c, 905, 301, 322, 337, accent + "2b " + accent + "0d #0000");
  for (const side of [0, 1]) {
    c.save(); if (side) { c.translate(1200, 0); c.scale(-1, 1); }
    glow(c, 132, 240, 74, 271, "#99c3fc4f #679ee51d #0000");
    glow(c, 137, 381, 73, 160, "#ffb87788 #ff923c20 #0000"); c.restore();
  }
  glow(c,587,378,310,183,"#fffde9 #ffe1a994 #ffbd6500");
  c.restore();
  box(c, 108, 427, 984, 84, 43, grad(c, 0, 427, 0, 84, "#070508 #010104 #090813 #020207 #130f10"), "#68492b");
  box(c, 110, 447, 980, 51, 22, grad(c, 110, 0, 980, 0, "#010307 #321e14 #0000 #0000 #0000 #1e2634 #0000"));
  glow(c,600,495,469,9,"#000d #0009 #0000");
  glow(c,540,469,345,40,"#000c #0008 #0000");
  for (const x of [148,209,366,507,777,996,1043]){
    const w=x===507?67:32;
    glow(c,x,463,w,41,"#fff0c032 #ffa05a22 #0000");
    glow(c,x,478,w*.42,9,"#fedda690 #ffdb850d #0000");
  }
}



// Rounded optical wall. Rays near the rim cross a thicker layer and
// sample a compressed, slightly separated reflection of the chamber.
export const glassFragment=`#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
uniform sampler2D scene;
uniform vec2 fit;
uniform float eco;
float fall(float x,float w){return exp(-abs(x)/w);}
float beam(float x,float w){return exp(-x*x/(w*w));}
void main(){
  vec2 unit=vec2(1200.,-660.)/fit;
  vec2 p=(vUv-.5)*unit+vec2(0.,51.5);
  vec2 box=abs(p)-vec2(412.,144.5);
  float edge=106.-(length(max(box,0.))+min(max(box.x,box.y),0.));
  vec4 original=texture(scene,vUv);
  // Resolve the chamber interior only. Keep the engraving and the glass rim sharp.
  if(edge>83. && p.y>-145.){
    vec2 px=mix(.46,.57,eco)/vec2(textureSize(scene,0));
    vec4 tap=texture(scene,vUv+px)+texture(scene,vUv-px)
            +texture(scene,vUv+vec2(px.x,-px.y))+texture(scene,vUv+vec2(-px.x,px.y));
    original=mix(original,tap*.25,.72*smoothstep(83.,95.,edge));
  }
  if(edge<0.||edge>83.){result=original;return;}
  vec2 n=normalize(max(box,vec2(.001)))*sign(p);
  vec2 uv=n/unit;
  float a=atan(n.y,n.x);
  float radius=smoothstep(0.,16.,edge)*(1.-smoothstep(14.,42.,edge));
  vec2 offset=uv*(radius*31.+5.*sin(edge*.46)*fall(edge,19.));
  vec2 t=vUv-offset;
  vec3 base=texture(scene,t).rgb;
  if(eco<.5){
    base.r=texture(scene,t-uv*1.5*radius).r;
    base.b=texture(scene,t+uv*1.5*radius).b;
    base+=.32*texture(scene,t-uv*vec2(16.)).rgb*radius;
  }
  vec3 amber=vec3(1.,.57,.235), ice=vec3(.43,.69,1.);
  float side=n.x*n.x;
  float warp=sin(a*5.+p.y*.019+p.x*.008);
  float key=beam(p.x-118.,114.)+beam(p.x+379.,63.)+beam(p.x-406.,52.);
  float cold=beam(p.y+115.,87.)+beam(p.y-37.,26.);
  float warm=beam(p.y-134.,26.)+beam(p.y-206.,45.);
  float k=mix(key,cold+warm,side);
  vec3 source=mix(ice,amber,smoothstep(-.48,.56,warp+warm-cold+.7*key));
  vec3 light=base*(1.-.62*beam(edge-13.,11.));
  float facet=sin(a*8.+.013*p.x+.025*p.y);
  float shell=beam(edge-3.,2.6)*.34+beam(edge-9.,.98)*.56;
  shell+=fall(edge-19.-3.*warp,1.8)*.4+fall(edge-30.-6.*facet,2.9)*.16;
  light+=source*shell*(.18+1.35*k+.19*facet);
  light+=mix(ice,amber,.5+.45*warp)*(.06+.3*k)*beam(edge-4.,13.);
  light+=vec3(1.,.93,.77)*k*fall(edge-7.-2.*warp,1.22);
  light+=ice*side*beam(p.y+108.,64.)*(1.7*beam(edge-29.-2.*facet,5.)+.46*beam(edge-40.,9.));
  light+=vec3(1.,.93,.81)*side*beam(p.y+98.,52.)*beam(edge-29.-2.*facet,2.5);
  light+=amber*.62*side*warm*beam(edge-13.,7.);
  light+=vec3(1.,.76,.46)*1.9*beam(p.x-112.,23.)*fall(edge-8.,3.);
  light+=amber*.6*beam(p.x-112.,67.)*fall(edge-9.,8.);
  light+=mix(vec3(1.,.78,.59),ice,side)*(.12+.16*k)*fall(edge-1.25,.72);
  light+=vec3(1.,.89,.71)*side*beam(p.y-85.,37.)*beam(edge-14.,1.25);
  light+=ice*(.034+.11*cold)*beam(edge-48.,9.)*max(0.,.5+.5*facet);
  result=vec4(light,original.a);
}`;
