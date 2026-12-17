import { gradientShader } from "../auroraPalette";
export const AURORA_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec4 uFlow; // phase, stereo drift, curl, aspect
uniform vec4 uAudio; // bass, mids, treble, beat
${gradientShader}
uniform vec3 uA, uB, uC;
uniform float uGlow,uSpan,uEnergy;
uniform int uLayers;
uniform bool uPaper;

float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031,.11369,.13787));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y)*q.z);
}
float noise(vec2 x) {
  vec2 i=floor(x), f=fract(x);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
}
float billow(vec2 p) {
  float v=0., amp=.58;
  for(int i=0;i<6;i++) {
    if(i>=uLayers) break;
    v+=amp*noise(p);
    p=mat2(1.68,1.24,-1.24,1.68)*p+9.7;
    amp*=.51;
  }
  return v;
}
vec2 whirl(vec2 p,vec2 center,float twist,float falloff) {
  vec2 d=(p-center)*vec2(uFlow.w,1.);
  float a=twist*exp(-dot(d,d)*falloff);
  float c=cos(a),s=sin(a);
  return center+mat2(c,s,-s,c)*d/vec2(uFlow.w,1.);
}
float bell(float x) {return exp(-x*x);}

// A translucent folded sheet. The near edge is a narrow luminous seam,
// the back edge fades through fine strands into the background.
vec3 silk(float d,float width,float grain,float sheen,vec3 dye) {
  float z=d/width;
  float edge=abs(z);
  float aa=max(.0035,.33*fwidth(z));
  float rim=exp(-edge/(.008+aa))*.014/(.008+aa);
  float body=bell(z*.94)*(.27+.73*smoothstep(-.19,.07,z));
  float warp=z+grain*.72;
  vec3 normal=normalize(vec3(dFdx(z),dFdy(z),.011));
  float tilt=abs(dot(normal,normalize(vec3(.69,-.38,.55))));
  float fibre=noise(vec2(warp*7.5,grain*2.));
  float streak=noise(vec2(warp*32.+fibre*2.,grain*6.));
  float glint=bell((warp-.13+fibre*.11)*11.)*(.42+tilt);
  float silkNoise=noise(vec2(warp*19.,grain*2.));
  float thread=bell((warp-.32)*22.)+.54*bell((warp-.83)*34.);
  // Broad folds carry the sheet; fibres and streaks only texture it, so it
  // reads as silk rather than marbled ink.
  float folds=.5+.38*sin(warp*5.+grain*4.)+.4*fibre+.09*silkNoise+.12*streak;
  folds=max(.025,folds);
  float halo=exp(-edge*2.5)*uGlow;
  vec3 light=dye*(body*(folds+.28*thread)+.075*halo);
  light+=mix(dye,vec3(1.),.32)*(rim*(.74+grain+tilt*tilt)+(.31*thread+.85*glint)*body)*sheen;
  return light;
}
void main() {
  float t=uFlow.x;
  float bass=uAudio.x, mid=uAudio.y, high=uAudio.z, beat=uAudio.w;
  float curl=uFlow.z;
  vec2 p=vUv;
  p.x+=uFlow.y*.035;
  p=whirl(p,vec2(.265+.04*sin(t*.59),.50+.042*sin(t*.8)+.026*mid),curl*(2.48+.46*sin(t*.9)+.17*bass),26.);
  p=whirl(p,vec2(.74+.05*cos(t*.47),.68+.035*cos(t)),curl*(-2.65+.45*sin(t*.62)-.14*beat),39.);
  p=whirl(p,vec2(.79+.034*sin(t*.73),.27+.03*cos(t*.8)),curl*(2.7+.52*cos(t*.7)+.10*mid),56.);
  vec2 q=p*vec2(uFlow.w,1.);
  vec2 drift=vec2(-.19*t,.09*t);
  float n=noise(q*2.7+drift);
  float m=noise(q*3.5+vec2(n*.95+.13*t,n-.1*t));
  float grain=billow(q*vec2(4.,9.)+vec2(-t*.34+n,m)*1.35);
  p+=vec2(n*.108,m*.105+grain*.012)*curl*(.83+.4*mid);
  float x=p.x, y=p.y;
  float a=6.283185*(x-.046)+.42*sin(t*.51);
  float crest=.531+(.12+.027*bass)*sin(a)+.038*sin(2.*a+.56*t);
  float width=.147+.063*cos(a-1.5)+.027*sin(13.*x-t)+.022*mid;
  float lower=.267+.07*sin(6.7*x+2.22+.46*sin(t*.6))+.048*sin(14.*x-t*.42);
  float hue=clamp(x+.09+.13*n+.073*sin(a+t*.45)+.08*(y-.5),0.,1.);
  vec3 mainDye=mix(mix(uA,uB,smoothstep(.18,.64,hue)),uC,smoothstep(.62,1.,hue));
  vec3 lowDye=mix(uA,uB,smoothstep(.18,.8,hue));
  hue=clamp(.5+(hue-.5)*uSpan,0.,1.);
  mainDye=mix(mainDye,auroraColour(hue),uMix);
  lowDye=mix(lowDye,auroraColour(hue),uMix);
  float sheen=.48+.52*bell((x-.36)*5.)+.62*bell((x-.71)*7.)+.38*high+.08*beat;
  vec3 col=silk(y-crest,max(.065,width),grain,sheen,mainDye);
  col+=.47*silk(crest+width*.98+.055*n-y,width*.78,m,sheen*.65,mix(mainDye,uB,.38*(1.-uMix)));
  col+=.61*silk(lower-y,.118+.035*sin(a+t),m,.74,lowDye);
  col+=.31*silk(y-lower+.123+.05*n,.16,grain,.26,mix(lowDye,mainDye,.48));
  col+=.33*silk(y-crest-.115*sin(9.*x+t)-.08*n,.09,grain+m,.42,mix(mainDye,uA,.17*(1.-uMix)));
  // Light grazing the back of the crest and a distant veil above the trough.
  float veil=.79+.106*sin(6.4*x+.57*t)+.041*m;
  col+=silk(veil-y,.125,grain,.26,mix(uB,mainDye,.62+.38*uMix))*.34*bell((x-.79)*5.);
  col+=silk(y-lower+.067+.025*sin(17.*x+.42*t),.12,grain,.43,lowDye)*.36;
  col+=mainDye*(.019+.032*uGlow)*bell((y-crest)*3.4)*(.73+n);
  float fade=smoothstep(0.,.14,vUv.y)*smoothstep(0.,.13,1.-vUv.y);
  // Let the corners fall to dark so the sheet floats in the frame.
  vec2 v=(vUv-.5)*vec2(1.18,1.5);
  float vignette=1.-.86*smoothstep(.22,.8,length(v));
  vignette*=smoothstep(0.,.1,vUv.x)*smoothstep(0.,.1,1.-vUv.x)*.35+.65;
  col*=fade*vignette*(1.12+.3*grain+.28*mid)*(.74+.42*uEnergy);
  // A soft black point: the faint fill between sheets drops to the
  // background, leaving dark space between the folds.
  col=max(vec3(0.),col-.045*(1.-.5*vignette))*1.08;
  vec3 rgb=pow(1.-exp(-max(col,vec3(0.))*1.75),vec3(.68));
  rgb=clamp(rgb+(hash(gl_FragCoord.xy)-.5)/255.,0.,1.);
  float alpha=max(rgb.r,max(rgb.g,rgb.b));
  outColor=uPaper ? vec4(rgb+vec3(.023,.042,.075)*(1.-alpha),1.) : vec4(rgb,alpha);
}`;
