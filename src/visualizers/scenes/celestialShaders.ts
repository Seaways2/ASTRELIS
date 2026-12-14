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
  vec3 color=mix(mix(accent,vec3(1.),.26),vec3(1.,.84,.62),step(.93,seed.y));
  return (color*(core+halo+rare*crossLight*stars.z)+core*.53)*smoothstep(1.-odds,1.,seed.z)*t*(.72+audio.z*.55);
}
vec2 space(){return (vUv-.5)*view.xy/min(view.x,view.y);}
vec2 pointerDelta(){return (vUv-vec2(point.x,1.-point.y))*view.xy/min(view.x,view.y);}
vec4 light(vec3 c,float alpha){
  vec3 rgb=1.-exp(-max(c,vec3(0.))*look.x);
  return vec4(rgb,max(alpha,max(rgb.r,max(rgb.g,rgb.b))))*look.w;
}
`;

// Each arm follows a spiral in disk space. Projection
// foreshortens the 90-degree separation along the minor axis.
const spiral = `
const float arms=4.;
const float roll=.395;
const float tiltCos=1./2.04;
const float zoom=1.015;
const float perspectiveFactor=.1;
float winding(float r){return 2.44-2.91*r-.83*log(1.+6.*r);}
`;

export const galaxyFragment = common+spiral+`
void main(){
  vec2 p=space();
  vec2 body=rot(-roll)*p/(look.y*zoom);
  body.y/=tiltCos;
  body/=max(.55,1.-body.y*perspectiveFactor*sqrt(1.-tiltCos*tiltCos));
  float r=length(body);
  float t=view.z;
  // Only diffuse gas and the nucleus remain in the background. The
  // moving particle streams themselves draw all four spiral ridges.
  vec2 q=rot(view.w*.54+.32*log(.15+r))*body;
  vec2 drift=vec2(sin(t*.19),cos(t*.14))*.38;
  float cloud=fractal(q*5.+drift);
  float dust=fractal(q*17.+cloud*2.-drift);
  float mist=exp(3.8*cloud+1.45*dust-r*2.9);
  vec3 c=accent*.26*mist*(.42+.37*audio.y);
  c+=sparkles(p,15.,.21*stars.x,.045)*1.4+sparkles(p,68.,.21*stars.x,.09)*.38;
  float center=length(p*vec2(1.,1.13))/(look.y*(1.+.11*audio.x));
  vec2 star=abs(rot(-.22)*p);
  float spike=exp(-min(star.x,star.y)*850.-center*22.);
  float wave=gauss((r-motion.x)*13.)*motion.y;
  c+=accent*mist*.29*wave;
  c+=vec3(1.,.61,.33)*exp(-r*5.5)*(.36+audio.x*.34)*(.74+cloud);
  c+=vec3(1.,.75,.55)*(3.8*exp(-r*36.)+1.32*exp(-center*18.)+spike*stars.z*2.5)*(1.+audio.w*.75);
  // Reduce background wash behind the arms without covering the user's wallpaper.
  float backing=.76*(1.-smoothstep(.5,1.47,r));
  result=light(c+vec3(.006,.015,.034)*backing,backing);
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
// Rescale the live theme colour for hot, emissive material. The rim
// keeps the same hue as the disk, with neutral highlights at high energy.
vec3 plasma(){
  vec3 base=accent/max(.18,max(accent.r,max(accent.g,accent.b)));
  return .045+.955*base*base*base;
}
vec3 fire(float f){
  f=max(0.,f);
  return f*(1.42*plasma()+.115*min(f,3.5));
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
  float power=(.95+.27*audio.x+.28*audio.w+motion.y*.72)*(.76+.24*motion.z);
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
  c+=mix(plasma(),vec3(1.),.24)*arcLight*exp(-abs(edge)*53.)*power*motion.z;
  c+=accent*gauss((edge-.012)*670.)*arcLight*shade;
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
  c+=plasma()*motion.z*(hot*.86+glancing*.31+rim*shade*.22);
  flow+=hot*(.57+1.2*density);
  c+=fire(flow*power*1.13);
  c+=plasma()*(.13*exp(-abs(h+.08)*10.)*taper)*motion.z;
  float grit=pow(hash(floor(p*1330.)),30.);
  c+=mix(accent,vec3(1.),.3)*grit*(flow+stream*shade)*(.5+audio.z)*stars.x;
  c+=accent*sparkles(sky,35.,.52*stars.x,.07)*min(1.,(stream*shade+flow)*1.8)*1.9;
  for(int i=0;i<4;i++) c+=accent*waves[i].w*gauss((r-waves[i].z)*91.)*.29;
  // Compress the very brightest fragments without dimming the fine streams.
  c/=1.+.18*max(c-1.,vec3(0.));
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
uniform bool diffusion;
uniform float density;
uniform vec4 bands[24];
uniform vec4 flow;
uniform vec4 pointer;
uniform vec4 waves[4];
uniform vec3 accent;
${spiral}
out vec3 colour;
out float flare;
out float halo;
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
  float radius=.32+.89*seed;
  float angle=6.283185*azimuth-view.z*.27/pow(.22+radius,1.5);
  float height=elevation*.102*(.32+radius);
  float level=0., crest=0., lane=0., mist=0., fade=1.;
  if(!hole){
    // Interleave arms and lanes so that smaller quality budgets still
    // populate the whole galaxy. Each strand has its own travel time.
    float arm=float(gl_VertexID%4);
    float row=float((gl_VertexID/4)%24);
    float t=flow.x;
    lane=(mod(row,16.)-7.5)/7.5;
    mist=step(16.,row);
    float phase=arm*1.5707963;
    float rate=.036+.011*sin(row*2.4+phase);
    float u=fract(float(gl_VertexID/96)*.61803399+row*.351+arm*.13+t*mix(rate,.026+.041*azimuth,mist));
    fade=smoothstep(0.,.1,u)*(1.-smoothstep(.72,1.,u));
    radius=.033+1.06*u;
    float f=.5-.49*cos(3.141593*u+phase);
    float index=f*95.;
    int j=int(index), k=min(95,j+1);
    level=mix(bands[j/4][j%4],bands[k/4][k%4],fract(index));
    float front=(radius-.05-flow.y*1.65)*9.;
    crest=flow.z*exp(-front*front);
    float ripple=radius*13.-t*1.69+phase;
    float fold=sin(ripple+lane*2.1)+.51*sin(radius*29.+t*1.45+phase+lane*4.);
    float lift=(.007+.019*level+.004*crest)*flow.w;
    float width=.125+flow.w*(.042*level+.023*fold);
    float freeDrift=sin(t*(.6+azimuth)+seed*20.);
    // A new beat changes the light, never the radial position of a moving star.
    radius+=flow.w*(.006*level*sin(ripple)+.003*fold);
    angle=phase+winding(radius)-view.w+lane*width+scatter*.037
      +flow.w*(.036*sin(ripple)+.026*level*fold)+mist*(scatter*.42+.10*freeDrift);
    height=fade*(lift*fold+.012*scatter+mist*(.23*elevation+lift*freeDrift*1.45));
  }
  float tilt=hole?.155:tiltCos;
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
    colour=mix(accent*accent,vec3(1.),.6*size*size);
  }else{
    projected*=look.y*zoom;
    float nearArm=smoothstep(-.7,.8,depth);
    energy*=fade*(.78+.52*nearArm)*(.57+.94*level+.62*crest);
    energy*=.45+.55*smoothstep(.05,.43,radius);
    energy*=mix(1.,.61,mist);
    vec3 base=accent/max(.25,max(accent.r,max(accent.g,accent.b)));
    vec3 deep=base*base;
    vec3 sideHue=mix(deep,deep.brg,.42);
    colour=mix(deep,sideHue,smoothstep(.18,.94,lane));
    colour=mix(colour,mix(base,vec3(1.),.48),.55*exp(-lane*lane*8.)+.13*level);
    colour=mix(colour,vec3(1.,.77,.48),exp(-radius*5.));
    colour=mix(colour,vec3(1.),.39*crest);

  }
  projected=rotate(hole?.155:roll)*projected;
  float side=min(view.x,view.y);
  if(!hole){
    vec2 delta=(vec2(pointer.x,1.-pointer.y)-.5)*view.xy/side-projected;
    projected+=delta*exp(-dot(delta,delta)*34.)*pointer.z*(.45+.17*pointer.w);
    for(int n=0;n<4;n++){
      vec2 d=projected-waves[n].xy;
      float f=(length(d)-waves[n].z)*16.;
      float push=waves[n].w*exp(-f*f);
      projected+=d/max(length(d),.001)*.038*push;
      energy*=1.+.68*push;
    }
  }
  float rare=pow(size,45.);
  float nearSide=smoothstep(-.4,1.,depth);
  flare=rare*optics.y;
  halo=hole?0.:min(1.65,optics.w);
  float pixel=side/600.;
  gl_PointSize=clamp((2.3+size*2.+rare*(9.+nearSide*19.))*pixel*perspective*optics.z,2.,64.);
  if(!hole){
    flare*=mist*.64;
    float bead=(3.35+2.8*size+1.14*level+.41*crest)*(1.+.21*nearSide);
    float scale=pow(optics.z,.65)*pow(clamp(density,.7,3.),-.23)*sqrt(look.y);
    gl_PointSize=clamp((bead+mist*rare*(11.+18.*nearSide))*pixel*perspective*scale,2.,60.);
    colour=mix(colour,vec3(1.,.8,.58),smoothstep(.992,1.,size)*mist);
    colour*=.58+.42*pow(.5+.5*sin(31.*seed+view.z*(1.8+4.*azimuth)),3.)+.3*light.z;
  }
  float twinkle=.82+.18*sin(azimuth*97.+view.z*(.71+seed));
  colour*=energy*twinkle*(.28+.84*size+rare*1.6);
  if(!hole){
    float centre=length(projected)/look.y;
    colour=mix(vec3(1.,.82,.61),colour,smoothstep(.02,.11,centre));
    colour*=smoothstep(.018,.073,centre);
    colour*=1.72/(pow(max(1.,density),.38)*max(1.,optics.z));
  }
  colour*=look.x*look.w;
  if(diffusion){
    // A subsampled, broader pass follows the same moving knots.
    gl_PointSize=min(96.,gl_PointSize*6.);
    colour*=mix(accent,vec3(1.),.41)*.054*halo;
    flare=0.;
    halo=0.;
  }
  gl_Position=vec4(projected*2.*side/view.xy,0.,1.);
}`;
export const orbitFragment = `#version 300 es
precision highp float;
in vec3 colour;
in float flare;
in float halo;
uniform bool hole;
out vec4 result;
void main(){
  vec2 p=abs(gl_PointCoord-.5);
  float r=length(p);
  float core=exp(-r*r*(84.+410.*flare));
  core+=halo*.105*exp(-r*r*18.);
  float spike=exp(-r*9.-min(p.x,p.y)*126.);
  vec3 c=colour*(core+flare*(.62*spike+.38*exp(-r*9.)));
  c*=1.-smoothstep(.36,.5,r);
  float intensity=max(c.r,max(c.g,c.b));
  if(hole) result=vec4(c,intensity);
  else {
    // Saturate coverage, not RGB. Overlapping stars keep their hue.
    float alpha=1.-exp(-intensity);
    vec3 tint=c/max(.00001,intensity);
    // A small bright centre separates individual beads from the coloured mist.
    float gleam=exp(-r*r*154.)*smoothstep(.24,1.5,intensity);
    tint=mix(tint,vec3(.95,.98,1.),.79*gleam);
    result=vec4(tint*alpha,alpha);
  }
}`;
