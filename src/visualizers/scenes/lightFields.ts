import { gradientShader } from "../auroraPalette";

export const uniformNames = ["size","audio","clock","drive","tune","raster","gain","themeTint","uStops[0]","uMix","energy"];
export const common = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec4 audio; // bass, mid, high, phrase
uniform float energy; // section loudness, eased (MusicDynamics.energy)
uniform vec4 clock; // elapsed time, travel, spin, event age
uniform vec4 drive; // impulse, accent, calmness factor, quality
uniform vec4 tune;  // two user controls, history offset, particle count
uniform float gain;
uniform highp sampler2D raster;
const float tau=6.283185307;
float hash(float n){
  vec3 q=fract(vec3(n)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float sq(float x){return x*x;}
mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
vec2 fit(){return min(size.x/1.72,size.y)/size;}
`;

const coloured = common + gradientShader + `
uniform vec3 themeTint;
vec3 colour(float t){
  t=clamp(t,0.,1.);
  vec3 ink=mix(vec3(0.,.89,1.),vec3(.15,.41,1.),smoothstep(.03,.38,t));
  ink=mix(ink,vec3(.51,.31,1.),smoothstep(.35,.67,t));
  ink=mix(ink,vec3(.96,.28,.81),smoothstep(.64,.99,t));
  return mix(ink*mix(vec3(1.),themeTint,.23),pow(auroraColour(t),vec3(.56)),uMix);
}
`;

// Each strip covers the space below the ridge and a narrow luminous fringe above it.
// Emit from the oldest row down to the front so closer slopes occlude distant ones.
export const ridgeVertex = coloured + `
out float heightPx,light,fade;
out vec3 tint;
void main(){
  int row=gl_InstanceID;
  int i=gl_VertexID/2;
  // Slide each captured ridge continuously. Sampling stays at the row
  // centre, so a single drum hit never interpolates into two mountains.
  float distanceInRows=tune.w-1.-float(row)+tune.x;
  float age=distanceInRows/tune.w;
  float visibility=smoothstep(0.,.92,distanceInRows)*smoothstep(0.,1.4,tune.w-distanceInRows);
  float x=float(i)/512.;
  float k=mix(1.,.68,age);
  float u=(x-.5)/k*.66+.5;
  float v=fract((tune.z-(tune.w-1.-float(row))+.5)/72.);
  float amp=texture(raster,vec2(clamp(u,.006,.994),v)).r;
  float smoothAmp=texture(raster,vec2(u-.013,v)).r+texture(raster,vec2(u+.013,v)).r;
  float h=amp*mix(.37*smoothAmp+.26*amp,amp,age)*(.63+.37*k)*tune.y;
  h*=1.+.018*hash(float(i)*7.+floor(v*72.));
  float y=.04+.60*age+.42*h;
  heightPx=gl_VertexID%2==0?-size.y*.16:max(12.,size.y*.016);
  gl_Position=vec4(x*2.-1.,(y+heightPx/size.y)*2.-1.,0.,1.);
  tint=colour(x);
  fade=visibility*(1.-age*.50);
  light=smoothstep(.0,.07,amp)*(.18+amp*1.34)*(.86+.14*hash(float(i)/4.+floor(v*72.)));
}`;
export const ridgeFragment = common + `
in float heightPx,light,fade;
in vec3 tint;
out vec4 result;
void main(){
  if(light<.001)discard;
  float d=abs(heightPx)/max(.78,size.y/770.);
  float edge=exp(-d*d*.76);
  float halo=exp(-d*.41)*gain;
  float slope=smoothstep(0.,3.,-heightPx)*(1.-smoothstep(.07,.16,-heightPx/size.y));
  vec3 c=tint*(edge+.5*halo+.028*exp(-d*.083))*light*fade;
  c+=vec3(.55,.81,1.)*edge*pow(light,3.)*.29*fade;
  c+=tint*pow(hash(dot(floor(gl_FragCoord.xy),vec2(17.,123.))),19.)*max(0.,light-.39)*halo*.64*fade;
  result=vec4(c,fade*max(.39*slope*smoothstep(.0,.31,light),max(.84*edge,.13*halo)));
}`;

// Far to near. Coordinates are in camera space, +z towards the viewer.
// Each tip is reached by a curved spine. The blade rolls about that spine.
const corolla = coloured + `
uniform int blade;
const vec3 tips[8]=vec3[8](
  vec3(.155,.465,-.69),vec3(-.615,.42,-.55),vec3(.693,.32,-.51),
  vec3(-.92,.078,-.15),vec3(.912,.073,-.09),
  vec3(-.646,-.345,.39),vec3(.557,-.348,.46),vec3(-.168,-.342,.71));
const float widths[8]=float[8](.145,.153,.16,.125,.126,.162,.178,.128);
const float arches[8]=float[8](.042,.039,.025,.119,.066,.154,.166,.081);
const float bends[8]=float[8](-.053,.026,-.019,-.023,.016,-.054,.046,-.048);
const float rolls[8]=float[8](.63,-.9,.75,-.62,.76,.84,-.83,.7);
vec3 bladePoint(int b, float t, float w) {
  vec3 tip=tips[b];
  float id=float(b), time=clock.x*(.28+.72*drive.z);
  float wave=sin(t*3.141593), curl=smoothstep(.66,1.,t);
  float beat=(audio.x-.33)*tune.x*drive.z;
  float breath=sin(time*.73+id*.89)*.014+audio.w*.023;
  // Louder sections open the flower a little further; it closes again slowly.
  float opening=beat*.077+breath+(energy-.45)*.05*drive.z;
  float flex=sin(id*3.32+time*.63+t*1.63)*(.011+.029*audio.y*drive.z);
  vec3 root=vec3(.009*tip.x,-.072+.006*tip.y,0.);
  vec3 p=mix(root,tip,t);
  p.x+=bends[b]*wave+opening*tip.x*t*.42;
  p.y+=arches[b]*wave+flex*t*t-opening*t*(.62+tip.z*.34);
  p.y+=curl*curl*(.03*rolls[b]+.011*sin(time+id));
  float turn=sin(t*6.283)*t;
  if(b==1 || b==2){
    p.x+=sign(tip.x)*(.042*turn-.025*wave);
    p.y+=.064*wave;
  }else if(b==3 || b==4){
    p.y+=turn*(b==3 ? -.012 : .038)+curl*curl*(b==3 ? -.035 : .044);
  }else if(b>=5){
    p.y+=.038*turn-.014*wave;
    if(b==7){ p.x+=.024*turn; p.y-=.054*wave; }
    if(b==6){ p.y+=.026*wave; p.x-=.028*turn; }
    p.x+=sign(tip.x)*.037*turn;
  }
  p.z+=wave*(.086+.085*rolls[b])+opening*t*tip.z;
  float roll=rolls[b]*(t*2.88-1.01)+flex*3.2;
  float ripple=sin(t*11.-time*1.23+id*1.4+w*2.1);
  p.y+=wave*(.012+.014*audio.y)*ripple;
  float width=widths[b]*pow(max(0.,wave),1.04)*(.96+.08*cos(t*6.+id));
  vec2 axis=normalize(tip.xy-root.xy);
  vec2 normal=vec2(-axis.y,axis.x);
  float flute=.065*sin(w*8.+t*4.+id)+.049*sin(w*13.-time*.51+t*4.);
  float cup=w*w*(.32+.11*sin(id+time*.7))+flute;
  p.xy+=normal*width*(w*cos(roll)-cup*sin(roll));
  p.y+=width*(.28*w*w+.09*cos(w*3.+time*.63));
  p.z+=width*(w*sin(roll)+cup*cos(roll));
  return p;
}
float project(vec3 p) {
  p.xz=rot(.076*sin(clock.x*.27)*drive.z)*p.xz;
  p.yz=rot(.044*sin(clock.x*.39)*drive.z)*p.yz;
  float perspective=1./(1.-.155*p.z);
  vec2 xy=p.xy*perspective*min(size.x*.98,size.y*1.76)/size;
  gl_Position=vec4(xy,0.,1.);
  return perspective;
}
vec3 pigment(float x){
  vec3 dye=colour(.51+x*.61);
  return pow(dye,vec3(2.46));
}
`;

// A translucent sheet between point layers dims the light behind it.
// The same surface is evaluated for both passes on every frame.
export const veilVertex=corolla+`
out vec4 veil;
void main(){
  int j=gl_VertexID;
  float t=float(j/2)/64.;
  float w=float(gl_InstanceID+j%2)/10.-1.;
  vec3 p=bladePoint(blade,t,w);
  project(p);
  float mask=(1.-smoothstep(.86,1.,abs(w)))*smoothstep(0.,.25,t);
  veil=vec4(pigment(p.x)*.007, .78)*mask;
}`;
export const veilFragment=`#version 300 es
precision highp float;
in vec4 veil;
out vec4 result;
void main(){result=veil;}`;

export const blossom=corolla+`
out vec3 vColor;
out float vMote;
void main(){
  float i=float(gl_VertexID), b=float(blade);
  float seed=i+b*13319.;
  float a=hash(seed+17.),j=hash(seed+59.),k=hash(seed+117.),h=hash(seed+317.);
  vec3 p;
  float glow,diameter,white=0.;
  vMote=0.;
  if(blade==10){
    // Two receding petals seen through the gaps below the near whorl.
    float s=mod(i,2.)*2.-1.;
    float width=sin(a*3.14159);
    p=vec3(a*(s*.274+.068)+width*(j-.5)*.27+.079*width*s,
      -.071-a*.266-width*(.06+.051*cos(j*4.+a*6.)+.027*(k-.5))+.012*sin(a*8.+clock.x+s),-.39*a);
    p.y+=a*audio.x*.045*drive.z+.016*width*sin(clock.x*.72+a*6.+s);
    glow=.075*(.4+.6*h)*width*(.26+pow(abs(sin(j*74.+k*.12)),4.));
    diameter=1.5+k*1.86;
  }else if(blade==8){
    // Stamen filaments grow from the throat. Each anther has a small cluster.
    const vec2 crown[9]=vec2[9](
      vec2(-.167,.227),vec2(-.139,.292),vec2(-.08,.201),vec2(-.047,.335),
      vec2(.026,.252),vec2(.072,.371),vec2(.13,.292),vec2(.175,.249),vec2(.235,.207));
    float n=mod(i,9.);
    vec2 anther=crown[gl_VertexID%9];
    bool head=k>.68;
    float length=anther.y;
    float t=head ? 1. : a;
    float arc=anther.x;
    p=vec3(arc*t*(.37+.63*t),-.075+length*(t+.145*sin(t*3.14159)),.084-.085*sin(n)*t);
    p.x+=sin(clock.x*.94+n*.8)*.013*t*t;
    p.y+=sin(clock.x*.8+n)*.009*t;
    vec2 disk=vec2(cos(j*tau),sin(j*tau))*pow(h,1.3);
    p.xy+=disk*(head?.015:.0018);
    glow=(head?.27:.42)*(.71+audio.z*2.4+.23*sin(n+clock.x))*(.52+.67*t);
    diameter=head ? 2.8+2.*pow(a,5.) : 3.45;
    white=head?.41:.17;
  }else if(blade==9){
    // Only release pollen from actual tips. A packet lives through the
    // entire beat interval, with zero light at both ends of its lifetime.
    int source=gl_VertexID%8;
    vec3 tip=bladePoint(source,1.,0.);
    vec3 tangent=normalize(tip-bladePoint(source,.947,0.));
    bool hit=i<tune.w*.24;
    float life=hit ? clamp((clock.w-.23*h)/.98,0.,1.) : fract(clock.x*(.115+.1*k)+a);
    p=tip+tangent*life*(.077+.285*j);
    p+=vec3(h-.5,k-.5,j-.5)*(.024+life*.47);
    p.y+=life*life*(.113+.18*j);
    p.x+=.06*sin(life*5.+h*6.)*life;
    float fade=sin(life*3.14159);
    glow=tune.y*fade*(.082+.46*pow(j,3.))*(hit ? drive.x*2. : 1.);
    diameter=1.85+3.4*h;
    white=.15;
    if(h>.983){ vMote=1.; diameter=14.+21.*k; glow*=.078; }
  }else{
    // Independent, phase-stable streams. Most grains loosely trace a
    // vein, others drift between streams or follow the two curled margins.
    bool silk=i<tune.w*.625;
    float lane=mod(i,32.);
    float w=(lane+.5)/16.-1.;
    float t=silk ? (floor(i/32.)+.32*a)/ceil(tune.w*.625/32.) : a;
    t=.008+.987*t;
    float offset=sin(t*8.+lane*.84-clock.x*.73+b)*.012;
    bool rim=!silk && k>.74;
    if(rim)w=sign(w+.001)*(.98-.11*h*h);
    else w+=offset+(k-.42)*(silk?.009:.27);
    w=clamp(w,-.996,.996);
    float travel=clock.x*.083+hash(lane+b*64.)+t*.16;
    t+=.028*sin(travel*6.283)*sin(t*3.14159);
    p=bladePoint(blade,t,w);
    p+=vec3(k-.5,j-.5,h-.5)*(silk?.0016:.003+.022*pow(h,6.));
    float thread=pow(hash(lane+43.*b),4.);
    float edge=pow(abs(w),6.);
    float pulse=.86+.22*sin(t*19.-clock.x*2.2+lane*.28+b);
    float focus=(.45+.55*smoothstep(.005,.34,t))*(1.-smoothstep(.89,1.04,t)*.5);
    glow=(.095+.54*thread+.67*edge+.12*pow(k,8.))*pulse*(.46+.94*h)*focus;
    glow*=mix(.83,1.12,smoothstep(-.5,.58,p.z));
    diameter=silk ? 2.63+.6*h : 1.86+1.39*h+.39*edge;
    white=.003+.028*edge;
    if(!silk && h>.90){glow*=2.25; diameter+=.78; white+=.09;}
    float surge=smoothstep(.78,.998,sin(t*9.-clock.x*2.+lane*.56+b));
    glow*=sqrt(10500./tune.w)*(1.+surge*(.59+.77*audio.y));
    glow*=1.-smoothstep(.91,1.,t)*.78;
    float throat=exp(-t*7.);
    glow*=1.+throat*.93;
    white+=throat*.2;
    glow+=.31*pow(max(0.,1.-abs(w-.28*sin(t*5.+b))),27.)*focus;
  }
  float depth=project(p);
  vec3 dye=pigment(p.x);
  if(blade==8)dye=mix(dye,vec3(1.,.29,.73),.54);
  vColor=mix(dye,vec3(1.),white)*glow*1.18*(.66+.5*energy);
  gl_PointSize=clamp(diameter*depth*min(size.x/1050.,size.y/550.),1.35,48.);
}`;
export const tunnel = coloured + `
out vec3 tint;
out vec2 shape;
vec2 path(float z) {
  return vec2(.46+.12*sin(clock.x*.245),.035+.08*cos(clock.x*.23))*(1.-exp(-z*.73))
    +vec2(.31*sin(z*.8+clock.x*.34),.12*cos(z*.54+clock.x*.22))*exp(-z*.61);
}
void main(){
  float id=float(gl_VertexID);
  float seed=hash(id+14.), h=hash(id+87.), j=hash(id+867.);
  // Concentrate the inner stream on five helices, leaving the other
  // particles free to form diffuse dust between them.
  float thread=step(.56,hash(id+152.));
  float z=fract(seed-clock.y*.046)*13.+.39;
  float a=floor(h*5.)*tau/5.+(j-.5)*mix(.38+1.04*pow(hash(id+79.),2.8),.128,thread);
  a+=tune.y*(log(1.+z)*1.67+clock.z*.32)+sin(z*2.+a*3.+clock.x*.45)*.12;
  float ring=exp(-sq((z-10.+clock.w*6.)*1.65))*drive.x*smoothstep(0.,.09,clock.w);
  float r=.93+.066*sin(a*5.-clock.x+z*1.36)+audio.x*.062*sin(a*3.+z);
  r+=(hash(id+33.)-.5)*mix(.16+.72*pow(j,4.),.085,thread)+.044*ring;
  vec2 dir=vec2(cos(a),sin(a));
  vec2 q=path(z)+dir*r*1.24/z;
  float fade=smoothstep(.42,1.,z)*(1.-smoothstep(10.,13.38,z));
  gl_Position=vec4(q*fit(),0.,1.);
  float closeDepth=1./z;
  float s=(1.32+closeDepth*4.7)*(.6+j*j);
  s*=mix(1.,.73,thread);
  float tail=1.+min(2.8,closeDepth*tune.x*drive.z)*(1.-thread*.73);
  gl_PointSize=clamp(s*tail*size.y/430.,2.,56.);
  shape=vec2(atan(dir.y,dir.x),tail);
  tint=colour(.55+q.x*.48+sin(a)*.09)*fade*(.134+.43*pow(j,5.)+.113*closeDepth+ring*.41);
  tint*=mix(.93,2.14,thread);
  tint*=mix(1.,1.+audio.z,step(.82,j))*min(1.8,109000./tune.w)/(1.+.084*z*z);
}`;
export const sprite = common + `
in vec3 tint;
in vec2 shape;
out vec4 result;
void main(){
  vec2 uv=rot(shape.x)*(gl_PointCoord-.5)*vec2(1.,shape.y);
  float d=dot(uv,uv);
  float f=exp(-d*39.)+.124*gain*exp(-d*12.);
  vec3 c=tint*f;
  result=vec4(c,max(max(c.x,c.y),c.z));
}`;
