// Bake only the spatial frequencies of the clouds. The moving camera, theme
// and exposure are applied to the scalar channels when the sky is sampled.
export const cloudMap = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
float hash(vec2 p){
  vec3 r=fract(p.xyx*vec3(.1031,.1030,.0973));
  r+=dot(r,r.yzx+33.33);
  return fract((r.x+r.y)*r.z);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
}
float fbm(vec2 p){
  float a=.47, v=0.;
  for(int i=0;i<8;i++){
    v+=a*(noise(p)-.5);
    p=mat2(1.66,1.23,-1.23,1.66)*p+vec2(3.7,11.1);
    a*=.56;
  }
  return v;
}
void main(){
  vec2 p=(vUv-.5)*vec2(3.2,2.);
  float r=length(p);
  vec2 warp=vec2(fbm(p*4.1),fbm(p*4.3+18.));
  vec2 q=p+.19*warp;
  float n=fbm(q*9.);
  float lace=fbm(q*26.+3.*n);
  float x=abs(q.x);
  float y=q.y+.075;
  float ridge=y-.59*x+.065*sin(11.*q.x)+.09*n;
  float second=y+.48*x-.095*sin(9.*q.x)+.12*n;
  float d=min(abs(ridge),abs(second)*1.45);
  float gas=exp(-d*9.)+1.15*exp(-d*46.);
  float cloud=exp(4.6*n+1.9*lace)*(.021+gas*.21);
  float knots=pow(max(0.,.5+lace+n*.8),5.)*exp(-d*18.);
  float veil=smoothstep(.085,.39,r)*(1.-smoothstep(.65,1.35,r));
  float dust=pow(hash(gl_FragCoord.xy),18.)*min(1.,cloud*1.5);
  result=vec4(veil*cloud,veil*(knots+.48*dust),veil*exp(-d*4.)*(.44+n),1.);
}`;

export const skyFragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
uniform sampler2D uMap;
uniform vec4 uCamera;
uniform vec4 uLight;
uniform vec3 uAccent;
uniform float uOpacity;
void main(){
  vec2 p=(vUv-.5)*vec2(uCamera.z,1.)-uCamera.xy*.78;
  float r=length(p);
  float t=uCamera.w;
  float magnify=1.+.044*sin(t*.37)+.019*uLight.x;
  vec2 uv=.5+p/(vec2(3.2,2.)*magnify);
  uv+=vec2(.012*sin(t*.3),.009*cos(t*.41));
  vec3 f=texture(uMap,uv).rgb;
  // Parallax between a slow, distant cloud and the near dust curtains.
  vec2 nearUV=.5+(p-uCamera.xy*.19)/(vec2(3.2,2.)*(1.36+.13*sin(t*.66)));
  vec3 veil=texture(uMap,nearUV).rgb;
  float side=smoothstep(-.22,.22,p.x);

  float blue=smoothstep(.02,.5,uAccent.b-max(uAccent.r,uAccent.g*.88));
  vec3 cold=mix(uAccent,vec3(.09,.91,1.),blue*.66);
  vec3 deep=mix(uAccent,vec3(.16,.31,1.),blue*.65);
  vec3 pigment=mix(cold,deep,side);
  vec3 gas=pigment*(.57*f.r+.13*f.b)+mix(mix(uAccent,vec3(1.,.72,.45),.55),mix(uAccent,vec3(1.),.49),side)*f.g*1.23;
  gas*=1.-.46*veil.r;
  gas+=(pigment*(.38*veil.r+.14*veil.b)+mix(uAccent,vec3(1.),.49)*veil.g)*smoothstep(.11,.54,r);
  vec3 col=gas*uLight.z*(.84+.26*uLight.y+.13*uLight.x);
  col+=(.005+.036*uAccent)*(.6+.4*exp(-r*2.));
  col*=uOpacity;
  result=vec4(col,max(col.r,max(col.g,col.b)));
}`;

// Distant dust and pinpoints are generated from vertex ID. The radial phase
// advances by distance travelled, so the stars coast, stop and resume with the pilot.
export const dustVertex = `#version 300 es
precision highp float;
uniform vec4 uView;
uniform vec4 uFlight;
uniform vec4 uPower;
uniform vec3 uAccent;
out vec2 p;
flat out vec3 tint;
flat out float core;
flat out float ray;
flat out float sparkle;
float hash(uint x){
  uint v=x+12345u;
  v ^= v >> 16; v *= 0x7feb352du; v ^= v >> 15; v *= 0x846ca68bu; v ^= v >> 16;
  return float(v)/4294967296.;
}
void main(){
  uint id=uint(gl_VertexID/6);
  float angle=hash(id)*6.2831853;
  float seed=hash(id+14002u);
  float depth=hash(id+28004u);
  float flight=hash(id+42006u)+uFlight.x*(.019+.08*depth);
  float stage=fract(flight);
  vec2 dir=vec2(cos(angle),sin(angle));
  // Spread the far plane uniformly by area. Each star keeps its transverse
  // offset throughout the pass and picks a new one only while invisible.
  float offset=sqrt(hash(id+56008u+uint(floor(flight))*104729u));
  float radius=offset*(.17+1.96*pow(stage,1.6));
  float scale=uView.w;
  vec2 centre=uFlight.yz;
  vec2 head=centre+dir*radius*uView.z;
  float hero=pow(seed,19.)*smoothstep(.06,.38,stage);
  float close=pow(seed,67.)*smoothstep(.16,.83,radius);
  float brightness=(.27+.73*depth)*(.66+.34*sin(97.*seed+uFlight.x*4.));
  float warm=step(.89,hash(id+84012u));
  vec3 ice=mix(uAccent,vec3(1.),.14+.39*seed);
  tint=mix(ice,vec3(1.,.63,.32),warm)*brightness*uPower.x;
  tint*=smoothstep(0.,.1,stage)*(1.-smoothstep(.88,1.,stage))*(1.+.38*uPower.y);
  core=scale*(.29+.36*stage+.63*hero+close*6.3);
  float blue=smoothstep(.1,.52,uAccent.b-max(uAccent.r,uAccent.g*.88));
  tint=mix(tint,tint*vec3(.43,1.47,1.23),blue*(1.-warm)*step(.49,depth)*hero);
  tint*=1.+close*.82;
  ray=radius*(.72+seed*seed*11.+hero*22.+close*35.)*scale*min(2.2,uFlight.w);
  sparkle=hero*warm*uPower.z;
  float extent=1.1+core*(3.+11.*sparkle+hero*4.);
  int j=gl_VertexID%6;
  vec2 corner=vec2((j==1||j==4||j==5)?1.:0.,(j==2||j==3||j==5)?1.:0.);
  p=mix(vec2(-ray-extent,-extent),vec2(extent),corner);
  vec2 pos=head+dir*p.x+vec2(-dir.y,dir.x)*p.y;
  gl_Position=vec4(pos/uView.xy*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
}`;

export const dustFragment = `#version 300 es
precision highp float;
in vec2 p;
flat in vec3 tint;
flat in float core;
flat in float ray;
flat in float sparkle;
out vec4 result;
void main(){
  float d=length(vec2(p.x-clamp(p.x,-ray,0.),p.y));
  float fade=1.-smoothstep(0.,ray+.1,-p.x);
  float hot=smoothstep(.84,2.3,core);
  float a=clamp(core*(.28+.72*fade)+.46-d,0.,1.)*(.14+.86*fade);
  a+=hot*exp(-d/(core*1.75))*.74*fade;
  float r=length(p)/core;
  a+=.21*exp(-r*.58)+sparkle*(exp(-min(abs(p.x),abs(p.y))*2.-r*.28)+.45*exp(-r*.22));
  vec3 rgb=tint*a+hot*length(tint)*mix(tint/max(length(tint),.001),vec3(1.),.54)*exp(-r*.85);
  float heroExtent=11.*sparkle+4.*hot;
  rgb*=1.-smoothstep(1.7+heroExtent,3.+heroExtent,d/core);
  rgb=1.-exp(-rgb);
  result=vec4(rgb,max(rgb.r,max(rgb.g,rgb.b)));
}`;
