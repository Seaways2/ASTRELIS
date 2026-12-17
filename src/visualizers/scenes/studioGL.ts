import { createBloomDrive, stepBloomDrive, bloomWave, type BloomSignals } from "./particleBloomDrive";
import { Gradient, gradientUniforms } from "../auroraPalette";
import { BLUR_FRAGMENT, createProgram, createTarget, deleteTarget, FULLSCREEN_VERTEX, type RenderTarget, type GL, type Program } from "../gl/program";
import type { Rgb } from "../galaxyPalette";
import type { VisualizerLayout, VisualizerSceneOptions, VisualizerSurface } from "../visualizerScene";
import { galaxyDustFragment, galaxyFragment, horizonFragment, orbitVertex, orbitFragment } from "./celestialShaders";
import { spectrumFragment } from "./auroraSpectrum";

export interface StudioLook { intensity:number; extent:number; detail:number }

const sparkVertex = `#version 300 es
precision highp float;
layout(location=0) in vec4 piece;
uniform vec2 size;
out float power;
void main(){
  gl_Position=vec4(piece.xy/size*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  gl_PointSize=piece.z;
  power=piece.w;
}`;
const sparkFragment = `#version 300 es
precision highp float;
in float power;
uniform vec3 accent;
out vec4 result;
void main(){
  float r=length(gl_PointCoord-.5);
  float a=(exp(-r*9.)+exp(-r*r*95.))*power;
  result=vec4(mix(accent,vec3(1.),.32)*a,a);
}`;

function noiseBytes() {
  const data=new Uint8Array(512*512*4);
  let seed=773;
  for(let i=0;i<data.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    data[i]=seed>>>24;
  }
  return data;
}

/** Soften only the density map. No star pixels pass through this filter. */
function bakeGalaxyDust(gl:GL,field:WebGLTexture) {
  const size=512;
  const mask=createTarget(gl,size,size,false);
  let temp:RenderTarget|undefined, dust:Program|undefined, blur:Program|undefined;
  try {
    temp=createTarget(gl,size,size,false);
    dust=createProgram(gl,FULLSCREEN_VERTEX,galaxyDustFragment,["field"]);
    blur=createProgram(gl,FULLSCREEN_VERTEX,BLUR_FRAGMENT,["uSource","uStep"]);
    gl.viewport(0,0,size,size);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,mask.framebuffer);
    gl.useProgram(dust.program);
    gl.bindTexture(gl.TEXTURE_2D,field);
    gl.uniform1i(dust.uniforms.field,0);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.useProgram(blur.program);
    gl.uniform1i(blur.uniforms.uSource,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,temp.framebuffer);
    gl.bindTexture(gl.TEXTURE_2D,mask.texture);
    gl.uniform2f(blur.uniforms.uStep,1/size,0);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.bindFramebuffer(gl.FRAMEBUFFER,mask.framebuffer);
    gl.bindTexture(gl.TEXTURE_2D,temp.texture);
    gl.uniform2f(blur.uniforms.uStep,0,1/size);
    gl.drawArrays(gl.TRIANGLES,0,3);
    return mask;
  } catch(e) {
    deleteTarget(gl,mask);
    throw e;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    deleteTarget(gl,temp);
    if(dust) gl.deleteProgram(dust.program);
    if(blur) gl.deleteProgram(blur.program);
  }
}

/** The worker owns the textures. Layout, audio, gestures and decay belong to the scene. */
export function createStudioGL(canvas:VisualizerSurface,initial:VisualizerSceneOptions) {
  const mode=initial.mode;
  const spectrum=mode==="spectrum" || mode==="radial";
  const events=canvas as unknown as EventTarget;
  // Only the thermal ramp needs four colours for the black hole. Keep its
  // last stops during fade-out, while the single-colour scene fades back in.
  const gradient=new Gradient(spectrum || initial.aurora?.preset==="amber" ? initial.aurora : undefined);
  const flow=mode==='waveform' ? createBloomDrive() : undefined;
  const armBands=flow && new Float32Array(flow.bands.length);
  let sourceKey=initial.sourceKey;
  let coreBreath=0;
  let travel=0;
  // Section loudness (MusicDynamics.energy); only the black hole reads it.
  let sectionEnergy=.6;
  let heat=initial.aurora?.preset==="amber" ? 1 : 0;
  const levels=new Float32Array(160*2);
  const waves=new Float32Array(16);
  const pieces=new Float32Array(144*4);
  let count=0;
  let gl:GL|null=null, program:Program|undefined, sparks:Program|undefined;
  let orbit:Program|undefined;
  let dustMap:RenderTarget|undefined;
  let field:WebGLTexture|null=null, wallpaper:WebGLTexture|null=null;
  let buffer:WebGLBuffer|null=null, vao:WebGLVertexArrayObject|null=null;
  let error:string|undefined, disposed=false, first=true;
  let image:ImageBitmap|undefined, focusX=50,focusY=50;
  const lost=(event:Event)=>{event.preventDefault();error="WebGL2 context lost";};
  try {
    gl=canvas.getContext("webgl2",{alpha:true,premultipliedAlpha:true,depth:false,antialias:false,stencil:false}) as GL|null;
    if(!gl || gl.isContextLost()) throw Error("WebGL2 unavailable");
    events.addEventListener?.("webglcontextlost",lost);
    program=createProgram(gl,FULLSCREEN_VERTEX,spectrum ? spectrumFragment : mode==="pulse" ? horizonFragment : galaxyFragment,
      ["view","look","stars","field","audio","point","motion","accent","waves[0]","wallpaper","wall","crop","radial","finish","heat","dustMap","energy",...gradientUniforms]);
    if(!spectrum) orbit=createProgram(gl,orbitVertex,orbitFragment,["view","look","light","optics","hole","density","diffusion","bands[0]","flow","waves[0]","accent","finish","heat","field","dustMap"]);
    field=gl.createTexture();
    if(!field) throw Error("Texture unavailable");
    gl.bindTexture(gl.TEXTURE_2D,field);
    if(spectrum) gl.texStorage2D(gl.TEXTURE_2D,1,gl.RG32F,160,1);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,noiseBytes());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,spectrum?gl.NEAREST:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,spectrum?gl.NEAREST:gl.LINEAR);
    if(flow) dustMap=bakeGalaxyDust(gl,field);
    if(mode==="pulse"){
      sparks=createProgram(gl,sparkVertex,sparkFragment,["size","accent"]);
      buffer=gl.createBuffer();
      vao=gl.createVertexArray();
      wallpaper=gl.createTexture();
      if(!buffer || !vao || !wallpaper) throw Error("Infall resources unavailable");
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,pieces.byteLength,gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);
      gl.enableVertexAttribArray(0);
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D,wallpaper);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }
    if(gl.getError()!==gl.NO_ERROR) throw Error("WebGL2 setup failed");
  } catch(e){ error=String(e); }
  return {
    failure:()=>error,
    update(next:VisualizerSceneOptions){
      if(sourceKey!==next.sourceKey){
        sourceKey=next.sourceKey;
        coreBreath=0;
        armBands?.fill(0);
        if(flow) Object.assign(flow,createBloomDrive());
      }
      if(spectrum || next.aurora?.preset==="amber") gradient.update(next.aurora);
    },
    focus(x:number,y:number){focusX=x;focusY=y;},
    energy(value:number){sectionEnergy=Number.isFinite(value) ? Math.max(0,Math.min(1,value)) : 0;},
    background(next?:ImageBitmap) {
      if(!gl || !wallpaper || image===next || disposed || error) return;
      image=next;
      if(!image) return;
      gl.bindTexture(gl.TEXTURE_2D,wallpaper);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.bindTexture(gl.TEXTURE_2D,null);
    },
    drive(data:ArrayLike<number>,rate:number,signals:BloomSignals,dt:number,sensitivity:number,speed:number){
      if(!flow || !armBands) return;
      stepBloomDrive(flow,data,rate,signals,dt,sensitivity,speed);
      // A sustained bass phrase opens the core more slowly than a single kick.
      const breathTime=flow.bass>coreBreath ? .38 : .85;
      coreBreath+=(flow.bass-coreBreath)*(1-Math.exp(-dt/breathTime));
      // Adjacent frequencies light neighbouring regions of the disk. Keep
      // the faster beat envelope separate for the travelling highlight.
      const gain=1-Math.exp(-dt/.085);
      const bands=flow.bands;
      for(let i=0;i<bands.length;i++){
        const local=(bands[Math.max(0,i-1)]+2*bands[i]+bands[Math.min(i+1,bands.length-1)])*.25;
        armBands[i]+=(local-armBands[i])*gain;
      }
      travel+=dt*speed*flow.motion*(.62+flow.loud*.65+flow.bass*.28);
    },
    band(i:number,value:number,peak:number){ levels[i*2]=value;levels[i*2+1]=peak; },
    wave(i:number,x:number,y:number,r:number,strength:number){
      if(i>=4) return;
      waves[i*4]=x; waves[i*4+1]=y; waves[i*4+2]=r; waves[i*4+3]=strength;
    },
    piece(x:number,y:number,size:number,opacity:number){
      if(count>=pieces.length) return;
      pieces[count++]=x; pieces[count++]=y; pieces[count++]=size; pieces[count++]=opacity;
    },
    draw(opts:VisualizerSceneOptions,layout:VisualizerLayout,dt:number,time:number,rotation:number,rgb:Rgb,
      bass:number,mid:number,high:number,flash:number,px:number,py:number,presence:number,hold:number,
      radius:number,strength:number,bands=0){
      if(!gl || !program || error || disposed || !opts.studio) return;
      const {width:w,height:h}=canvas;
      const {settings,studio}=opts;
      const u=program.uniforms;
      gl.viewport(0,0,w,h);
      gl.useProgram(program.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,field);
      gl.uniform1i(u.field,0);
      if(spectrum){
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,160,1,gl.RG,gl.FLOAT,levels);
        gl.uniform1i(u.radial,mode==="radial"?1:0);
      }
      if(dustMap){
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,dustMap.texture);
        gl.uniform1i(u.dustMap,1);
        gl.activeTexture(gl.TEXTURE0);
      }
      if(wallpaper){
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,wallpaper);
        gl.uniform1i(u.wallpaper,1);
        gl.uniform1f(u.wall,image ? opts.backgroundOpacity*opts.backgroundBrightness : 0);
        if(image){
          const scale=Math.max(layout.viewportWidth/image.width,layout.viewportHeight/image.height);
          const iw=image.width*scale, ih=image.height*scale;
          gl.uniform4f(u.crop,(layout.left-(layout.viewportWidth-iw)*focusX/100)/iw,
            (layout.top-(layout.viewportHeight-ih)*focusY/100)/ih,layout.cssWidth/iw,layout.cssHeight/ih);
        }
        gl.activeTexture(gl.TEXTURE0);
      }
      const finish=opts.aurora?.refined ? 1 : 0;
      const target=opts.aurora?.preset==="amber" ? 1 : 0;
      heat+=Math.sign(target-heat)*Math.min(Math.abs(target-heat),dt/.45);
      if(spectrum || (mode==="pulse" && heat>0)){
        gradient.advance(dt);
        gradient.bind(gl,program);
      }
      gl.uniform1f(u.finish,finish);
      gl.uniform1f(u.heat,heat);
      gl.uniform1f(u.energy,sectionEnergy);
      gl.uniform4f(u.view,w,h,time,rotation);
      gl.uniform4f(u.audio,bass,mid,high,flash);
      gl.uniform4f(u.look,studio.intensity,studio.extent,studio.detail,settings.barOpacity);
      gl.uniform4f(u.point,px,py,presence,hold);
      gl.uniform4f(u.motion,radius,strength,opts.glowStrength,flow ? coreBreath*(opts.calm ? .32 : 1) : time);
      gl.uniform4fv(u["waves[0]"],waves);

      gl.uniform4f(u.stars,spectrum?bands:Math.min(1.5,settings.barCount/90)*(opts.budget?.particleScale ?? 1),
        .5+settings.lineWidth/3,spectrum?opts.glowStrength:(settings.glintAmount ?? 1)*(opts.budget?.glintScale ?? 1),opts.budget?.particleScale ?? 1);
      gl.uniform3f(u.accent,rgb[0]/255,rgb[1]/255,rgb[2]/255);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if(orbit){
        const o=orbit.uniforms;
        gl.enable(gl.BLEND);
        // Galaxy uses premultiplied coverage. Summing directly into RGBA8
        // clipped all channels at the folds, especially during beat waves.
        gl.blendFunc(gl.ONE,flow ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
        gl.useProgram(orbit.program);
        gl.uniform4f(o.view,w,h,time,rotation);
        gl.uniform4f(o.look,studio.intensity,studio.extent,studio.detail,settings.barOpacity);
        gl.uniform4f(o.light,bass,mid,flow?.high ?? high,flash);
        gl.uniform4f(o.optics,studio.extent*(.286+.013*bass+radius),
          (settings.glintAmount ?? 1)*(opts.budget?.glintScale ?? 1),.5+settings.lineWidth/3,opts.glowStrength);
        gl.uniform1f(o.finish,finish);
        gl.uniform1f(o.heat,heat);
        gl.uniform1i(o.hole,mode==="pulse"?1:0);
        gl.uniform3f(o.accent,rgb[0]/255,rgb[1]/255,rgb[2]/255);
        if(flow && armBands){
          gl.uniform1i(o.field,0);
          gl.uniform1i(o.dustMap,1);
          gl.uniform4fv(o["bands[0]"],armBands);
          gl.uniform4fv(o["waves[0]"],waves);
          gl.uniform4f(o.flow,travel,flow.waveAge,bloomWave(flow)*Math.min(1,flow.waveAge/.075),opts.calm ? .32 : 1);
        }
        const countScale=Math.min(1.5,settings.barCount/90)*(opts.budget?.particleScale ?? 1);
        // Keep the four ridges visible even with the cluster slider at zero.
        const particles=Math.round((flow ? 11520+23040*studio.detail : 3600)*countScale);
        gl.uniform1f(o.density,particles/34560);
        if(flow && opts.glowStrength>0){
          gl.uniform1i(o.diffusion,1);
          gl.drawArrays(gl.POINTS,0,Math.floor(particles/4));
        }
        gl.uniform1i(o.diffusion,0);
        gl.drawArrays(gl.POINTS,0,particles);
        gl.disable(gl.BLEND);
      }
      waves.fill(0);
      if(count && sparks){
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE,gl.ONE);
        gl.useProgram(sparks.program);
        gl.uniform2f(sparks.uniforms.size,w,h);
        gl.uniform3f(sparks.uniforms.accent,rgb[0]/255,rgb[1]/255,rgb[2]/255);
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,pieces,0,count);
        gl.drawArrays(gl.POINTS,0,count/4);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
        count=0;
      }
      if(first){
        first=false;
        const code=gl.getError();
        if(code!==gl.NO_ERROR) error="WebGL2 first frame error "+code;
      }
    },
    dispose(){
      if(disposed) return;
      disposed=true;
      events.removeEventListener?.("webglcontextlost",lost);
      if(!gl || gl.isContextLost()) return;
      if(program) gl.deleteProgram(program.program);
      if(orbit) gl.deleteProgram(orbit.program);
      if(sparks) gl.deleteProgram(sparks.program);
      if(buffer) gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      deleteTarget(gl,dustMap);
      gl.deleteTexture(field);
      gl.deleteTexture(wallpaper);
    },
    releaseContext(){gl?.getExtension("WEBGL_lose_context")?.loseContext();}
  };
}
