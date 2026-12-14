import { gradientShader } from "../auroraPalette";

export const spectrumFragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
uniform highp sampler2D field;
uniform vec4 view;
uniform vec4 look;
uniform vec4 audio;
uniform vec4 stars;
uniform vec3 accent;
uniform int radial;
${gradientShader}
const float tau=6.2831853;
float hash(float x){return fract(sin(x*65.37+12.4)*19763.345);}
float beam(float d,float w){return exp(-abs(d)/max(w,.0001));}
vec2 band(int i,int n){
  int index=radial==1?(i+n)%n:clamp(i,0,n-1);
  return texelFetch(field,ivec2(index,0),0).rg;
}
void main(){
  vec2 p=(vUv-.5)*view.xy/min(view.x,view.y);
  bool ring=radial==1;
  float n=stars.x;
  float pixel=1./min(view.x,view.y);
  float r=length(p);
  float x=ring?fract(atan(p.x,p.y)/tau+1.):vUv.x;
  float base=ring?(.179+.012*audio.x+.004*audio.w)*look.y:.084;
  float y=ring?r-base:vUv.y-base;
  float unit=ring?.47-base:.79*look.y;
  float pos=x*n;
  int i=int(floor(pos));
  float col=fract(pos)-.5;
  float width=ring?clamp(.185*stars.y,.075,.42):.355;
  float aa=ring?pixel*n/(max(r,.06)*tau):n/view.x;
  float crossBar=1.-smoothstep(width-aa*.5,width+aa*.5,abs(col));
  vec2 value=band(i,int(n));
  float h=max(.003,value.x*unit), peak=max(h,value.y*unit);
  float phase=ring?.5-.5*cos(tau*x):x;
  vec3 dye=mix(accent,auroraColour(phase),uMix);
  vec3 ice=mix(dye,vec3(.78,.95,1.),.55);
  float gain=clamp(y/h,0.,1.);
  float lit=smoothstep(-pixel,pixel,y)*(1.-smoothstep(h-pixel,h+pixel,y));
  float ribs=1.-.22*smoothstep(.29,.46,abs(fract(y*min(view.x,view.y)/5.)-.5));
  vec3 c=dye*(.21+.78*gain)*crossBar*lit*mix(1.,ribs,min(1.,look.z));
  c+=ice*beam(h-y,1.3*pixel)*crossBar*1.42;
  c+=ice*beam(peak-y,1.1*pixel)*crossBar*.97;
  // Interpolate a smooth envelope, leaving the measured bar and peak intact.
  float avg=0., weights=0.;
  for(int j=-4;j<=4;j++){
    float d=float(j)-col;
    float w=exp(-.24*d*d);
    avg+=w*band(i+j,int(n)).x;
    weights+=w;
  }
  avg*=unit/weights;
  float halo=beam(y-avg,.054)*.22+beam(y-h,.026)*.10+lit*.095;
  float glow=(.8+.35*audio.w)*stars.z;
  c+=dye*halo*glow;
  float silk=avg+.012;
  c+=ice*beam(y-silk,pixel)*look.z*.33;
  c+=dye*beam(y-silk,.015)*.1*look.z;
  float dotY=fract(hash(float(i))+view.z*(.1+.15*hash(float(i)+71.)));
  float mote=beam(y-h-dotY*.154,.002)*(1.-dotY)*smoothstep(.16,.55,value.x);
  c+=ice*mote*beam(col,.09)*look.z*.46;
  c+=ice*beam(y,pixel)*1.18+dye*beam(y,.024)*.32*glow;
  if(ring){
    float tick=smoothstep(.25,.85,cos(tau*x*96.));
    c+=dye*beam(y+.021,pixel)*(.2+.46*tick);
    c+=ice*beam(y+.041,pixel)*(.16+.58*pow(max(0.,cos(tau*x*3.-view.z*.52)),14.));
    c+=dye*smoothstep(0.,base,r)*.084*(1.-smoothstep(-.01,.01,y));
    c+=dye*beam(r-.045-.015*audio.x,.042)*.13*audio.x;
  } else {
    c+=dye*beam(-y,.031)*step(y,0.)*crossBar*.27;
    c*=smoothstep(0.,.042,vUv.y);
  }
  vec3 colOut=pow(1.-exp(-c*look.x*1.48),vec3(.69))*look.w;
  result=vec4(colOut,max(colOut.r,max(colOut.g,colOut.b)));
}`;
