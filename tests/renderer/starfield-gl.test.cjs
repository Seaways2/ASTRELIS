const test = require("node:test");
const assert = require("node:assert/strict");
const { load, createVisualizerScene, defaultSettings, lightCanvas, layoutOf, installCanvasGlobals } = require("../../scripts/lib/sceneHarness.cjs");

installCanvasGlobals();

function surface(fail=false) {
  const events={}, log={draws:0, buffers:0, deleted:0, count:0};
  const gl=new Proxy({
    drawArrays:(_type,_first,count)=>{ (log.passes ??= []).push(count); },
    uniform2f:(name,x,y)=>{if(name==="uStep") (log.blurSteps??=[]).push([x,y]);},
    uniform1i:(name,value)=>{if(name==="dustMap") (log.dustBindings??=[]).push(value);},
    ONE:1, ONE_MINUS_SRC_ALPHA:771,
    blendFunc:(src,dst)=>{log.blend=[src,dst];},
    texSubImage2D:(...args)=>{ log.levels=Array.from(args.at(-1)); },
    uniform3f:(name,...values)=>{ log[name]=values; },
    uniform1f:(name,value)=>{ log[name]=value; },
    getUniformLocation:(_program,name)=>name,
    uniform4f:(name,...values)=>{ log[name]=values; },
    uniform4fv:(name,values)=>{log[name]=Array.from(values);},
    getExtension:()=>({loseContext(){log.released=true;}}),
    FRAMEBUFFER_COMPLETE:1, checkFramebufferStatus:()=>1,
    NO_ERROR:0, getError:()=>log.error || 0, isContextLost:()=>false,
    getShaderParameter:()=>!fail, getShaderInfoLog:()=>"forced compile error",
    createBuffer:()=>{log.buffers++; return {};},
    deleteBuffer:()=>{log.deleted++;},
    bufferSubData:(_t,_off,data,_start,count)=>{
      assert.ok(count<=data.length);
      for (let i=0;i<count;i++) assert.ok(Number.isFinite(data[i]));
      log.count=count/16;
    },
    drawArraysInstanced:(_type,_offset,vertices,n)=>{
      assert.equal(vertices,4);
      assert.equal(n,log.count);
      log.draws++;
    }
  },{get:(target,key)=>target[key] ?? (()=>({}))});
  return {log,events,getContext(type){assert.equal(type,"webgl2");return gl;},
    addEventListener(key,fn){events[key]=fn;},removeEventListener(key){delete events[key];}};
}
const options={mode:"particles",settings:{...defaultSettings,barCount:30},accent:"#43c5ff",glowStrength:1,
  playing:true,playbackActive:true,interactive:true};
const layout=layoutOf(960,540);
const data=new Uint8Array(256);
const audio={getFrequencyData:()=>data,meters:()=>({sampleRate:48000})};

function simulate(gpuStars) {
  let seed=42;
  const random=Math.random;
  Math.random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  try {
    const canvas=gpuStars ? surface() : lightCanvas({light:0});
    const scene=createVisualizerScene(canvas,{...options,gpuStars});
    scene.resize(layout);
    const track=[];
    for (let frame=0;frame<205;frame++) {
      if(frame===10 || frame===130) scene.pointer({x:.8,y:.25,inside:frame===10,pressed:frame===10});
      data.fill(0);data.fill(frame%30<4 ? 230 : 50,0,18);
      scene.draw(1000+frame*17,audio);
      const {flight,starfieldPace,music}=scene.carry();
      track.push([flight.steerX,flight.steerY,flight.hold,starfieldPace,music.beat,flight.stars[1].z]);
    }
    if(gpuStars) {
      assert.equal(canvas.log.draws,205);
      assert.equal(canvas.log.buffers,1);
      assert.ok(canvas.log.count>0);
      const carried=scene.carry();
      const next=createVisualizerScene(lightCanvas({light:0}),options,undefined,carried).carry();
      assert.deepEqual(next.flight,carried.flight);
      scene.dispose();scene.dispose();
      assert.equal(canvas.log.deleted,1);
      assert.deepEqual(canvas.events,{});
    }
    return track;
  } finally { Math.random=random; }
}

test("WebGL2 retains Canvas flight, beat, pointer warp and coasting on identical frames",()=>{
  const reference=simulate(false);
  assert.ok(reference[129][2]>.99 && reference[204][2]<.4);
  assert.deepEqual(simulate(true),reference);
});

test("starfield shader and context failures are reported without binding 2D on the same canvas",()=>{
  const opts={...options,gpuStars:true};
  const failed=createVisualizerScene(surface(true),opts);
  assert.match(failed.failure(),/forced compile error/);
  failed.dispose();
  const canvas=surface();
  const scene=createVisualizerScene(canvas,opts);
  canvas.events.webglcontextlost({preventDefault(){}});
  assert.match(scene.failure(),/context lost/);
  scene.draw(1000,audio);
  assert.equal(canvas.log.draws,0);
  scene.dispose();
});

test("a failed first GPU submission is not reported as ready",()=>{
  const canvas=surface();
  const scene=createVisualizerScene(canvas,{...options,gpuStars:true});
  scene.resize(layout);
  canvas.log.error=1282;
  scene.draw(1000,audio);
  assert.match(scene.failure(),/first frame failed/);
  scene.dispose();
});

test("ECO uses Canvas even when WebGL2 was requested",()=>{
  const canvas=lightCanvas({light:0});
  const context=canvas.getContext();
  canvas.getContext=kind=>{assert.equal(kind,"2d");return context;};
  const scene=createVisualizerScene(canvas,{...options,gpuStars:true,settings:{...defaultSettings,lowPerformance:true}});
  scene.resize(layout);
  scene.draw(1000,audio);
  assert.equal(scene.failure?.(),undefined);
});

test("worker waits for the first frame, delivers live controls and carries stopped stars across canvases",t=>{
  const events=[], instances=[];
  const original=new Map(["onmessage","postMessage","requestAnimationFrame"].map(k=>[k,globalThis[k]]));
  t.after(()=>{ for(const [k,v] of original) {
    if(v===undefined) delete globalThis[k]; else globalThis[k]=v;
  }});
  let tick;
  globalThis.postMessage=e=>events.push(e);
  globalThis.requestAnimationFrame=fn=>{tick=fn;return 1;};
  load("src/workers/visualizer.worker.ts",()=>({
    createVisualizerScene(...args) {
      const scene=createVisualizerScene(...args);
      instances.push(scene);
      return scene;
    }
  }));
  const send=(type,id,payload={})=>globalThis.onmessage({data:{type,id,...payload}});
  const first=surface();
  const opts={...options,gpuStars:true};
  send("attach",1,{canvas:first});
  send("configure",1,{options:opts});
  send("layout",1,{layout});
  assert.ok(!events.some(e=>e.type==="ready"));
  send("audio",1,{frequency:data,meters:{sampleRate:48000}});
  tick(1000);
  assert.equal(first.log.draws,1);
  assert.equal(events.filter(e=>e.type==="ready").length,1);
  send("configure",1,{options:{...opts,settings:{...opts.settings,barOpacity:.3,lineWidth:2}}});
  tick(1020);
  assert.equal(first.log.draws,2);
  assert.equal(first.log.buffers,1);
  assert.equal(events.filter(e=>e.type==="ready").length,1);
  const snapshot=instances[0].carry();
  send("stop",1);
  send("attach",2,{canvas:lightCanvas({light:0})});
  send("configure",2,{options,previousStars:1});
  assert.equal(instances[1].carry().flight.stars,snapshot.flight.stars);
  send("detach",1);
  assert.equal(first.log.deleted,1);
  assert.equal(first.log.released,true);
  send("detach",2);
});

test("depth controls update on the existing GPU scene without rebaking the clouds",()=>{
  const canvas=surface();
  const opts={...options,gpuStars:true,starDepth:{clouds:.45,dust:.5,trails:1.2}};
  const scene=createVisualizerScene(canvas,opts);
  scene.resize(layout);
  scene.draw(1000,audio);
  assert.deepEqual(canvas.log.passes,[3,3,21000]);
  assert.equal(canvas.log.uLight[2],.45);
  assert.equal(canvas.log.optics[0],1.2);
  assert.ok(scene.update({...opts,starDepth:{clouds:0,dust:0,trails:0}}));
  scene.draw(1020,audio);
  assert.equal(canvas.log.passes.length,3);
  assert.equal(canvas.log.optics[0],0);
  assert.equal(canvas.log.draws,2);
  assert.equal(canvas.log.buffers,1);
  scene.dispose();
});

for (const mode of ["waveform","pulse","spectrum","radial"]) {
  test(mode+" supports live WebGL2 tuning, pointer input and context loss",()=>{
    const canvas=surface();
    const opts={...options,mode,studio:{intensity:1,extent:1,detail:1}};
    const scene=createVisualizerScene(canvas,opts);
    scene.resize(layout);
    scene.draw(1000,audio);
    assert.equal(scene.failure(),undefined);
    assert.deepEqual(canvas.log.passes,mode==='pulse'?[3,1200]:mode==='waveform'?[3,3,3,3,2880,11520]:[3]);
    if(mode==="waveform") {
      assert.deepEqual(canvas.log.blend,[1,771],"galaxy must not accumulate highlights additively");
      assert.equal(canvas.log.density,1/3);
    }
    if(mode==="pulse") assert.deepEqual(canvas.log.blend,[1,1]);
    scene.pointer({x:.8,y:.4,inside:true,pressed:true,press:true});
    assert.ok(scene.update({...opts,studio:{intensity:.4,extent:.8,detail:1.2},
      settings:{...opts.settings,barOpacity:.7}}));
    scene.draw(1020,audio);
    assert.deepEqual(canvas.log.look,[.4,.8,1.2,.7]);
    const draws=canvas.log.passes.length;
    canvas.events.webglcontextlost({preventDefault(){}});
    assert.match(scene.failure(),/context lost/);
    scene.draw(1040,audio);
    assert.equal(canvas.log.passes.length,draws);
    scene.dispose();
    assert.deepEqual(canvas.events,{});
    assert.equal(canvas.log.deleted,canvas.log.buffers);
  });
}

test("galaxy streams react to individual bands, carry click waves and keep a core at zero density",()=>{
  const canvas=surface();
  const scene=createVisualizerScene(canvas,{...options,mode:"waveform",studio:{intensity:1,extent:1,detail:0}});
  const bins=new Uint8Array(256);
  const source={...audio,getFrequencyData:()=>bins};
  scene.resize(layout);
  scene.draw(1000,source);
  assert.deepEqual(canvas.log.passes,[3,3,3,3,960,3840]);
  const start=canvas.log.flow[0];
  bins.fill(230,4,22);
  scene.pointer({x:.7,y:.4,inside:true,pressed:true,press:true});
  for(let i=1;i<=12;i++) scene.draw(1000+i*17,source);
  const bands=canvas.log["bands[0]"];
  assert.equal(bands.length,96);
  assert.ok(Math.max(...bands)>Math.min(...bands));
  assert.ok(canvas.log.flow[0]>start);
  assert.ok(canvas.log["waves[0]"][3]>0);
  const peak=Math.max(...bands);
  bins.fill(0);
  for(let i=13;i<=60;i++) scene.draw(1000+i*17,source);
  assert.ok(Math.max(...canvas.log["bands[0]"])<peak);
  scene.dispose();
});

test("galaxy core follows sustained bass while treble lights stars independently",()=>{
  const canvas=surface();
  const scene=createVisualizerScene(canvas,{...options,mode:"waveform",studio:{intensity:1,extent:1,detail:1}});
  const bins=new Uint8Array(256);
  const source={...audio,getFrequencyData:()=>bins};
  let now=1000;
  const advance=frames=>{for(let i=0;i<frames;i++) scene.draw(now+=1000/60,source);};
  scene.resize(layout);
  advance(2);
  bins.fill(235,25,80);
  advance(8);
  const treble=canvas.log.light[2];
  assert.ok(treble>0);
  assert.equal(canvas.log.motion[3],0);
  bins.fill(0);
  bins.fill(235,0,2);
  advance(6);
  const attack=canvas.log.motion[3];
  advance(54);
  const sustained=canvas.log.motion[3];
  assert.ok(attack>0 && attack<sustained*.3);
  assert.ok(canvas.log.light[2]<treble*.1);
  bins.fill(0);
  advance(120);
  assert.ok(canvas.log.motion[3]<sustained*.4);
  // Only the initial dust map is blurred. Sky and stars share it on later frames.
  assert.deepEqual(canvas.log.blurSteps,[[1/512,0],[0,1/512]]);
  const frames=canvas.log.passes.slice(3);
  assert.equal(canvas.log.dustBindings.length,2*frames.length/3);
  assert.ok(canvas.log.dustBindings.every(unit=>unit===1));
  assert.ok(frames.filter((_,i)=>i%3===2).every(n=>n===11520));
  scene.dispose();
});

test("spectrum attack keeps transient peaks, rejects stale paused bins and wakes in ECO", () => {
  const canvas=surface();
  const opts={...options,mode:"spectrum",settings:{...options.settings,linearSpectrum:true,sensitivity:1},studio:{intensity:1,extent:1,detail:1}};
  const scene=createVisualizerScene(canvas,opts);
  scene.resize(layout);
  data.fill(255);
  scene.draw(1000,audio);
  const [bar,peak]=canvas.log.levels;
  assert.ok(bar>0 && bar<1);
  assert.equal(peak,1);
  assert.ok(scene.update({...opts,playing:false,playbackActive:false}));
  for(let i=1;i<=270;i++) scene.draw(1000+i*1000/30,audio);
  assert.ok(canvas.log.levels.every(v=>v===0));
  assert.ok(scene.update({...opts,playing:true,playbackActive:false}));
  scene.draw(16000,audio);
  assert.ok(canvas.log.levels[0]>0 && canvas.log.levels[0]<.8);
  assert.equal(canvas.log.levels[1],1);
  scene.dispose();
});

test("galaxy fades the live theme on the existing scene", () => {
  const canvas=surface();
  const opts={...options,mode:"waveform",accent:"#ff0000",studio:{intensity:1,extent:1,detail:1}};
  const scene=createVisualizerScene(canvas,opts);
  scene.resize(layout);
  scene.draw(1000,audio);
  assert.ok(scene.update({...opts,accent:"#00ff00"}));
  scene.draw(1050,audio);
  const [r,g]=canvas.log.accent;
  assert.ok(r>0 && g>0 && r>g);
  for(let i=2;i<=35;i++) scene.draw(1000+i*50,audio);
  assert.deepEqual(canvas.log.accent,[0,1,0]);
  scene.dispose();
});

test("refinement leaves spectrum data intact through sweeps and pause", () => {
  const run=(mode,refined)=>{
    const canvas=surface();
    const opts={...options,mode,studio:{intensity:1,extent:1,detail:1},
      aurora:{refined,preset:"theme",theme:options.accent}};
    const scene=createVisualizerScene(canvas,opts);
    scene.resize(layout);
    let now=1000;
    const frames=[];
    for(const hz of [250,1000,8000]){
      data.fill(0);
      for(let j=0;j<130;j++)scene.draw(now+=40,audio);
      data[Math.round(hz*512/48000)]=255;
      for(let j=0;j<6;j++)scene.draw(now+=40,audio);
      frames.push(canvas.log.levels.slice());
    }
    scene.update({...opts,playing:false,playbackActive:false});
    for(let j=0;j<200;j++)scene.draw(now+=50,audio);
    assert.ok(canvas.log.levels.every(v=>v===0));
    scene.dispose();data.fill(0);
    return frames;
  };
  for(const mode of ["spectrum","radial"]){
    const frames=run(mode,true);
    assert.deepEqual(frames,run(mode,false));
    const peaks=frames.map(frame=>frame.indexOf(Math.max(...frame)));
    assert.ok(peaks[0]<peaks[1] && peaks[1]<peaks[2],peaks.join(","));
  }
});
