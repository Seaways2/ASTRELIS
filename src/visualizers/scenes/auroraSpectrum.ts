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
  float base=ring?(.179+.012*audio.x+.002*audio.w)*look.y:.132;
  float y=ring?r-base:vUv.y-base;
  float unit=ring?.47-base:.75*look.y;
  float pos=x*n;
  int i=int(floor(pos));
  float col=fract(pos)-.5;
  float width=ring?clamp(.185*stars.y,.075,.42):.355;
  float aa=ring?pixel*n/(max(r,.06)*tau):n/view.x;
  float crossBar=1.-smoothstep(width-aa*.5,width+aa*.5,abs(col));
  vec2 value=band(i,int(n));
  float h=max(.003,value.x*unit), peak=max(h,value.y*unit);
  float phase=ring?.5-.5*cos(tau*x):x;
  vec3 dye=mix(pow(accent,vec3(1.75)),auroraColour(phase),uMix);
  vec3 ice=mix(dye,vec3(1.),.45);
  float gain=clamp(y/h,0.,1.);
  float lit=smoothstep(-pixel,pixel,y)*(1.-smoothstep(h-pixel,h+pixel,y));
  float ribs=1.-.22*smoothstep(.29,.46,abs(fract(y*min(view.x,view.y)/5.)-.5));
  // A bevel facing the key light, a shaded return and a narrow specular edge.
  float face=col/width;
  float shade=1.-.65*smoothstep(.36,.68,face);
  float spec=beam(face+.58,max(.08,.42*aa/width));
  vec3 c=dye*(.17+.92*gain)*crossBar*lit*shade*mix(1.,ribs,min(1.,look.z));
  c+=ice*spec*lit*crossBar*(.13+.43*gain);
  float cap=beam(h-y-1.65*pixel,1.4*pixel)*crossBar;
  c+=ice*cap*(.5+.32*face);
  float side=beam(face-.85,.13)*crossBar*lit;
  c+=dye*side*.36;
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
    // Recessed glass with a thin, inclined dust lane around the central glint.
    float lens=base-.041;
    float z=sqrt(max(0.,1.-r*r/(lens*lens)));
    vec3 normal=vec3(p/lens,z);
    float glint=pow(clamp(dot(normal,normalize(vec3(-.44,.71,.55))),0.,1.),24.);
    float fresnel=pow(1.-z,2.);
    float inside=1.-smoothstep(lens-pixel,lens+pixel,r);
    c*=1.-.75*inside;
    c+=inside*(dye*(.025+.45*fresnel)+ice*.21*glint);
    float rim=beam(y+.009,.004);
    c+=rim*ice*(.25+.6*max(0.,cos(tau*x+.72)));
    vec2 axis=mat2(.966,-.259,.259,.966)*p;
    axis.y*=2.65;
    float orbit=length(axis)-lens*.66;
    float phaseDust=atan(axis.y,axis.x+.00001)-view.z*.56;
    float grains=pow(max(0.,cos(phaseDust*48.)),6.);
    float shimmer=.32+.68*pow(max(0.,cos(phaseDust*3.)),8.);
    float front=1.-smoothstep(-.08,.08,axis.y);
    c+=inside*look.z*shimmer*(.24+.76*front)*
       (ice*beam(orbit,pixel*1.8)*grains+dye*beam(orbit,.011)*.26);
    c+=ice*beam(min(abs(p.x),abs(p.y)),pixel)*beam(r,.024)*.39*look.z;
    c+=ice*beam(r,.006)*(.55+audio.w)*look.z;
    c+=dye*beam(r,.031)*(.32+.48*audio.x)*glow;
  } else {
    // A foreshortened reflection fades into the floor away from the foot.
    float floorY=max(0.,-y);
    float mirror=step(y,0.)*(1.-smoothstep(.0,.125,floorY));
    float reflected=1.-smoothstep(-.009,.01,floorY-h*.29);
    float ripple=sin(284.*floorY+view.z+x*9.)*.015;
    float glass=1.-smoothstep(width-.07,width+.07+floorY,abs(col+ripple));
    c+=dye*mirror*reflected*(.075+.58*glass*shade);
    c+=ice*mirror*glass*beam(floorY-h*.29,.003)*.39;
    float sweep=pow(max(0.,cos(tau*x-view.z*.68)),36.);
    c+=ice*beam(y,.004)*sweep*glow;
    c+=dye*beam(y,.09)*sweep*.22*glow;
  }
  vec3 colOut=pow(1.-exp(-c*look.x*1.24),vec3(.69))*look.w;
  result=vec4(colOut,max(colOut.r,max(colOut.g,colOut.b)));
}`;
