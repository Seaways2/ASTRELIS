// All coordinates are in units of the short edge, with +y pointing up.
const common = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 result;
uniform sampler2D field;
uniform vec4 view; // size, time, rotation
uniform vec4 audio; // bass, mid, high, flash
uniform vec4 look; // intensity, extent, detail, opacity
uniform vec4 point; // normalized pointer, presence, hold
uniform vec4 motion; // beat radius, strength, glow, speed phase
uniform vec4 waves[4];
uniform vec3 accent;
uniform vec4 stars; // density, size, glints, quality
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float sq(float x){return x*x;}
float gauss(float x){return exp(-x*x);}
float noise(vec2 p){return textureLod(field,(p+.5)/512.,0.).r;}
float fractal(vec2 p){
  float a=.47,f=0.;
  for(int i=0;i<7;i++){
    f+=a*(noise(p)-.5);
    p=mat2(1.63,1.26,-1.26,1.63)*p+31.;
    a*=.57;
  }
  return f;
}
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
vec3 sparkles(vec2 p,float cells,float odds,float size){
  vec2 grid=p*cells, id=floor(grid);
  vec4 seed=textureLod(field,(id+.5)/512.,0.);
  vec2 q=fract(grid)-.5-.55*(seed.xy-.5);
  float rare=pow(seed.w,9.);
  float t=(.81+.19*sin(93.*seed.z+view.z*(.9+seed.w*2.7)));
  float r=length(q);
  float k=size*(.36+.85*rare)*stars.y;
  float core=gauss(r/k);
  float crossLight=exp(-r*9.-min(abs(q.x),abs(q.y))*103.);
  float halo=exp(-r*13.)*rare*.41*motion.z;
  vec3 color=mix(vec3(.43,.65,1.),vec3(1.,.78,.5),step(.85,seed.y));
  return (color*(core+halo+rare*crossLight*stars.z)+core*.53)*smoothstep(1.-odds,1.,seed.z)*t*(.72+audio.z*.55);
}
vec2 space(){return (vUv-.5)*view.xy/min(view.x,view.y);}
vec2 pointerDelta(){return (vUv-vec2(point.x,1.-point.y))*view.xy/min(view.x,view.y);}
vec4 light(vec3 c,float alpha){
  vec3 rgb=1.-exp(-max(c,vec3(0.))*look.x);
  return vec4(rgb,max(alpha,max(rgb.r,max(rgb.g,rgb.b))))*look.w;
}
`;

// Gas and stars share a four-arm centreline in disk space. Projection
// foreshortens the 90-degree separation along the minor axis.
const spiral = `
const float arms=4.;
const float roll=.395;
const float tiltCos=1./2.04;
const float zoom=1.095;
const float perspectiveFactor=.1;
float winding(float r){return 2.44-2.91*r-.83*log(1.+6.*r);}
`;

export const galaxyFragment = common+spiral+`
void main(){
  vec2 p=space();
  vec2 delta=pointerDelta();
  float pull=min(point.z,1.5)*gauss(length(delta)*7.)*(.16+.08*point.w)*smoothstep(.055,.23,length(p));
  p+=delta*pull;
  float swell=0.;
  for(int i=0;i<4;i++){
    vec2 d=p-waves[i].xy;
    float front=(length(d)-waves[i].z)*18.;
    float weight=waves[i].w*gauss(front);
    p-=d/max(.001,length(d))*.007*weight*smoothstep(.05,.22,length(p));
    swell+=front*weight;
  }
  vec2 body=rot(-roll)*p;
  body.y/=tiltCos;
  body/=(look.y*zoom);
  // Invert the same perspective projection as the tilted stellar orbits.
  body/=max(.55,1.-body.y*perspectiveFactor*sqrt(1.-tiltCos*tiltCos));
  float radius=length(body);
  vec2 q=rot(view.w)*body;
  float r=length(q);
  float phase=atan(q.y,q.x)-winding(r);
  vec2 warp=vec2(fractal(q*5.),fractal(q*6.+19.));
  float gas=fractal(q*13.+warp*2.5);
  float fine=fractal(q*64.+warp*4.+gas*3.);
  float a=phase+.23*gas+.08*fine+.05*sin(5.*phase+3.*r);
  float armPhase=a*arms*.5+.15*sin(phase*arms+r*10.);
  float ridge=sin(armPhase);
  float arm=gauss(ridge*2.91);
  float dust=gauss((ridge-.27*sign(cos(armPhase)))*9.);
  float knots=max(0.,.52+gas+fine*.67);
  float outer=1.-smoothstep(.56,1.09,r+gas*.21);
  float disk=outer*(.48+.52*exp(-r*2.1));
  float bloom=exp(-r*4.);
  float wave=gauss((r-motion.x)*17.)*motion.y;
  float energy=.94+.27*audio.y+.36*audio.w+.66*wave+.56*swell+.3*pull;
  float mass=(.039+.49*arm+.42*gauss(ridge*1.19))*exp(3.65*gas+fine*1.65);
  mass*=1.-.84*dust*smoothstep(-.26,.1,fine);
  vec3 blue=mix(vec3(.08,.24,1.),accent,.32);
  vec3 lilac=mix(vec3(.25,.49,1.48),accent,.23);
  vec3 band=mix(blue,lilac,smoothstep(.2,.93,arm));
  band=mix(band,vec3(1.,.68,.48),.94*exp(-r*4.6));
  float pink=pow(knots,5.)*arm*look.z*smoothstep(-.12,.14,gas);
  vec3 c=band*mass+vec3(1.5,.17,.94)*pink*1.65;
  c+=vec3(1.5,.055,.68)*pow(max(0.,fine+gas+.49),6.)*arm*look.z;
  // Filter subpixel grains as the disk rotates.
  float grit=pow(noise(q*302.),7.);
  c+=vec3(.62,.8,1.)*grit*mass*1.55*look.z*stars.x;
  c+=sparkles(q,104.,.66,.18)*(.12+arm*1.68)*knots*look.z*stars.x;
  c+=sparkles(q,51.,.39,.094)*(.24+arm*2.4)*look.z*stars.x;
  float nearArm=smoothstep(-.49,.64,-body.y);
  c*=disk*energy*(1.05+.37*nearArm);
  // Light scattered by the raised face of the spiral arms, absorbed by
  // the cold foreground dust lane between the observer and the nucleus.
  float face=gauss((ridge+.32*sign(cos(armPhase)))*4.)*disk;
  c+=vec3(.14,.39,1.2)*face*exp(gas*3.+fine)*(.35+nearArm)*motion.z;
  float lane=gauss((ridge-.145*sign(cos(armPhase))+.49*fine)*6.3);
  c*=1.-.93*lane*(.56+.44*nearArm)*smoothstep(.075,.28,r);
  c+=vec3(.54,.21,1.)*arm*disk*nearArm*pow(max(.0,.58+gas-fine),4.)*.65;
  c*=smoothstep(.0,.135,r);
  c+=vec3(1.,.58,.34)*bloom*(.65+audio.x*.33)*(.65+mass);
  c+=sparkles(p,13.,.26*stars.x,.058)*2.15+sparkles(p,22.,.36*stars.x,.063)*1.96+sparkles(p,72.,.26*stars.x,.092)*.45;
  float center=length(p*vec2(1.,1.13))/(look.y*(1.+.11*audio.x));
  vec2 star=abs(rot(-.22)*p);
  float spike=exp(-min(star.x,star.y)*850.-center*22.);
  c+=vec3(1.,.73,.54)*(4.6*exp(-r*34.)+1.3*exp(-center*18.)+spike*stars.z*2.5)*(1.+audio.w*.75);
  c+=vec3(.95,.79,.66)*exp(-radius*7.)*motion.z*.36;
  c+=sparkles(p,167.,.6*stars.x,.154)*(.16+.74*arm*disk)*look.z;
  result=light(c,0.);
}`;

export const horizonFragment = common+`
uniform sampler2D wallpaper;
uniform vec4 crop;
uniform float wall;
float strands(vec2 p){
  float a=0.;
  for(int i=0;i<5;i++){
    a+=(noise(p)-.5)*(.61/float(i+1));
    p=p*vec2(2.11,2.32)+vec2(4.,11.);
  }
  return a;
}
vec3 fire(float f){
  f=max(0.,f);
  return vec3(f*1.9,f*(.32+min(.56,.29*f)),f*(.05+.09*f));
}
void main(){
  vec2 p=space(), delta=pointerDelta();
  // Keep the shadow and the accretion plane in screen space. Pointer
  // lensing only displaces the background, never the circular silhouette.
  float pull=gauss(length(delta)*6.)*min(point.z,1.5)*(.38+.14*point.w);
  float R=look.y*(.286+.013*audio.x+motion.x);
  vec2 q=rot(-.155)*p;
  float r=max(.0001,length(q)), a=atan(q.y,q.x);
  float t=view.z*.27;
  float edge=r-R;
  float lens=exp(-abs(edge)*8.);
  vec2 sky=rot(.22*lens)*(p-delta*pull)*(1.-.64*lens);
  vec3 c=sparkles(sky,18.,.21*stars.x,.056)+sparkles(sky,81.,.12*stars.x,.064)*.5;
  c*=1.28+.53*audio.z;
  if(wall>0.){
    vec2 uv=.5+sky*min(view.x,view.y)/view.xy;
    c+=texture(wallpaper,crop.xy+vec2(uv.x,1.-uv.y)*crop.zw).rgb*wall*lens;
  }
  float power=(.93+.35*audio.x+.41*audio.w+motion.y*.72)*(.76+.24*motion.z);
  float h=q.y;
  float x=q.x;
  float turbulence=strands(vec2(x*3.+t,h*33.));
  // Smooth union of the lensed far side and its projected equatorial plane.
  // Keep the arc inside the frame even at the largest shadow setting.
  float arc=r-R-min(.125,.48-R);
  float plane=h+.009;
  float blend=.18;
  float back=min(arc,plane)-.25*blend*sq(max(0.,1.-abs(arc-plane)/blend));
  back+=.006*turbulence;
  vec2 orbital=vec2(cos(a-t),sin(a-t));
  float layer=fractal(orbital*4.+r*6.);
  float fine=strands(vec2(x*7.-t*1.7,back*109.+layer*2.));
  float rim=exp(-abs(back)*31./look.z)*smoothstep(-.055,.055,h);
  float stream=rim*exp(4.1*layer+3.4*fine)*(.35+.9*smoothstep(-.28,.4,x));
  stream+=.11*gauss((edge-.071)*11.)*exp(2.8*layer+fine);
  float farSide=gauss((edge-.045)*35.)*smoothstep(.0,.22,-h);
  c+=fire(power*(stream+farSide*.23*exp(fine*3.)));
  float shade=smoothstep(-.002,.001,edge);
  c*=shade;
  float ring=2.3*exp(-abs(edge)*690.)+.41*exp(-abs(edge)*126.)+.12*exp(-abs(edge)*37.);
  c+=fire(ring*power*(1.+.35*sin(a)));
  float arcLight=pow(max(0.,cos(a+t*1.7)),6.);
  c+=vec3(1.,.49,.16)*arcLight*exp(-abs(edge)*53.)*power*motion.z;
  c+=vec3(.86,.44,.2)*gauss((edge-.012)*670.)*arcLight*shade;
  c+=sparkles(sky,10.,.25*stars.x,.041)*shade*(1.-rim)*2.1;
  // The near side crosses the lower part of the shadow. Its radial
  // coordinate is compressed in projection and increasingly sheared near the rim.
  float u=h+.024*exp(-sq(x*2.7));
  vec2 projected=vec2(x,u*6.5);
  float orbit=length(projected);
  float theta=atan(projected.y,x);
  float speed=t/(.22+orbit);
  vec2 axis=vec2(cos(theta+speed),sin(theta+speed));
  float curl=fractal(axis*3.6+orbit*7.);
  float radius=orbit+.024*curl+.009*turbulence;
  float filaments=strands(vec2(x*5.+speed*2.,radius*43.+curl*.84));
  float striation=.5+.5*cos(radius*166.+curl*14.+filaments*6.);
  float density=exp(3.3*filaments+1.7*curl)*(.46+.64*striation);
  float gate=smoothstep(.29,.36,radius)*(1.-smoothstep(.54,1.17,radius));
  float front=1.-smoothstep(-.029,.034,u);
  float crossing=front*gate;
  float beam=exp(-abs(radius-.425)*11./look.z);
  float flow=crossing*(.21+.79*beam)*density*(.62+smoothstep(-.45,.54,x));
  float taper=1.-smoothstep(.46,1.08,abs(x));
  float track=gauss((u+.061*exp(-sq(x*1.98))+.003*curl)*84./look.z)*taper;
  flow+=track*(.76+.51*striation+.56*filaments)*(.75+.66*smoothstep(-.3,.5,x));
  // Trace the near lip on a second, lower surface of the disk. A
  // perspective divide reveals more of its underside in the foreground.
  vec2 lipPlane=vec2(x,(h+.018)*5.15);
  lipPlane/=max(.52,1.-.29*lipPlane.y);
  float lipR=length(lipPlane);
  float drift=t/(.18+lipR);
  float folds=strands(vec2(lipPlane.x*6.+drift*3.,lipR*29.+3.*curl));
  float lip=smoothstep(.39,.52,lipR)*(1.-smoothstep(.68,1.19,lipR))
    *smoothstep(.0,.09,-h)*exp(folds*4.+curl*2.);
  float thread=gauss((lipR-.68-.043*folds-.07*curl)*56./look.z);
  c*=(1.-.97*crossing)*(1.-.72*smoothstep(.07,.55,lip));
  c+=fire(lip*(.115+.46*thread)*power*taper);
  // Orbiting white-hot knots and their scattered light.
  float hot=pow(max(0.,cos(theta+speed*1.5)),18.)*beam*crossing;
  float glancing=gauss((back-.016*layer)*117./look.z)*smoothstep(.02,.08,h)*shade;
  c+=vec3(1.,.29,.045)*motion.z*(hot*.86+glancing*.31+rim*shade*.22);
  flow+=hot*(.57+1.2*density);
  c+=fire(flow*power*1.13);
  c+=vec3(1.,.25,.043)*(.13*exp(-abs(h+.08)*10.)*taper)*motion.z;
  float grit=pow(hash(floor(p*1330.)),30.);
  c+=vec3(1.,.58,.23)*grit*(flow+stream*shade)*(.5+audio.z)*stars.x;
  c+=vec3(1.,.45,.12)*sparkles(sky,35.,.52*stars.x,.07)*min(1.,(stream*shade+flow)*1.8)*1.9;
  for(int i=0;i<4;i++) c+=vec3(.96,.42,.14)*waves[i].w*gauss((r-waves[i].z)*91.)*.29;
  c=mix(c,c*mix(vec3(.86),.73+accent*.63,.56),.48);
  result=light(c,max(1.-shade,wall*lens));
}`;

// Orbital particles are projected independently from the continuous gas.
// Vertex IDs keep their orbital elements stable through resizes and budget changes.
export const orbitVertex = `#version 300 es
precision highp float;
uniform vec4 view;
uniform vec4 look;
uniform vec4 light;
uniform vec4 optics;
uniform bool hole;
${spiral}
out vec3 colour;
out float flare;
float rand(uint i){
  i ^= i >> 16; i *= 0x7feb352du; i ^= i >> 15; i *= 0x846ca68bu;
  return float(i ^ (i >> 16))/4294967296.;
}
mat2 rotate(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
void main(){
  uint id=uint(gl_VertexID)*7u+1u;
  float seed=rand(id), size=rand(id+1u), azimuth=rand(id+2u);
  float scatter=rand(id+3u)+rand(id+4u)-1.;
  float elevation=rand(id+5u)+rand(id+6u)-1.;
  float radius=hole?.32+.89*seed:.04+1.1*seed;
  float angle=hole?6.283185*azimuth-view.z*.27/pow(.22+radius,1.5)
    :6.283185/arms*floor(azimuth*arms)+winding(radius)-view.w+scatter*.37;
  float tilt=hole?.155:tiltCos;
  float height=elevation*(hole?.102:.096)*(.32+radius);
  vec3 pos=vec3(radius*cos(angle),radius*sin(angle),height);
  float s=sqrt(1.-tilt*tilt);
  float depth=pos.z*tilt-pos.y*s;
  vec2 projected=vec2(pos.x,pos.y*tilt+pos.z*s);
  float perspective=1./(1.-depth*(hole?.27:perspectiveFactor));
  projected*=perspective;
  float energy=.68+.33*light.y+.48*light.w;
  if(hole){
    projected.y-=.024*exp(-pow(abs(projected.x)*2.7,2.));
    float outside=smoothstep(optics.x,optics.x+.009,length(projected));
    energy*=mix(outside*.29,1.,smoothstep(.02,.22,depth));
    energy*=smoothstep(-.012,.05,-projected.y)+.38*outside;
    colour=mix(vec3(1.,.19,.017),vec3(1.,.82,.42),size*size);
  }else{
    projected*=look.y*zoom;
    energy*=look.z*(.26+.96*smoothstep(-.6,.7,depth))*smoothstep(.025,.33,radius);
    colour=mix(vec3(.18,.51,1.),vec3(1.,.29,.76),step(.79,fract(azimuth*arms)));
    colour=mix(colour,vec3(1.,.86,.66),exp(-radius*6.));
  }
  projected=rotate(hole?.155:roll)*projected;
  float side=min(view.x,view.y);
  float rare=pow(size,45.);
  float nearSide=smoothstep(-.4,1.,depth);
  flare=rare*optics.y;
  float pixel=side/600.;
  gl_PointSize=clamp((2.3+size*2.+rare*(9.+nearSide*19.))*pixel*perspective*optics.z,2.,64.);
  float twinkle=.82+.18*sin(azimuth*97.+view.z*(.71+seed));
  colour*=energy*twinkle*look.x*look.w*(.28+.84*size+rare*1.6);
  gl_Position=vec4(projected*2.*side/view.xy,0.,1.);
}`;
export const orbitFragment = `#version 300 es
precision highp float;
in vec3 colour;
in float flare;
out vec4 result;
void main(){
  vec2 p=abs(gl_PointCoord-.5);
  float r=length(p);
  float core=exp(-r*r*(84.+410.*flare));
  float spike=exp(-r*9.-min(p.x,p.y)*126.);
  vec3 c=colour*(core+flare*(.62*spike+.38*exp(-r*9.)));
  c*=1.-smoothstep(.36,.5,r);
  result=vec4(c,max(c.r,max(c.g,c.b)));
}`;
