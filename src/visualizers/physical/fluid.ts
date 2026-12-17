import { sizes, type PhysicalMotion } from "./motion";
import { FULLSCREEN_VERTEX } from "../gl/program";
import { vessel, glassFragment } from "./vessel";
import type { Device } from "./device";
import type { VisualizerPanelArt, VisualizerSceneOptions } from "../visualizerScene";

const lighting = `
// Integrate the specular strip over the pixel footprint so thin reflections
// lose energy gradually instead of blinking between adjacent pixels.
float integral(float x,float w){return w*sign(x)*(1.-exp(-abs(x)/w));}
float stripe(float v,float width){
  float span=max(.0001,.55*fwidth(v));
  return (integral(v+span,width)-integral(v-span,width))/(2.*span);
}
vec3 liquid(vec3 n,float shade,float detail){
  vec3 eye=normalize(vec3(0.,.23,1.));
  float f=pow(1.-clamp(dot(n,eye),0.,1.),3.);
  vec3 r=reflect(-eye,n);
  vec3 gold=vec3(1.,.57,.22),blue=vec3(.31,.59,.96),white=vec3(1.,.92,.78);
  float x=r.x,y=r.y,z=r.z;
  float lateral=x+.11*y-.12*z;
  float horizon=y+.12*x+.065*z;
  // Soft boxes occupy finite areas of the reflected room. Leave broad
  // regions of black between them and taper the rim toward the base.
  float panel=exp(-8.*pow(abs(y-.38),2.));
  float rear=smoothstep(-.2,.68,-z);
  vec3 light=vec3(.007,.009,.016)+vec3(.018,.024,.04)*max(y,0.);
  light+=blue*panel*stripe(lateral-.64,.19)*.54;
  light+=vec3(.83,.94,1.)*panel*stripe(lateral-.58,.027)*1.14;
  light+=blue*panel*stripe(lateral-.48,.014)*.58;
  light+=white*stripe(lateral+.69,.025)*1.55*panel;
  light+=gold*stripe(lateral+.7,.16)*.48*panel;
  light+=gold*(.25*stripe(horizon-.22,.11)+.93*stripe(horizon-.23,.023))*rear;
  light+=white*stripe(horizon-.23,.009)*1.6*rear;
  light+=blue*(.11*stripe(horizon-.73,.13)+.55*stripe(horizon-.72,.022))*(1.-rear);
  light+=vec3(.78,.86,.98)*stripe(x-.13,.065)*stripe(y-.93,.08)*detail;
  light+=white*stripe(x+.18,.016)*stripe(y-.64,.088)*detail*1.2;
  light+=f*mix(gold,blue,smoothstep(-.27,.54,n.x))*(.24+.54*abs(n.x))*max(.02,n.y+.18);
  light+=vec3(.59,.78,1.)*stripe(x+.49-.04*y,.017)*smoothstep(-.95,-.17,y)*.48;
  light+=white*stripe(y-.045+.34*x,.025)*smoothstep(.80,.98,x)*.68;
  light+=white*pow(f,4.)*(.28+.7*max(0.,-n.x))*smoothstep(.55,.9,shade);
  return light*shade;
}`;
const mesh = `#version 300 es
precision highp float;
uniform vec2 fit;
uniform int width;
uniform vec4 drive,flow;
out vec3 normal;
out float shade;

// Keep the magnetic sites fixed. Sound changes the pressure above them,
// with the central group leading the outer peaks by a fraction of a beat.
float hill(vec2 p,vec2 center,vec2 radius){
  vec2 q=(p-center)/radius;
  return exp(-dot(q,q));
}
float height(vec2 p){
  float t=flow.x,mid=drive.y;
  float core=drive.x+.27*drive.z;
  float flank=drive.w;
  float left=.66*hill(p,vec2(-.54,-.08),vec2(.165,.42));
  float right=.48*hill(p,vec2(.57,.14),vec2(.14,.36));
  float center=.92*hill(p,vec2(.105,-.04),vec2(.146,.49))
              +.34*hill(p,vec2(-.075,-.09),vec2(.17,.40));
  float shoulder=.23*hill(p,vec2(-.27,.2),vec2(.11,.28));
  float field=left+right+center+shoulder;
  float tilt=flow.y+.07*sin(t*.85);
  float bulge=core*center+flank*(left*(1.-tilt)+right*(1.+tilt)+shoulder*(.45+mid));
  // Stagger neighbouring heights while the roots stay anchored to the plate.
  float wave=.085*sin(15.*p.x+2.1*p.y-1.6*t)+.07*sin(24.*p.x+1.22*t);
  bulge*=1.+wave+.13*mid*sin(11.*p.x+1.8*t);
  vec2 cell=p*vec2(10.85,2.94)+.105*sin(p.yx*8.)+.12*sin(p.xy*vec2(14.,5.));
  cell.x+=.20*sin(cell.y*3.14);
  vec2 j=fract(cell+.5)-.5;
  // A rounded cap prevents the normal flipping at a singular tip. Fade the
  // crest before the cell wraps so neighbouring peaks meet without a seam.
  float radius=sqrt(dot(j,j)+.0036);
  float power=1.18*flow.z+.72*max(0.,1.6-flow.z);
  float ridge=pow(max(0.,1.-2.255*(radius-.06)),power);
  float ripple=sin(p.x*17.+p.y*4.-2.*t)+.4*cos(p.x*22.+5.*p.y+t);
  float boundary=1.-smoothstep(.8,1.,dot(p,p));
  float response=mix(core,flank,smoothstep(.2,.48,abs(p.x)));
  float h=bulge*(.57+.43*ridge)+.185*response*ridge*smoothstep(.025,.38,field);
  // Soften the tallest crests as they approach the glass.
  float excess=max(0.,h-.94);
  h=min(h,.94)+excess/(1.+3.9*excess);
  return boundary*(294.*h+3.*response*ripple+2.*sin(p.x*8.+p.y*2.));
}
void main(){
  vec2 p=vec2(float(gl_VertexID%width)/float(width-1),float(gl_VertexID/width)/float(width/2-1))*2.-1.;
  p.y*=sqrt(max(0.,1.-p.x*p.x));
  float h=height(p);
  float dx=height(p+vec2(.004,0))-height(p-vec2(.004,0));
  float dz=height(p+vec2(0,.009))-height(p-vec2(0,.009));
  float slopeX=dx/3.92+flow.w*.09*cos(p.x*163.+flow.x*3.);
  float slopeZ=dz/3.42+flow.w*.055*sin(p.y*120.+flow.x*2.);
  normal=vec3(-slopeX,1.,-slopeZ);
  float lean=.03*drive.x+(.026+.024*drive.y)*sin(p.x*12.+flow.x)+.044*sin(p.x*16.+.98*p.y);
  normal.y-=lean*normal.x;
  vec2 pixel=vec2(600.+p.x*490.+lean*h,435.+p.y*46.-h);
  gl_Position=vec4((pixel/vec2(600,330)-1.)*fit*vec2(1,-1),-p.y*.76-h*.00043,1.);
  shade=.55+.39*smoothstep(0.,75.,h)+.18*p.y;
}`;
const surface = `#version 300 es
precision highp float;
in vec3 normal;
in float shade;
uniform float detail;
out vec4 result;
${lighting}
void main(){
  vec3 n=normalize(normal);
  result=vec4(liquid(n,shade,detail),1.);
}`;
const drops = `#version 300 es
precision highp float;
uniform vec2 fit;
uniform vec3 jump;
void main(){
  float i=float(gl_VertexID);
  float side=i==0. ? 1. : -1.;
  float u=clamp((jump.x-.08-.047*i)/(.44+.035*i),0.,1.);
  float t=4.*u*(1.-u);
  vec2 p=vec2(600.+side*(265.+36.*u),425.-t*(165.+24.*i)*jump.y);
  gl_Position=vec4((p/vec2(600,330)-1.)*fit*vec2(1,-1),.31,1.);
  if(u<=0.||u>=1.) gl_Position.x=3.;
  gl_PointSize=max(1.,jump.z*(10.-3.*i)*smoothstep(.0,.4,t));
}`;
const bead = `#version 300 es
precision highp float;
out vec4 result;
${lighting}
void main(){
  vec2 uv=gl_PointCoord*2.-1.;
  float r=dot(uv,uv);
  float halfPixel=.5*fwidth(r);
  float coverage=1.-smoothstep(1.-halfPixel,1.+halfPixel,r);
  vec3 n=normalize(vec3(uv.x,-uv.y,sqrt(max(0.,1.-r))));
  vec3 color=liquid(n,1.,1.);
  if(coverage<=0.)discard;
  result=vec4(color*coverage,coverage);
}`;

export function fluid(d: Device, get: () => VisualizerSceneOptions, art?: VisualizerPanelArt) {
  const g = d.gl, w = sizes[d.tier].grid;
  const back = d.layer((c, mark) => vessel(c, d.accent, art?.panel, mark), true);
  const glass=d.program(FULLSCREEN_VERTEX,glassFragment,["fit","scene","eco"]);
  const tex=d.keep(g.createTexture(),t=>g.deleteTexture(t));
  g.bindTexture(g.TEXTURE_2D,tex);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
  let width=0,height=0;
  function front(){
    g.bindTexture(g.TEXTURE_2D,tex);
    if(width!==g.drawingBufferWidth||height!==g.drawingBufferHeight){
      width=g.drawingBufferWidth;height=g.drawingBufferHeight;
      g.texImage2D(g.TEXTURE_2D,0,g.RGBA,width,height,0,g.RGBA,g.UNSIGNED_BYTE,null);
    }
    g.copyTexSubImage2D(g.TEXTURE_2D,0,0,0,0,0,width,height);
    g.disable(g.BLEND);
    g.useProgram(glass.program);
    g.uniform2fv(glass.uniforms.fit,d.fit);
    g.uniform1f(glass.uniforms.eco,d.tier===0?1:0);
    g.uniform1i(glass.uniforms.scene,0);
    g.drawArrays(g.TRIANGLES,0,3);
  }
  const pool = d.program(mesh, surface, ["fit", "width", "drive", "flow", "detail"]);
  const beads = d.program(drops, bead, ["fit", "jump"]);
  const IndexArray = w*w/2 > 65536 ? Uint32Array : Uint16Array;
  const indices = new IndexArray((w - 1) * (w / 2 - 1) * 6);
  for (let j = 0, k = 0; j < w / 2 - 1; j++)for (let i = 0; i < w - 1; i++) {
    const a = j * w + i;
    indices[k++] = a; indices[k++] = a + w; indices[k++] = a + 1;
    indices[k++] = a + 1; indices[k++] = a + w; indices[k++] = a + w + 1;
  }
  const vao = d.vao();
  g.bindVertexArray(vao); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, d.buffer());
  g.bufferData(g.ELEMENT_ARRAY_BUFFER, indices, g.STATIC_DRAW); g.bindVertexArray(null);
  return (m: PhysicalMotion) => {
    const opts = get(), u = pool.uniforms;
    d.begin(); back();
    g.enable(g.DEPTH_TEST); g.disable(g.BLEND);
    g.useProgram(pool.program);
    g.uniform2fv(u.fit, d.fit);
    g.uniform1i(u.width, w);
    const gain = opts.calm ? .68 : 1;
    g.uniform4f(u.drive, m.fluidHeight * gain, m.mid, m.fluidPulse * gain, m.fluidOuter * gain);
    g.uniform4f(u.flow, m.time, m.balance * .16, opts.settings.fluidSharpness ?? 1.6, m.high);
    g.uniform1f(u.detail, d.tier === 0 ? 0 : 1);
    g.bindVertexArray(vao);
    g.drawElements(g.TRIANGLES, indices.length, indices.BYTES_PER_ELEMENT === 4 ? g.UNSIGNED_INT : g.UNSIGNED_SHORT, 0);
    g.bindVertexArray(null);
    if (m.age < .61 && m.launch > 0) {
      g.enable(g.BLEND);
      g.useProgram(beads.program);
      g.uniform2fv(beads.uniforms.fit, d.fit);
      g.uniform3f(beads.uniforms.jump, m.age, m.launch, d.scale);
      g.drawArrays(g.POINTS, 0, 2);
    }
    g.disable(g.DEPTH_TEST); front();
  };
}
