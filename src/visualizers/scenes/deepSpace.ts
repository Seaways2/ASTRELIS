import { common } from "./lightFields";

const sky = common + `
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
vec3 dust(vec2 p){
  vec2 i=floor(p), uv=fract(p);
  float h=random2(i);
  vec2 q=uv-.12-.76*vec2(random2(i+3.),random2(i-17.));
  float d=dot(q,q);
  float flash=.8+sin(h*67.+clock.x)*.18+audio.z*.33;
  float spot=exp(-1800.*d)+gain*(.21*exp(-100.*d)+.16*exp(-abs(q.x*q.y)*520.)*exp(-22.*d));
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
  vec3 hue=mix(vec3(.012,.69,1.),vec3(.19,.29,1.),smoothstep(-.63,-.09,hx));
  hue=mix(hue,vec3(.77,.22,1.),smoothstep(-.16,.29,hx));
  hue=mix(hue,vec3(1.,.047,.205),smoothstep(.29,.81,hx));
  vec3 hot=mix(vec3(.39,.94,1.),vec3(1.,.44,.94),smoothstep(-.44,.35,hx));
  hot=mix(hot,vec3(1.,.293,.154),smoothstep(.53,.86,hx));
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
  light+=vec3(.89,.75,1.)*core*core*(.26+fronts+sparks)*gain;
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
  result=vec4(expose(light),max(.32,1.-trans));
}`;

// Three depth populations. The back two are drawn behind the gas.
// Persistent seeds keep the stars fixed to their own drifting planes.
export const cloudStarVertex=common+`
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
  float flash=.84+.19*sin(clock.x*(.96+1.41*j)+63.*seed)+audio.z*.63;
  vec3 dye=mix(vec3(.37,.64,1.),vec3(1.,.64,.36),smoothstep(.56,.89,j));
  dye=mix(dye,vec3(1.),.35);
  float radius=(1.68+pow(seed,6.)*2.14)*(1.+.34*depth);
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

// The sphere and field lines share the same tilted rotation and orthographic camera.
export const pulsar=sky+`
void main(){
  vec2 p=(vUv-.5)*2./fit();
  float r=length(p), radius=.418;
  float ca=.5735764, sa=.819152;
  vec3 s=vec3(0.,sa,ca), u=vec3(0.,-ca,sa), v=vec3(1.,0.,0.);
  float phi=clock.z;
  vec3 m=ca*s+sa*(u*cos(phi)+v*sin(phi));
  m.xy=rot(-.31)*m.xy;
  float projected=length(m.xy);
  vec2 axis=projected<.0001?vec2(1.,0.):m.xy/projected;
  vec2 d=vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
  float t=clock.x;
  float face=smoothstep(.965,.9999,abs(m.z));
  vec3 ice=vec3(.04,.66,1.),violet=vec3(.40,.16,1.);
  vec3 c=vec3(.004,.007,.044)+dust(p*25.)*.58+dust(p*8.)*.55;
  float haze=fbm(p*1.94+t*.025);
  c+=mix(violet,ice,.5+.44*sin(p.x*3.+p.y))*pow(haze,4.)*.92;
  float limb=abs(r-radius);
  c+=vec3(.056,.25,1.)*(.21*exp(-limb*5.)+1.4*exp(-limb*62.))*gain;
  float z=sqrt(max(.0,radius*radius-r*r));
  if(r<radius) {
    vec3 n=vec3(p,z)/radius;
    vec3 local=vec3(rot(.31)*n.xy,n.z);
    vec3 b=vec3(dot(local,v),dot(local,u),dot(local,s));
    b.xy=rot(phi)*b.xy;
    vec2 uv=vec2(atan(b.y,b.x)/tau+.5,acos(clamp(b.z,-1.,1.))/tau)*48.;
    uv.x+=uv.y*.48;
    vec2 cell=floor(uv),f=fract(uv);
    cell.x=mod(cell.x,48.);
    float tri=step(1.,f.x+f.y);
    float h=random2(cell+tri*39.);
    vec3 facet=normalize(n+vec3(h-.5,random2(cell-18.+tri)-.5,0.)*.49);
    float l=abs(dot(facet,normalize(vec3(.62,.87,.41))));
    float arc=pow(1.-n.z,2.);
    float line=min(min(f.x,1.-f.x),min(f.y,1.-f.y));
    float detail=smoothstep(.02,.21,length(b.xy));
    c=vec3(.012,.041,.205)*(.42+h+1.7*l);
    c+=vec3(.025,.33,1.)*(pow(l,7.)+pow(h,8.)*.56+arc*2.+.18*detail*exp(-line*52.));
    c+=vec3(.71,.93,1.)*(pow(l,36.)*2.8+arc*arc+pow(h,42.)+.055*detail*exp(-line*29.))*gain;
    c+=violet*pow(max(0.,dot(facet,normalize(vec3(-.8,.59,.1)))),9.)*2.;
  }
  for(int i=0;i<2;i++){
    float signPole=i==0?1.:-1.;
    vec3 col=i==0?ice:violet;
    float nearPole=signPole*m.z;
    float x=d.x*signPole-radius*projected;
    float width=.014+.042*audio.x*.24+.16*max(0.,x)/max(.16,projected);
    float a=d.y/width;
    float reach=max(.0,x)/max(.045,projected);
    float visible=mix(smoothstep(radius-.004,radius+.004,r),1.,smoothstep(-.08,.08,nearPole));
    float cone=smoothstep(-.017,.016,x)*(1.-smoothstep(1.75,3.22,reach));
    float streak=noise(vec2(a*29.,reach*1.7-t*2.));
    float strength=exp(-a*a*1.63)*(.43+streak*1.14)+exp(-abs(a)*25.);
    strength+=.44*exp(-sq(abs(a)-.92)*210.)+.23*gain*exp(-a*a*.19);
    float pole=length(vec2(x,d.y));
    float emission=(.7+.48*energy+.28*drive.y+.36*smoothstep(0.,.052,clock.w)*exp(-clock.w*5.)*drive.x)*tune.y;
    float light=cone*strength*(1.-face)+exp(-pole*23.)*3.6;
    c+=(col*light+vec3(.72,.96,1.)*(exp(-pole*45.)*6.+.27*pow(light,2.)))*visible*emission;
    if(nearPole>0.&&drive.z>.5){
      float lens=exp(-sq(pole/.19))+.54*exp(-abs(p.y)*107.-abs(p.x)*3.);
      float sparks=pow(noise(vec2(atan(p.y,p.x)*87.,r*6.-t*6.)),12.)*exp(-r*3.);
      c+=col*face*min(1.3,emission)*(lens+sparks*3.);
    }
  }
  result=vec4(expose(c),.91);
}`;

// Sweep each meridian from +m to -m in its own plane. A ribbon is a
// triangle strip in screen space, depth-tested against the analytic sphere.
export const magnetVertex=common+`
out float side,along,shine;
out vec3 point;
vec3 trace(float t, vec3 m, vec3 radial) {
  return .418*((1.+.97*sin(t))*cos(t)*m+2.43*sq(sin(t))*radial);
}
void main(){
  float ca=.5735764,sa=.819152,phi=clock.z;
  vec3 s=vec3(0.,sa,ca),u=vec3(0.,-ca,sa),v=vec3(1.,0.,0.);
  vec3 orbit=u*cos(phi)+v*sin(phi);
  vec3 m=ca*s+sa*orbit;
  float angle=tau*float(gl_InstanceID)/18.;
  vec3 radial=(ca*orbit-sa*s)*cos(angle)+(v*cos(phi)-u*sin(phi))*sin(angle);
  m.xy=rot(-.31)*m.xy;
  radial.xy=rot(-.31)*radial.xy;
  along=float(gl_VertexID/2)/192.;
  float t=along*tau*.5;
  point=trace(t,m,radial);
  vec2 tangent=(trace(t+.002,m,radial)-point).xy;
  vec2 normal=vec2(-tangent.y,tangent.x)/max(.000001,length(tangent));
  side=gl_VertexID%2==0?-1.:1.;
  gl_Position=vec4(point.xy*fit()+normal*side*5./size,0.,1.);
  shine=.34+.43*pow(.5+.5*cos(14.*t-clock.x*1.8+angle),4.);
}`;
export const magnetFragment=common+`
in float side,along,shine;
in vec3 point;
out vec4 result;
void main(){
  float d=dot(point.xy,point.xy);
  if(d<.418*.418 && point.z<sqrt(.418*.418-d))discard;
  vec3 hue=mix(vec3(.027,.51,1.),vec3(.52,.083,1.),along);
  float intensity=shine*(exp(-side*side*54.)+.12*gain*exp(-side*side*3.));
  intensity*=smoothstep(.0,.125,min(along,1.-along));
  result=vec4(hue*intensity,intensity);
}`;
