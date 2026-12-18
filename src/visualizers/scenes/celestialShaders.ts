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
uniform vec4 motion; // beat radius, strength, glow, slow bass envelope (galaxy)
uniform vec4 waves[4];
uniform vec3 accent;
uniform float finish, heat;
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
// A star's flare, random in time rather than on a fixed rhythm: time is
// cut into slots of the star's own length (1.7-3.2 s), and in about 4
// slots of 10 one smooth bump (about .4 s at half height, random height)
// rises somewhere in the middle of the slot, so it never crosses a boundary.
float flare(float key,float time){
  float span=1.7+1.5*fract(key*13.7);
  float x=time/span+key*7.;
  float slot=floor(x), u=fract(x);
  float chance=hash(vec2(slot,key*977.));
  float at=.3+.4*hash(vec2(key*613.,slot*1.7));
  return step(chance,.4)*(.55+1.125*chance)*pow(max(0.,1.-sq((u-at)*span/.45)),3.);
}
vec3 sparkles(vec2 p,float cells,float odds,float size){
  vec2 grid=p*cells, id=floor(grid);
  vec4 seed=textureLod(field,(id+.5)/512.,0.);
  vec2 q=fract(grid)-.5-.55*(seed.xy-.5);
  float rare=pow(seed.w,9.);
  // Each star breathes on two slow, unrelated cycles and now and then
  // flares at random (flare). The key includes the layer's cell count, so
  // a star never flares together with the one in the same cell of another layer.
  float t=.74+.13*sin(93.*seed.z+view.z*(.9+seed.w*2.7))+.13*sin(51.*seed.x+view.z*(.37+1.9*seed.y));
  float flick=flare(hash(id+vec2(cells*.37,1.7)),view.z);
  float r=length(q);
  float k=size*(.36+.85*rare)*stars.y*(1.+.3*flick);
  float core=gauss(r/k);
  float crossLight=exp(-r*9.-min(abs(q.x),abs(q.y))*103.);
  float halo=exp(-r*13.)*rare*.41*motion.z;
  vec3 color=mix(mix(accent,vec3(1.),.26),vec3(1.,.84,.62),step(.93,seed.y));
  // A flaring star briefly shows the same four-point glint as the rare ones.
  float glint=(rare+.6*flick)*stars.z;
  return (color*(core*(1.+1.2*flick)+halo+glint*crossLight)+core*.53)*smoothstep(1.-odds,1.,seed.z)*t*(.72+audio.z*.55);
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
// Leaves a margin round the outer arms on a 16:9 stage (1.015 clipped them).
const float zoom=.88;
const float perspectiveFactor=.1;
float winding(float r){return 2.44-2.91*r-.83*log(1.+6.*r);}
// In disk coordinates the two main arms continue into the stellar bar.
float barAxis(float r){return mix(1.02,winding(r),smoothstep(.105,.275,r));}
// Intersect a sight line with the midplane, using the same projection
// for the background light and the moving stars in front of it.
vec2 diskPoint(vec2 p){
  p.y/=tiltCos;
  return p/max(.55,1.-p.y*perspectiveFactor*sqrt(1.-tiltCos*tiltCos));
}
const float dustSpan=2.28;
`;

// Dust co-rotates with the disk, so its density can be softened once in
// disk space and sampled by both the sky and the individual stars.
export const galaxyDustFragment = `#version 300 es
precision highp float;
uniform sampler2D field;
in vec2 vUv;
out vec4 result;
${spiral}
void main(){
  vec2 disk=(vUv-.5)*dustSpan;
  float r=length(disk);
  float edge=smoothstep(.13,.31,r)*(1.-smoothstep(.75,1.12,r));
  float a=-winding(r)*.83;
  vec2 q=mat2(cos(a),sin(a),-sin(a),cos(a))*disk;
  vec2 warp=textureLod(field,(q*6.+.5)/512.,0.).gb-.5;
  q+=.044*warp;
  float drift=textureLod(field,(q*8.+.5)/512.,0.).r;
  float lace=textureLod(field,(q*26.+.5)/512.,0.).g;
  float grain=textureLod(field,(q*94.+.5)/512.,0.).b;
  result=vec4(edge*smoothstep(.43,.78,.59*drift+.27*lace+.14*grain));
}
`;

const dustLookup = `
uniform highp sampler2D dustMap;
float dustDepth(vec2 disk,float rotation){
  float c=cos(rotation),s=sin(rotation);
  return textureLod(dustMap,.5+mat2(c,s,-s,c)*disk/dustSpan,0.).r;
}
`;

export const galaxyFragment = common+spiral+dustLookup+`
void main(){
  vec2 p=space();
  vec2 body=diskPoint(rot(-roll)*p/(look.y*zoom));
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
  c+=(sparkles(p,15.,.21*stars.x,.045)*1.4+sparkles(p,68.,.21*stars.x,.09)*.38)*smoothstep(.06,.24,r);
  float wave=gauss((r-motion.x)*13.)*motion.y;
  c+=accent*mist*.29*wave;
  c+=vec3(1.,.61,.33)*exp(-r*5.5)*(.36+audio.x*.34)*(.74+cloud);
  if(r<.36){
    vec2 b=rot(view.w-barAxis(r))*body;
    float edge=1.-smoothstep(.23,.36,r);
    // Keep the fine dust in the rotating bar's frame as the gas drifts past.
    float grain=fractal(b*52.+drift*.35);
    float filaments=fractal(b*vec2(24.,91.)+grain*.67);
    // A bright elongated bulge with dusty leading edges and mottled ends.
    float major=abs(b.x);
    // The bulge has depth. Compensate most when the disk tilt compresses
    // its short axis, tapering back to the unmodified arm junctions.
    float thickness=.16+.30*sq(cos(view.w-barAxis(0.)));
    float breadth=1.+thickness*(1.-smoothstep(.085,.215,major));
    float waist=b.y/breadth+.014*grain;
    float breath=1.+.09*motion.w;
    float bar=exp(-sq(major/.132)-sq(waist/(.062*breath)));
    float nucleus=exp(-(sq(major/.058)+sq(waist/.042))/sq(breath));
    float ends=gauss((major-.157)/.063)*gauss(waist/.07);
    float lane=waist-.048*tanh(b.x*23.)+.026*filaments+.021*grain;
    float extinction=gauss(lane/.016)*smoothstep(.015,.086,major);
    vec3 bulge=vec3(1.,.68,.42)*bar*1.38+vec3(1.,.87,.72)*nucleus*1.48;
    bulge*=exp(.86*grain+.68*filaments)*(.97+.32*motion.w+.05*audio.w);
    bulge+=vec3(1.,.57,.5)*ends*.49*exp(2.25*grain+1.85*filaments);
    c=(c+edge*bulge)*(1.-edge*extinction*.62);
  }
  // Diffraction stays in screen space as the bar rotates behind it.
  // Short and soft: the horizontal arm sinks into the bar, so a long cross
  // read as a lone vertical scratch through the core.
  vec2 star=abs(rot(-.22)*p);
  float center=length(p*vec2(1.,1.13))/(look.y*(1.+.11*audio.x));
  float spike=exp(-min(star.x,star.y)*520.-center*(58./.70));
  c+=vec3(1.,.92,.82)*spike*stars.z*1.5*(1.+audio.w*.75);
  // Absorb distant light first. A faint brown veil leaves the window
  // visible even through the denser clouds.
  float cover=dustDepth(body,view.w);
  c*=exp(-vec3(.98,1.48,1.9)*cover);
  result=light(c,0.);
  float veil=.26*cover*look.w*min(1.,look.x);
  result=mix(result,vec4(.192,.092,.046,1.),veil);
}`;

export const horizonFragment = common+`
uniform sampler2D wallpaper;
uniform vec3 uStops[4];
uniform vec4 crop;
uniform float wall;
uniform float energy; // section loudness, eased (MusicDynamics.energy)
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
vec3 fire(float f,float radius){
  f=max(0.,f);
  vec3 tint=plasma();
  if(heat>0.){
    // Radius sets the cool outer gas. Local energy brings hot filaments up to white gold.
    float warmth=1.-smoothstep(.38,.94,radius);
    vec3 amber=mix(uStops[0],uStops[1],warmth);
    vec3 metal=mix(amber,mix(uStops[2],uStops[3],warmth),smoothstep(.75,3.2,f)*(.45+.55*warmth));
    tint=mix(tint,metal,heat);
  }
  return f*(1.42*tint+.115*min(f,3.5));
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
  vec3 skyTint=vec3(.53,.73,1.);
  c=mix(c,skyTint*max(c.r,max(c.g,c.b)),heat)*(1.28+.53*audio.z);
  if(wall>0.){
    vec2 uv=.5+sky*min(view.x,view.y)/view.xy;
    c+=texture(wallpaper,crop.xy+vec2(uv.x,1.-uv.y)*crop.zw).rgb*wall*lens;
  }
  // The disk burns brighter through a loud section and settles in a quiet one.
  float power=(.95+.27*audio.x+.28*audio.w+motion.y*.72)*(.76+.24*motion.z)*(.72+.48*energy);
  float h=q.y;
  float x=q.x;
  float turbulence=strands(vec2(x*3.+t,h*33.));
  // Smooth union of the lensed far side and its projected equatorial plane.
  // Keep the arc inside the frame even at the largest shadow setting.
  float arc=r-R-min(.125,.48-R);
  float plane=h+.009;
  float blend=.18;
  float back=min(arc,plane)-.25*blend*sq(max(0.,1.-abs(arc-plane)/blend));
  back+=(.004+.004*audio.y)*turbulence;
  vec2 orbital=vec2(cos(a-t),sin(a-t));
  float layer=fractal(orbital*4.+r*6.);
  float fine=strands(vec2(x*7.-t*1.7,back*109.+layer*2.));
  float rim=exp(-abs(back)*31./(look.z*(.93+.14*audio.x)))*smoothstep(-.055,.055,h);
  float stream=rim*exp(4.1*layer+3.4*fine)*(.35+.9*smoothstep(-.28,.4,x));
  stream+=.11*gauss((edge-.071)*11.)*exp(2.8*layer+fine);
  float farSide=gauss((edge-.045)*35.)*smoothstep(.0,.22,-h);
  c+=fire(power*(stream+farSide*.23*exp(fine*3.)),r);
  float shade=smoothstep(-.002,.001,edge);
  c*=shade;
  float ring=2.3*exp(-abs(edge)*690.)+.41*exp(-abs(edge)*126.)+.12*exp(-abs(edge)*37.);
  c+=fire(ring*power*(1.+.35*sin(a)),R);
  float arcLight=pow(max(0.,cos(a+t*1.7)),6.);
  c+=mix(plasma(),vec3(1.),.24)*arcLight*exp(-abs(edge)*53.)*power*motion.z;
  c+=accent*gauss((edge-.012)*670.)*arcLight*shade*(.78+.4*audio.z);
  vec3 distant=sparkles(sky,10.,.25*stars.x,.041);
  c+=mix(distant,skyTint*max(distant.r,max(distant.g,distant.b)),heat)*shade*(1.-rim)*2.1;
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
  c+=fire(lip*(.115+.46*thread)*power*taper,lipR);
  // Orbiting white-hot knots and their scattered light.
  float hot=pow(max(0.,cos(theta+speed*1.5)),18.)*beam*crossing;
  float glancing=gauss((back-.016*layer)*117./look.z)*smoothstep(.02,.08,h)*shade;
  c+=plasma()*motion.z*(hot*.86+glancing*.31+rim*shade*.22);
  flow+=hot*(.57+1.2*density);
  c+=fire(flow*power*1.13,radius);
  c+=plasma()*(.13*exp(-abs(h+.08)*10.)*taper)*motion.z;
  float grit=pow(hash(floor(p*1330.)),30.);
  c+=mix(accent,vec3(1.),.3)*grit*(1.-.58*finish)*(flow+stream*shade)*(.5+audio.z)*stars.x;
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
uniform sampler2D field;
uniform float density;
uniform vec4 bands[24];
uniform vec4 flow;
uniform vec4 waves[4];
uniform vec3 accent;
uniform float finish, heat;
${spiral}
${dustLookup}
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
  float level=0., crest=0., crossArm=0., mist=0., fade=1.;
  if(!hole){
    // Only the four arm centres are discrete. Sample the volume around each
    // continuously, with independent transverse and vertical offsets.
    float phase=float(gl_VertexID%4)*1.5707963;
    float t=flow.x;
    float population=rand(id+113713u);
    mist=smoothstep(.64,.94,population);
    float speed=.019+.028*azimuth;
    float u=fract(seed+t*speed);
    crossArm=scatter;
    float z=elevation;
    float drift=sin(6.283185*seed+t*(.36+.62*azimuth));
    float channel=0.;
    float spurSeed=rand(id+193507u);
    // Every block of 32 stars per arm has a potential cluster centre.
    // Bounded relative motion keeps its members together over long runs.
    if(population<.40){
      uint group=uint(gl_VertexID/128)*4u+uint(gl_VertexID%4);
      uint key=group*13u+981703u;
      float spread=.0015+.0075*rand(key+1u);
      float centre=rand(key)+t*(.021+.019*rand(key+2u));
      u=fract(centre+spread*(scatter+.18*drift));
      crossArm=(rand(key+3u)-.5)*1.32+.19*elevation;
      z=(rand(key+4u)-.5)*1.24+.29*(azimuth-.5);
      channel=rand(key+5u);
      spurSeed=rand(key+6u);
    }
    float edge=smoothstep(0.,.1,u)*(1.-smoothstep(.72,1.,u));
    radius=.033+1.06*u;
    // Let each frequency brighten a patch without moving the whole arm.
    float f=.5-.49*cos(3.141593*u+phase+.32*crossArm);
    float index=(population<.40?channel:f)*95.;
    int j=int(index), k=min(95,j+1);
    level=mix(bands[j/4][j%4],bands[k/4][k%4],fract(index));
    float front=(radius-.05-flow.y*1.65)*9.;
    crest=flow.z*exp(-front*front);
    // Broad patches of diffuse dust alternate with bright, tighter groups.
    float patchPhase=radius*17.+phase*2.3-t*.23;
    float clump=.53*sin(patchPhase)+.31*sin(radius*43.-phase+t*.16)+.16*sin(radius*93.+phase);
    float knot=sin(radius*64.+phase+crossArm*2.-t*.37)+.5*sin(radius*147.-3.*crossArm+t*.41);
    // Slow changes along the arm split existing groups into short spurs.
    // The seed belongs to the group, so the fork never shuffles its stars.
    float outer=smoothstep(.22,.42,radius);
    float path=radius*9.7+phase*13.-t*.038;
    path=floor(path)+smoothstep(0.,1.,fract(path))+.5;
    vec4 terrain=textureLod(field,vec2(path,34.5+float(gl_VertexID%4)*23.)/512.,0.);
    float fork=outer*smoothstep(.25,.76,terrain.g);
    float spur=step(.62,spurSeed)*fork;
    float gap=outer*smoothstep(.53,.85,terrain.r+.11*knot);
    float width=(.19+.105*radius)*(1.-.41*clump);
    width*=mix(1.,.53+1.04*terrain.b,outer)*(1.-.42*spur);
    float dust=(crossArm+.25+.21*sin(patchPhase+1.)+.14*z)*5.;
    fade=edge*clamp(.88+.39*clump+.26*knot,.32,1.25);
    float sparse=1.-smoothstep(.6,1.6,density);
    fade*=1.-gap*(.93-.50*spur-.23*mist-.20*sparse);
    fade*=1.-(.54+.31*finish)*exp(-dust*dust)*smoothstep(-.8,.3,clump);
    float lift=sin(patchPhase+crossArm*2.)*.007;
    float inner=1.-smoothstep(.13,.31,radius);
    bool primary=gl_VertexID%2==0;
    width+=inner*.17;
    fade*=primary ? smoothstep(.054,.228,radius) : smoothstep(.112,.33,radius);
    angle=phase+(primary?barAxis(radius):winding(radius))-view.w+crossArm*width
      +spur*(primary ? .39 : -.37)+outer*(terrain.a-.5)*.15
      +mist*(.53*scatter+.11*drift)+.043*sin(patchPhase)+.018*sin(radius*49.+.34*t+phase)+.027*flow.w*drift;
    height=edge*(lift+z*(.024+.021*radius+.19*mist+.043*inner)+.007*flow.w*drift);
  }
  float tilt=hole?.155:tiltCos;
  vec3 pos=vec3(radius*cos(angle),radius*sin(angle),height);
  float s=sqrt(1.-tilt*tilt);
  float depth=pos.z*tilt-pos.y*s;
  vec2 projected=vec2(pos.x,pos.y*tilt+pos.z*s);
  float perspective=1./(1.-depth*(hole?.27:perspectiveFactor));
  projected*=perspective;
  float energy=hole ? .68+.33*light.y+.48*light.w : .75+.21*light.y+.27*light.w;
  if(hole){
    projected.y-=.024*exp(-pow(abs(projected.x)*2.7,2.));
    float outside=smoothstep(optics.x,optics.x+.009,length(projected));
    energy*=mix(outside*.29,1.,smoothstep(.02,.22,depth));
    energy*=smoothstep(-.012,.05,-projected.y)+.38*outside;
    energy*=1.-finish*(.25+.48*smoothstep(.74,1.,size));
    colour=mix(accent*accent,vec3(1.),(.6-.32*heat)*size*size);
  }else{
    float cover=dustDepth(diskPoint(projected),view.w);
    float behind=1.-smoothstep(-.04,.045,height);
    projected*=look.y*zoom;
    float nearArm=smoothstep(-.7,.8,depth);
    energy*=fade*(.78+.52*nearArm)*(.60+1.19*level+.36*crest);
    energy*=.45+.55*smoothstep(.05,.43,radius);
    energy*=mix(1.,.58,mist);
    vec3 base=accent/max(.25,max(accent.r,max(accent.g,accent.b)));
    vec3 deep=base*base;
    vec3 sideHue=mix(deep,deep.brg,.42);
    float tintOffset=1.32*crossArm;
    colour=mix(deep,sideHue,smoothstep(.18,.94,tintOffset));
    colour=mix(colour,mix(base,vec3(1.),.48),.55*exp(-tintOffset*tintOffset*8.)+.13*level);
    if(finish>.5){
      float nursery=smoothstep(.73,.99,sin(radius*33.+angle*2.))*smoothstep(.34,.92,tintOffset);
      float blue=smoothstep(.08,.44,base.b-base.r);
      colour=mix(colour,mix(base,vec3(1.),.51),.20);
      colour=mix(colour,vec3(.54,.25,.95),blue*.45*smoothstep(-.28,.84,tintOffset));
      colour=mix(colour,vec3(1.,.21,.51),nursery*blue*.74);
      energy*=.97+.31*nearArm;
    }
    colour=mix(colour,vec3(1.,.77,.48),exp(-radius*5.));
    colour=mix(vec3(1.,.76,.61),colour,smoothstep(.11,.27,radius));
    colour=mix(colour,vec3(1.),.39*crest);
    colour*=exp(-vec3(1.2,1.72,2.21)*cover*behind);

  }
  projected=rotate(hole?.155:roll)*projected;
  float side=min(view.x,view.y);
  if(!hole){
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
    if(finish>.5){
      vec2 bounds=abs(projected)*side/view.xy;
      energy*=1.-smoothstep(.43,.505,max(bounds.x,bounds.y));
    }
    float bead=(3.35+2.8*size+1.14*level+.41*crest)*(1.+.21*nearSide);
    float scale=pow(optics.z,.65)*pow(clamp(density,.7,3.),-.23)*sqrt(look.y);
    bead*=mix(1.,.90+.16*nearSide,finish);
    gl_PointSize=clamp((bead+mist*rare*(11.+18.*nearSide))*pixel*perspective*scale,2.,60.);
    colour=mix(colour,vec3(1.,.8,.58),smoothstep(.992,1.,size)*mist);
    float glimmer=.5+.5*sin(31.*seed+view.z*(1.8+4.*azimuth));
    float flash=smoothstep(.43,.82,radius)*smoothstep(.94,1.,size)
      *pow(glimmer,9.)*light.z*optics.y*flow.w;
    flare+=.38*flash;
    colour*=.66+.42*pow(glimmer,3.)+.10*light.z+1.9*flash;
  }
  float twinkle=.82+.18*sin(azimuth*97.+view.z*(.71+seed));
  colour*=energy*twinkle*(.28+.84*size+rare*1.6);
  if(!hole){
    float centre=length(projected)/look.y;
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
