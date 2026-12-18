import { common, coloured } from "./lightFields";

// A star's flare, random in time rather than on a fixed rhythm: time is
// cut into slots of the star's own length (1.7-3.2 s), and in about 4
// slots of 10 one smooth bump (about .4 s at half height, random height)
// rises somewhere in the middle of the slot, so it never crosses a boundary.
const flare = `
float flare(float key,float time){
  float span=1.7+1.5*fract(key*13.7);
  float x=time/span+key*7.;
  float slot=floor(x), u=fract(x);
  float chance=hash(slot+key*977.);
  float at=.3+.4*hash(slot*1.7+key*613.);
  return step(chance,.4)*(.55+1.125*chance)*pow(max(0.,1.-sq((u-at)*span/.45)),3.);
}
`;

const sky = coloured + flare + `
in vec2 vUv;
out vec4 result;
float random2(vec2 p){
  vec3 b=fract(p.xyx*vec3(.1031,.11369,.13787)); b+=dot(b,b.yzx+19.19);
  return fract((b.x+b.y)*b.z);
}
float noise(vec2 p){
  vec2 i=floor(p),w=fract(p); w=w*w*(3.-2.*w);
  return mix(mix(random2(i),random2(i+vec2(1,0)),w.x),
    mix(random2(i+vec2(0,1)),random2(i+vec2(1)),w.x),w.y);
}
float fbm(vec2 p){
  float value=0.,strength=.5;
  for(int i=0;i<8;i++){
    value+=noise(p)*strength;
    p=mat2(1.63,-1.19,1.24,1.63)*p+vec2(7.,3.);
    strength*=.515;
    if(i==4&&drive.w<.5)break;
  }
  return value;
}
vec3 dust(vec2 p,float layer){
  vec2 i=floor(p), uv=fract(p);
  float h=random2(i);
  vec2 q=uv-.12-.76*vec2(random2(i+3.),random2(i-17.));
  float d=dot(q,q);
  // Each star breathes on two slow, unrelated cycles and now and then
  // flares at random (flare). The layer keeps the two layers' stars apart.
  float flick=flare(random2(i+41.+layer*17.),clock.x);
  float flash=(.74+.13*sin(h*67.+clock.x*(.6+.8*random2(i+7.)))+.13*sin(h*29.+clock.x*(.31+.5*random2(i-5.))))
    *(1.+1.2*flick)+audio.z*.33;
  float spot=exp(-1800.*d/(1.+.6*flick))+gain*(.21*exp(-100.*d)+(.16+.3*flick)*exp(-abs(q.x*q.y)*520.)*exp(-22.*d));
  return mix(vec3(.36,.64,1.),vec3(1.,.74,.62),h)*spot*flash*pow(h,8.);
}
vec3 expose(vec3 c){return 1.-exp(-max(vec3(0.),c));}
`;

// Oblique ionization fronts. A low-frequency flow advects the folds;
// each closer bank absorbs both the background stars and the previous bank.
export const clouds=sky+`
float bank(float d, float falloff){
  return exp(-abs(d)*falloff);
}
void main(){
  vec2 p=(vUv-.5)*size/min(size.y,size.x/1.86);
  float t=clock.x*.024*tune.x*(.43+.57*drive.z);
  vec2 flow=vec2(.81*t,-.49*t);
  vec2 q=p*2.18+vec2(3.53,7.27);
  float farGas=fbm(q*.83+flow*.26);
  vec2 wind=vec2(fbm(q+flow*.54),fbm(q.yx-flow*.37+4.17))-.5;
  vec2 u=q+wind*(.83+.045*audio.w)+flow*.37;
  float roll=fbm(u*1.45+wind*.68+audio.x*.016);
  vec2 eddy=vec2(roll-.48,.48-roll);
  float gas=fbm(u*2.12+eddy*.94-flow*.47);
  float dustCloud=fbm(q*1.56-wind*.29+eddy*.81+flow*.77);
  float wisps=fbm(q*3.32+wind*1.32+vec2(gas,roll)*1.55-flow*.88);
  float cut=(roll-.49)*.58+(gas-.49)*.355+(wisps-.49)*.205;
  float fray=fbm(vec2(u.x+gas,u.y+wisps)*4.1-eddy*1.7-flow*.55);
  float streak=(gas-.49)*.44+(wisps-.5)*.38+(fray-.5)*.145;
  vec2 c=p+wind*.142;
  // A dark inlet in the upper left and two star-forming cavities.
  float slope=c.y-.465*c.x;
  float inlet=slope-.13-.267*exp(-sq((c.x+.56)*5.))+.128*cos(6.*c.x+1.8);
  float rim=inlet+cut;
  float lane=slope+.202+cut*.77+.59*(dustCloud-.47)+.088*sin(c.x*7.-.8);
  float fork=lane-.303-.123*sin(c.x*5.4)+.194*wind.x;
  float crest=c.x+.54+.086*cos(c.y*8.)+.75*cut;
  float core=exp(-sq((p.x-.082)*3.63)-sq((p.y-.116)*4.1));
  float blue=exp(-sq((p.x+.56)*3.3)-sq((p.y+.19)*3.3));
  float pink=exp(-sq((p.x-.67)*3.8)-sq((p.y-.15)*3.1));
  float lightning=smoothstep(.0,.09,clock.w)*exp(-clock.w*1.85)*drive.x;
  float shock=lightning*exp(-sq((length(p-vec2(.09,.11))-.22*clock.w)*14.));
  float hx=p.x+wind.x*.24;
  vec3 hue=colour(.5+hx*.68);
  vec3 hot=mix(colour(.58+hx*.58),vec3(1.),.47);
  float cloud=pow(max(0.,gas*.92+wisps*.84+fray*.28),2.25);
  float ambient=(.013+.078*farGas)*(.39+core+pink+blue);
  float diffuse=pow(max(0.,farGas*.73+roll*.69),3.8)*(.069+core*.56+pink*.5+.45*blue);
  float bright=core*1.17+blue*.86+pink*.76;
  float fronts=bank(rim,9.)*.72+bank(fork,16.)*.41+bank(crest,21.)*blue;
  float sparks=bank(rim,146.)+bank(fork,160.)*.63+bank(crest,194.)*blue;
  float back=slope-.31+streak+.16*sin(c.x*7.+.5);
  float backEdge=bank(back,29.)*.66+bank(back,162.)*.83;
  float edge=smoothstep(-.115,.029,rim);
  float driveLight=.68+.42*energy+.18*audio.y+.13*drive.y+shock;
  float flux=(ambient+diffuse+fronts*(.34+bright)+bright*.31)*cloud*driveLight;
  vec3 light=hue*flux*(.25+.75*edge);
  light+=hot*(sparks*.72+fronts*.32+core*.49)*(.38+bright)*cloud*driveLight;
  light+=mix(hot,vec3(1.),.68)*core*core*(.26+fronts+sparks)*gain;
  light+=(hue*.72+hot*.82)*backEdge*(.11+bright)*cloud;
  float dark=bank(fork-.026,41.)*.86+bank(lane+.022,25.)*1.24;
  float fold=bank(lane,52.)+bank(fork,38.)*.65;
  float occlusion=dark*(.55+smoothstep(.3,.67,dustCloud)*1.9);
  occlusion+=smoothstep(.46,.76,dustCloud)*(.49+1.46*(1.-edge));
  occlusion+=bank(back+.037,41.)*.87;
  light*=exp(-occlusion*tune.y);
  // The near edge catches light above the dust, not across the whole screen.
  light+=(hot*.75+hue*.35)*fold*(.37+blue+pink)*cloud*smoothstep(-.012,.024,lane);
  float nearGas=.5+.5*sin(12.*c.x+5.*roll);
  float face=slope+.206+streak+.103*cos(6.*p.x+.8);
  float broken=bank(face,14.)+.43*bank(face,119.);
  float veil=bank(face+.05,24.)*smoothstep(.32,.64,fray);
  light*=exp(-veil*2.3*tune.y);
  light+=mix(hue,hot,.48)*broken*(.11+blue*.94+pink*.65)*(.32+1.37*wisps)*cloud;
  float tendril=lane+.124+streak*.85;
  light+=hot*bank(tendril,66.)*(.24+blue+pink)*(.23+.86*fray);
  light+=hue*bank(tendril,15.)*(.12+blue+pink)*gas;
  light+=hue*.12*bank(lane+.13,11.)*nearGas*wisps;
  float seam=face-.135+cut*.66+fray*.061;
  float pocket=bank(seam,21.)*(.12+blue+.8*pink);
  light=mix(light,light*vec3(.21,.22,.28),clamp(pocket*tune.y*(.61+fray),0.,1.));
  light+=hot*bank(seam-.038,110.)*pocket*2.31;
  float filaments=fray*.45+wisps*.24+gas*.32;
  light*=.61+.85*filaments;
  light+=mix(hot,hue,.5)*bank(filaments-.56,139.)*(core+blue+pink)*.25*cloud;
  float trans=exp(-.84*tune.y*occlusion-.25*flux);
  // The window compositor expects premultiplied colour. Preserve the
  // brightest channel even where the gas itself is nearly transparent.
  vec3 rgb=expose(light);
  result=vec4(rgb,max(max(.32,1.-trans),max(rgb.r,max(rgb.g,rgb.b))));
}`;

// Three depth populations. The back two are drawn behind the gas.
// Persistent seeds keep the stars fixed to their own drifting planes.
export const cloudStarVertex=coloured+flare+`
out vec3 intensity;
out float rays;
void main(){
  float id=float(gl_VertexID);
  float x=hash(id+35.), y=hash(id+912.), j=hash(id+159.);
  float depth=tune.z>0. ? 1. : .19+.37*hash(id+29.);
  float t=clock.x*tune.x*(.43+.57*drive.z);
  vec2 pos=vec2(x,y)*2.24-1.12;
  pos+=vec2(.044*sin(t*.095+depth),.048*cos(t*.12-depth))*depth;
  gl_Position=vec4(pos,0.,1.);
  float seed=hash(id+37.);
  float glint=pow(seed,130.);
  // Two slow, unrelated breaths plus an occasional random flare (as in dust()).
  float flick=flare(hash(id+71.),clock.x);
  float flash=(.76+.13*sin(clock.x*(.96+1.41*j)+63.*seed)+.13*sin(clock.x*(.33+.6*seed)+29.*j))*(1.+1.2*flick)+audio.z*.63;
  vec3 dye=colour(x);
  dye=mix(dye,vec3(1.),.35);
  float radius=(1.68+pow(seed,6.)*2.14)*(1.+.34*depth)*(1.+.3*flick);
  rays=step(.44,glint);
  gl_PointSize=clamp((radius+rays*(10.+glint*36.))*min(size.x/1120.,size.y/570.),1.45,88.);
  intensity=dye*(.10+.65*seed*seed+rays*glint*1.75)*flash;
}`;
export const cloudStarFragment=common+`
in vec3 intensity;
in float rays;
out vec4 result;
void main(){
  vec2 xy=2.*gl_PointCoord-1.;
  float d=dot(xy,xy);
  float halo=.115*exp(-d*6.)+.26*exp(-d*65.);
  float star=exp(-d*510.)+.58*exp(-abs(xy.x*xy.y)*322.-3.8*sqrt(d));
  vec3 c=intensity*mix(exp(-d*6.7),star+gain*halo,rays);
  result=vec4(c,max(max(c.r,c.g),c.b));
}`;

// The spin axis leans 55° towards the viewer and the magnetic axis is tilted
// 65° from it, so the cone the magnetic axis sweeps contains the line of
// sight: on screen the beams turn full circles in one direction, like a
// lighthouse, instead of swinging to a stop and back (they did with both
// angles at 23.6°). The axis stays at least 30° off the line of sight, so its
// projection never collapses into a point, and for about a quarter of each
// turn the north beam passes behind the star. Both passes use the same
// orthonormal frame, with its third vector pointing at the north pole.
const dipole = `
const float radius=.39;
mat3 poleFrame(){
  const float e=.81915204, f=.57357644; // sin, cos of the spin axis's 55° lean
  const float a=.42261826, b=.90630779; // cos, sin of the 65° magnetic tilt
  vec3 s=vec3(0.,f,e), u=vec3(0.,-e,f), v=vec3(1.,0.,0.);
  float phi=clock.z;
  vec3 orbit=u*cos(phi)+v*sin(phi);
  mat3 frame=mat3(v*cos(phi)-u*sin(phi),a*orbit-b*s,a*s+b*orbit);
  for(int i=0;i<3;i++) frame[i].xy=rot(-.78)*frame[i].xy;
  return frame;
}
`;

export const pulsar=sky+dipole+`
uniform highp sampler3D plasma;
float field(vec3 pos,float lod){
  return textureLod(plasma,pos/64.,lod).r-.5;
}
// Continuous, object-space plasma. Filter the fine layers as the surface
// turns away from the camera instead of snapping between longitude cells.
float turbulence(vec3 p,float lod){
  float f=field(p,lod);
  f+=.52*field(p*2.09,lod+1.);
  f+=.28*field(p*4.23,lod+2.);
  f+=.15*field(p*8.61,lod+3.);
  return f;
}
void main(){
  vec2 p=(vUv-.5)*2./fit();
  float px=2./min(size.x/1.72,size.y);
  mat3 frame=poleFrame();
  vec3 m=frame[2];
  float projected=length(m.xy);
  vec2 axis=m.xy/projected;
  vec2 d=vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
  float t=clock.x, r=length(p), limb=r-radius;
  vec3 north=colour(.03), south=colour(.98), body=colour(.49);
  vec3 shade=mix(south,north,smoothstep(-.44,.44,d.x));
  float pulse=smoothstep(0.,.085,clock.w)*exp(-clock.w*3.9)*drive.x;
  float flux=.68+.24*energy+.16*audio.x+.14*drive.y+.29*pulse;
  float mist=turbulence(vec3(p*2.36,t*.038),-3.);
  float nebula=exp(-sq((d.y+mist*.65)*1.85));
  vec3 c=vec3(.002,.004,.012)+dust(p*23.,0.)*.67+dust(p*7.,1.)*.74;
  c+=shade*(.05+mist*.25+sq(mist)*.45)*nebula*.70;
  float corona=field(vec3(axis,1.)+vec3(p*17.,t*.28),-1.);
  float halo=.34*exp(-abs(limb)*7.5)+(.83+.58*corona)*exp(-abs(limb)*(41.+21.*corona));
  c+=shade*halo*gain*flux;

  if(limb<px){
    vec3 n=vec3(p,sqrt(max(0.,radius*radius-r*r)))/radius;
    vec3 local=n*frame;
    float lod=log2(5.*px/(radius*max(.18,n.z)));
    vec3 q=local*vec3(4.,4.,6.);
    q.xy=rot(.6*local.z+.08*t)*q.xy;
    float flow=turbulence(q+vec3(13.,.09*t,9.),lod);
    float folds=turbulence(q*2.33+flow*1.68-vec3(0.,t*.115,0.),lod+1.);
    float filament=exp(-abs(folds+.34*flow)*16.);
    float grains=field(q*15.,lod+4.);
    float fire=clamp(.43+.79*flow+.60*folds+.16*grains,0.,1.);
    float view=clamp(n.z,0.,1.);
    float fresnel=pow(1.-view,2.);
    float caps=pow(abs(local.z),7.);
    float light=.23+.77*smoothstep(-.6,.92,dot(n,vec3(-.43,.75,.43)));
    vec3 crust=mix(body,shade,.66);
    float hot=(.06+fire*fire*1.53+.76*filament*fire)*light;
    vec3 surface=pow(crust,vec3(1.48))*(hot+.10+caps*.8+1.45*fresnel)*flux;
    surface+=mix(crust,vec3(1.),.72)*(hot*hot*.85+fresnel*.93+caps*.23);
    surface+=shade*(.33+fire)*gain*pow(1.-view,.86);
    c=mix(surface,c,smoothstep(-px,px,limb));
  }
  c+=mix(shade,vec3(1.),.42)*exp(-abs(limb)*120.)*(.5+.6*gain);

  // Two opposed outflows, with a bright spine, a turbulent boundary and
  // diffuse light. All streaks advect outwards in continuous coordinates.
  float signPole=d.x<0.?-1.:1.;
  float x=abs(d.x)-radius*projected;
  if(x>-.22){
    vec3 dye=signPole>0.?north:south;
    float reach=max(0.,x)/projected;
    float pole=length(vec2(x,d.y));
    float front=smoothstep(-.08,.08,m.z*signPole);
    float visible=mix(smoothstep(-px,px,limb),1.,front);
    float width=.026+.10*reach+.012*audio.x;
    float a=d.y/width;
    float emission=flux*tune.y*(.84+.42*front*m.z);
    float bloom=exp(-pole*14.);
    float packet=exp(-sq((reach-1.46*clock.w)*5.))*drive.x*smoothstep(.0,.13,clock.w);
    vec3 beam=dye*bloom*2.15*gain+vec3(1.)*exp(-pole*47.)*3.6;
    if(abs(a)<4. && x>-.04){
      vec3 path=vec3(reach*3.8-t*1.67,a*3.6,signPole*8.+t*.093);
      float warp=field(path,-1.);
      float footprint=3.6*px/width;
      float smoke=turbulence(path+warp*.91,log2(footprint));
      float w=a+.14*warp+.07*smoke;
      float blur=.085+.46*footprint;
      float thread=(.072/blur)*exp(-abs(smoke+warp*.43)/blur-sq(w)*1.18);
      float core=exp(-sq(w)*17.);
      float strands=exp(-sq(w)*1.4)*max(.04,.64+smoke*1.46);
      float fall=smoothstep(-.035,.018,x)*exp(-.83*reach);
      beam+=fall*(1.+.46*packet)*(dye*(2.20*strands+1.05*thread+core+gain*.31*exp(-a*a*.36))
        +mix(dye,vec3(1.),.74)*core*(1.47+smoke));
    }
    c+=beam*visible*emission;
  }
  vec3 rgb=expose(c);
  result=vec4(rgb,max(1.-smoothstep(-px,px,limb),max(rgb.r,max(rgb.g,rgb.b))));
}`;

export const magnetVertex=coloured+dipole+`
out float side,along,shine;
out vec3 point,ink;
vec3 trace(float t, vec3 m, vec3 radial,float span) {
  float h=sin(t);
  return radius*((1.+span*.86*h)*cos(t)*m+2.19*span*h*h*radial);
}
void main(){
  mat3 frame=poleFrame();
  float id=float(gl_InstanceID);
  float angle=tau*(id+.22*hash(id+3.))/14.;
  vec3 radial=frame[1]*cos(angle)+frame[0]*sin(angle);
  float span=.71+.45*hash(id+48.);
  along=float(gl_VertexID/2)/192.;
  float t=along*tau*.5;
  point=trace(t,frame[2],radial,span);
  vec2 tangent=(trace(t+.002,frame[2],radial,span)-point).xy;
  vec2 normal=vec2(-tangent.y,tangent.x)/max(.000001,length(tangent));
  side=gl_VertexID%2==0?-1.:1.;
  float width=clamp(min(size.x/1.72,size.y)*.011,6.,22.);
  gl_Position=vec4(point.xy*fit()+normal*side*width/size,0.,1.);
  float wave=.5+.5*cos(8.*t-clock.x*2.+angle);
  shine=(.15+.29*pow(wave,5.))*(.73+.33*audio.y+.28*audio.z);
  ink=colour(along);
}`;
export const magnetFragment=common+dipole+`
in float side,along,shine;
in vec3 point,ink;
out vec4 result;
void main(){
  float d=length(point.xy);
  float aa=max(.0001,fwidth(d));
  float visibility=point.z>0.?1.:smoothstep(radius-aa,radius+aa,d);
  float intensity=shine*(exp(-side*side*32.)+.21*gain*exp(-side*side*3.));
  // Dim edge-on arcs over the disc so they do not read as solid seams.
  intensity*=.12+.88*smoothstep(radius-.02,radius+.10,d);
  intensity*=visibility*smoothstep(.015,.145,min(along,1.-along));
  intensity*=.62+.38*smoothstep(-.45,.45,point.z);
  result=vec4(ink*intensity,intensity);
}`;
