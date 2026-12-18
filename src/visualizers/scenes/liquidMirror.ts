import { Gradient, gradientShader, gradientUniforms } from "../auroraPalette";
import { createProgram, createTarget, deleteTarget, FULLSCREEN_VERTEX, type GL, type Program, type RenderTarget } from "../gl/program";
import { frameIsDue, nextFrameDue, RESTART_AFTER_MS, spectrumRise } from "../framePacing";
import { MusicDynamics } from "../musicDynamics";
import type { BarSpectrumState, VisualizerSceneOptions, VisualizerScene, VisualizerSurface, visualizerTargetFps, barSpectrumLevels } from "../visualizerScene";

const upper = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 frag;
uniform float uFinish;
uniform highp sampler2D uBands;
uniform vec4 uView;
uniform vec4 uLight;
uniform float uContour;
${gradientShader}
float readBand(int i,int layer) {
  return texelFetch(uBands,ivec2(clamp(i,0,int(uView.z)-1),layer),0).r;
}
void main(){
  float x=vUv.x, y=vUv.y, n=uView.z;
  float px=1./uView.y;
  float edge=smoothstep(0.,.1,min(x,1.-x));
  float a=x*n;
  int i=int(a);
  float h=readBand(i,0)*.77;
  vec3 dye=auroraColour(x);
  float dist=abs(fract(a)-.5);
  float bar=1.-smoothstep(.31,.31+min(.18,n/uView.x),dist);
  float mask=1.-smoothstep(h,h+px,y);
  float ratio=min(1.,y/max(h,.001));
  vec3 col=dye*(.36+.48*ratio-.14*uFinish*(1.-ratio))*mask*bar;
  col+=mix(dye,vec3(1.),.32)*bar*exp(-abs(h-y)/(1.35*px))*.7;
  col+=dye*((.15-.084*uFinish)*mask+.19*exp(-abs(y-h)*(14.+11.*uFinish)))*uLight.x;
  int j=int(floor(a-.5));
  for(int k=1;k<=5;k++){
    if(float(k)>uView.w) break;
    float l=float(k);
    float v=mix(readBand(j,k),readBand(j+1,k),fract(a-.5));
    float wave=.009*l*sin(13.*x+uLight.y*.7+.7*l);
    float d=abs(y-(v*.78+.011*l+wave)*smoothstep(0.,.09,v));
    float energy=smoothstep(.005,.18,v);
    vec3 silk=mix(dye,vec3(1.),.32/l);
    col+=silk*uContour*energy*(1.-uFinish*step(1.5,l)*.39)*(exp(-d/(px*1.12))*.91+uLight.x*.21*exp(-d*47.))/sqrt(l);
  }
  float seed=fract(sin(float(i)*12.33)*3453.);
  float pulse=pow(max(0.,sin(seed*45.+uLight.y*6.)),22.);
  vec2 q=vec2((fract(a)-.5)*uView.x/n,(y-h)*uView.y);
  col+=mix(dye,vec3(1.),.45)*exp(-dot(q,q)*.16)*pulse*uLight.z*step(.68,seed)*step(.1,h);
  col+=dye*.24*exp(-y*25.);
  col*=mix(.14,1.,edge)*uLight.w*(.08+.92*smoothstep(.0,.07,h));
  frag=vec4(pow(1.-exp(-col*1.38),vec3(.56)),1.);
}`;

const water = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 frag;
uniform float uFinish;
uniform sampler2D uImage;
uniform vec4 uWater;
uniform vec4 uWaves[4];
uniform vec2 uPixel;
void main(){
  float x=vUv.x, y=2.*vUv.y-1., d=abs(y), time=uWater.x;
  vec3 c;
  if(y>=0.) c=texture(uImage,vec2(x,d)).rgb;
  else {
    // Long, slow swells: fine ripples shifted each bar into a zigzag that
    // read as interference, not water.
    float warp=sin(5.*x+time*.6)+.4*sin(17.*d-time*.8);
    float wave=sin(d*36.+time*1.4+sin(x*7.+time*.5)+warp)*.0055+sin(d*63.-time*1.8+x*6.+warp)*.0022;
    wave*=.64+.64*uWater.w;
    for(int i=0;i<4;i++){
      vec4 w=uWaves[i];
      float r=length(vec2((x-w.x)*2.,d))-w.y*.76;
      wave+=w.z*.022*sin(r*43.)*exp(-abs(r)*9.);
    }
    // Anchor the first few pixels of reflection to their source columns.
    float offset=wave*uWater.y*smoothstep(.065*uFinish,.25,d);
    vec2 uv=vec2(x+offset,d+offset*.46);
    vec2 blur=vec2(uPixel.x*3.,uPixel.y*1.5)*max(0.,d-.065*uFinish);
    c=texture(uImage,uv).rgb*.5+.25*(texture(uImage,uv+blur).rgb+texture(uImage,uv-blur).rgb);
    float stripe=.045*(1.-.84*uFinish*smoothstep(.06,.35,d));
    c*=uWater.z*exp(-d*(2.35-.55*uFinish))*(1.-stripe+stripe*cos(d*120.+offset*90.));
  }
  vec3 base=texture(uImage,vec2(x,0.)).rgb;
  c+=mix(base,vec3(1.),.36)*exp(-d/max(uPixel.y,.0001))*.8;
  c=clamp(c,0.,1.);
  frag=vec4(c,max(c.r,max(c.g,c.b)));
}`;

export class Ripples {
  readonly data = new Float32Array(16);
  private cursor = 0;
  private cooldown = 0;
  step(dt: number, hit: boolean, strength: number, position: number, calm: boolean) {
    this.cooldown = Math.max(0,this.cooldown-dt);
    for (let i=0;i<16;i+=4) {
      this.data[i+1] += dt;
      this.data[i+2] = calm ? 0 : this.data[i+2]*Math.exp(-dt*2);
    }
    if (calm || !hit || this.cooldown > 0 || strength < .26) return;
    this.data[this.cursor] = Math.min(.9, Math.max(.1,position));
    this.data[this.cursor+1] = 0;
    this.data[this.cursor+2] = Math.min(1,strength);
    this.cursor = (this.cursor+4)%16;
    this.cooldown = .16;
  }
}

export function createLiquidMirrorScene(canvas: VisualizerSurface, initial: VisualizerSceneOptions,
  helpers: { visualizerTargetFps: typeof visualizerTargetFps; barSpectrumLevels: typeof barSpectrumLevels },
  onFps?: (fps:number)=>void): VisualizerScene {
  let options = initial;
  const gl = canvas.getContext("webgl2",{ alpha:true, premultipliedAlpha:true, depth:false, antialias:false }) as GL | null;
  const events = canvas as unknown as EventTarget;
  let source: Program | undefined, composite: Program | undefined, image: RenderTarget | undefined;
  let texture: WebGLTexture | null = null;
  let error: string | undefined;
  const lost = (event: Event) => { event.preventDefault(); error="Liquid Mirror context lost"; };
  const gradient = new Gradient(initial.aurora);
  const dynamics = { sensitivity:initial.settings.sensitivity, decaySpeed:initial.settings.decaySpeed };
  const music = new MusicDynamics(dynamics);
  const waves = new Ripples();
  const spectrum: BarSpectrumState = {};
  const rows = new Float32Array(256*6);
  let due=0, last=0, clock=0, pause=0, frames=0, start=0, count=0;
  let disposed=false;
  // A running scene keeps its clock and frame pacing (as fieldScene): only a
  // scene that has not drawn for a while restarts them when woken.
  const wake = () => {
    if (pause>=3 || performance.now()-last>RESTART_AFTER_MS) last=due=frames=start=0;
    pause=0;
  };
  try {
    if (!gl) throw Error("WebGL2 unavailable");
    events.addEventListener?.("webglcontextlost",lost);
    source=createProgram(gl,FULLSCREEN_VERTEX,upper,["uFinish","uBands","uView","uLight","uContour",...gradientUniforms]);
    composite=createProgram(gl,FULLSCREEN_VERTEX,water,["uFinish","uImage","uWater","uPixel","uWaves[0]"]);
    texture=gl.createTexture();
    if (!texture) throw Error("Liquid Mirror texture allocation failed");
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.R32F,256,6);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  } catch (e) { error=String(e); }
  return {
    wake, pointer(){}, setLensImage(){}, setLensFocus(){}, carry:()=>undefined,
    resting:()=>pause>=3 || Boolean(error), failure:()=>error,
    resize(layout) {
      if (!gl || error || disposed) return;
      const width=Math.max(1,layout.width), height=Math.max(1,Math.ceil(layout.height/2));
      if (canvas.width!==width) canvas.width=width;
      if (canvas.height!==layout.height) canvas.height=layout.height;
      if (!image || image.width!==width || image.height!==height) {
        deleteTarget(gl,image);
        image=undefined;
        try { image=createTarget(gl,width,height,false); } catch(e) { error=String(e); }
      }
      wake();
    },
    update(next) {
      if (next.mode!=="mirror" || !next.aurora?.liquid) return false;
      if (next.sourceKey!==options.sourceKey) { rows.fill(0); spectrum.fresh=true; Object.assign(waves,new Ripples()); }
      gradient.update(next.aurora);
      options=next;
      dynamics.sensitivity=next.settings.sensitivity;
      dynamics.decaySpeed=next.settings.decaySpeed;
      wake();
      return true;
    },
    draw(now,audio) {
      if (!gl || error || !image || !source || !composite || disposed || pause>=3) return;
      const interval=1000/helpers.visualizerTargetFps(options);
      if (!due || now-due>interval) due=now;
      if (!frameIsDue(now,due)) return;
      due=nextFrameDue(now,due,interval);
      const dt=last ? Math.min(.1,Math.max(0,(now-last)/1000)) : 1/60;
      last=now;
      const playing=options.playing ?? options.playbackActive;
      const calm=Boolean(options.calm), low=(options.budget?.particleScale ?? 1)<.8;
      const style=options.aurora!;
      pause=playing ? 0 : pause+dt;
      clock+=dt*(calm ? .45 : 1)*Math.exp(-pause*3);
      const data=music.sample(audio.getFrequencyData(),dt,audio.frameId?.(),options.sourceKey,playing), meters=audio.meters();
      music.calm=calm;
      music.update(data,meters.sampleRate,now/1000, dt, false);
      const n=Math.max(12,Math.min(style.bands,Math.floor(image.width/4)));
      if (count!==n) { rows.fill(0); count=n; }
      const levels=helpers.barSpectrumLevels(data,n,meters.sampleRate,spectrum,dt,dynamics.sensitivity);
      const rise=spectrumRise(dt,calm);
      let peak=0;
      for (let i=0;i<n;i++) {
        const v=playing ? Math.min(1,levels[i]*(1+.21*music.binDetail((spectrum.from![i]+spectrum.to![i]-1)*.5))) : 0;
        rows[i]=v>rows[i] ? rows[i]+(v-rows[i])*rise : Math.max(v,rows[i]-dt*(playing ? dynamics.decaySpeed : 1.4));
        if (i<n*.33 && v>levels[peak]) peak=i;
      }
      const layers=low ? 3 : 5;
      for (let k=1;k<=layers;k++) {
        const gain=1-Math.exp(-dt/(.036*k));
        for (let i=0;i<n;i++) {
          let sum=0;
          for (let j=-k;j<=k;j++) sum+=rows[Math.max(0,Math.min(n-1,i+j))];
          const index=k*256+i;
          rows[index]+=(sum/(2*k+1)-rows[index])*gain;
        }
      }
      const kick=music.beatHit && music.low>.1;
      waves.step(dt,playing && (kick || music.accent>.55),kick ? music.beatStrength : music.accent*.53,
        kick ? (peak+.5)/n : music.body.attack>music.presence.attack ? .43 : .65,calm);
      gradient.advance(dt);
      gl.bindFramebuffer(gl.FRAMEBUFFER,image.framebuffer);
      gl.viewport(0,0,image.width,image.height);
      gl.useProgram(source.program);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,6,gl.RED,gl.FLOAT,rows);
      gradient.bind(gl,source);
      gl.uniform1f(source.uniforms.uFinish,style.refined ? 1 : 0);
      gl.uniform1f(source.uniforms.uContour,style.contour ?? 1);
      gl.uniform1i(source.uniforms.uBands,0);
      gl.uniform4f(source.uniforms.uView,image.width,image.height,n,layers);
      gl.uniform4f(source.uniforms.uLight,Math.min(1.5,options.glowStrength),clock,low||calm ? 0 : music.high,options.settings.barOpacity);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,canvas.width,canvas.height);
      gl.useProgram(composite.program);
      gl.bindTexture(gl.TEXTURE_2D,image.texture);
      gl.uniform1f(composite.uniforms.uFinish,style.refined ? 1 : 0);
      gl.uniform1i(composite.uniforms.uImage,0);
      gl.uniform2f(composite.uniforms.uPixel,1/image.width,1/image.height);
      gl.uniform4f(composite.uniforms.uWater,clock,style.ripple,style.reflection,music.mid);
      gl.uniform4fv(composite.uniforms["uWaves[0]"],waves.data);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if (!start) start=now;
      frames++;
      if (now-start>=750) { onFps?.(Math.round(frames*1000/(now-start))); start=now; frames=0; }
    },
    releaseContext() { gl?.getExtension("WEBGL_lose_context")?.loseContext(); },
    dispose() {
      if (disposed) return;
      disposed=true;
      events.removeEventListener?.("webglcontextlost",lost);
      if (!gl || gl.isContextLost()) return;
      deleteTarget(gl,image);
      gl.deleteTexture(texture);
      if (source) gl.deleteProgram(source.program);
      if (composite) gl.deleteProgram(composite.program);
    }
  };
}
