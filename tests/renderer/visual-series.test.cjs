const test = require("node:test");
const assert = require("node:assert/strict");
const { load, createVisualizerScene, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { normalizeVisualizerMode, visualizerGroups, VISUALIZER_MODES } = load("src/utils/visualizerMode.ts");
const { visualControlsFor } = load("src/utils/visualizerSettings.ts");
const { appearanceVisualizerMessages } = load("src/i18n/appearance/visualizer.ts");
const { RidgeHistory, FieldResponse, fieldResolution } = load("src/visualizers/scenes/fieldScene.ts");
const { projectPlate, project, camera, tray, plinth, bolt, sandHeight } = load("src/visualizers/physical/sandFrame.ts");
const gpu = ["auroraMountains","luminousBloom","particleTunnel","nebulaStorm","pulsar"];

test("all 18 menu destinations, group order, wheel keys and retired alias",()=>{
  const expected="waveform,particles,pulse,nebulaStorm,pulsar,spectrum,mirror,radial,particleBloom,liquidAurora,auroraMountains,luminousBloom,particleTunnel,floatingFerrofluid,cymatics,mechanicalSpectrum,studioVu,musicBox".split(",");
  assert.deepEqual(VISUALIZER_MODES,expected);
  assert.deepEqual(visualizerGroups.map(g=>g.modes.length),[5,3,5,5]);
  assert.equal(new Set(expected).size,18);
  assert.equal(normalizeVisualizerMode("pulse"),"pulse");
  assert.equal(normalizeVisualizerMode("pulsar"),"pulsar");
  assert.equal(normalizeVisualizerMode("ferrofluid"),"floatingFerrofluid");
  for(const bad of [null,{},1,"supernova","PW-05"])assert.equal(normalizeVisualizerMode(bad),"waveform");
  for(const id of [...gpu,"musicBox"]){
    const keys=visualControlsFor(id);
    assert.equal(keys.length,4);
    for(const pack of Object.values(appearanceVisualizerMessages)){
      assert.ok(pack["mode."+id]);
      for(const key of keys.slice(2))assert.ok(pack["visual."+key]);
    }
  }
});
test("an old saved tank opens the suspended model without leaking its viscosity or invalid input",()=>{
  const {store,persisted}=loadPlayerStore({initialStorage:[
    ["auralis.visualizer.layout-v2","1"],["auralis.visualizer","ferrofluid"],
    ["auralis.visual.settings",JSON.stringify({fluidViscosity:1.3,floatViscosity:.89,floatStretch:.74,historySeconds:100,reedSeconds:-2,beamGain:"bad"})]
  ]});
  const s=store.getState(), v=s.visualSettings;
  assert.equal(s.visualizer,"floatingFerrofluid");
  assert.deepEqual([v.fluidViscosity,v.floatViscosity,v.floatStretch],[1.3,.89,.74]);
  assert.deepEqual([v.historySeconds,v.reedSeconds,v.beamGain],[10,.15,1]);
  s.setVisualizer("pulsar"); s.setVisualSetting("beamGain",.55);
  const next=loadPlayerStore({initialStorage:[...persisted]}).store.getState();
  assert.equal(next.visualizer,"pulsar");
  assert.equal(next.visualSettings.beamGain,.55);
});
test("CY-02 projects the same surface and lifted grains in CSS pixels at every scale",()=>{
  const angle = 22.3*Math.PI/180, sin = Math.sin(angle), cos = Math.cos(angle);
  for(const dpr of [1,1.25,1.5,2])for(const [w,h]of [[380,310],[791,309],[1424,744],[1920,1080],[3840,2160]]){
    const k=Math.min(w*dpr/1200,h*dpr/sandHeight);
    const fitX=Math.fround(1200*k/(w*dpr)), fitY=Math.fround(660*k/(h*dpr));
    for(const [u,v,height] of [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[.5,.5,12],[.032,.079,19],[.968,.921,3]]){
      const [x,y]=projectPlate(u,v,height);
      const d=(1-v)*714, z=1+(d*cos-height*sin)/1790;
      const gpuX=Math.fround((u-.5)*996/z/600)*fitX*w/2;
      const gpuY=Math.fround(((36-d*sin-height*cos)/z-20)/330)*fitY*h/2;
      assert.ok(Math.hypot(gpuX-(x-600)*k/dpr,gpuY-(y-330)*k/dpr)<.001);
    }
  }
});

test("CY-02 tray, bevel, brass mounts and walnut deck share one vanishing point",()=>{
  const { half, rim, depth, thickness }=tray;
  const vp = camera.centerY + camera.dy/camera.dz;
  for(const [x,h] of [[half,0],[half+rim,-thickness],[plinth.half,plinth.top],[bolt.x,bolt.height]]){
    for(const sign of [-1,1]){
      const [a,b]=project(x*sign,plinth.near,h), [c,d]=project(x*sign,plinth.far,h);
      assert.ok(Math.abs(b+(600-a)*(d-b)/(c-a)-vp)<1e-6);
    }
  }
  const [,front,k1]=project(0,0,0), [,back,k2]=project(0,depth,0);
  assert.ok(Math.abs((front-back)/(2*half)-.208)<.001);
  assert.ok(k2/k1>.72 && k2/k1<.74);
  const lip = project(0,-rim,-thickness)[1]-project(0,-rim,0)[1];
  assert.ok(lip>11 && lip<12);
  assert.ok(Math.abs(sandHeight-866*1200/1817)<1e-6);
});

test("CY-02 mounts taper with distance, align vertically and leave room for the feet",()=>{
  const sizes = [];
  for(const d of [bolt.inset,tray.depth-bolt.inset]){
    const left = [plinth.top,0,bolt.height].map(h=>project(-bolt.x,d,h));
    const right = [plinth.top,0,bolt.height].map(h=>project(bolt.x,d,h));
    for(let i=0;i<3;i++){
      assert.ok(Math.abs(left[i][0]+right[i][0]-1200)<1e-6);
      assert.equal(left[i][1],right[i][1]);
    }
    const [[bx,by],[x,y],[tx,ty,k]]=left;
    assert.ok(ty<y && y<by);
    assert.ok(Math.abs((bx-x)*(ty-y)-(tx-x)*(by-y))<1e-6);
    const diameter=2*bolt.radius*k;
    const topDepth=project(bolt.x,d-bolt.radius,bolt.height)[1]-project(bolt.x,d+bolt.radius,bolt.height)[1];
    sizes.push([diameter,y-ty,topDepth/diameter]);
  }
  assert.ok(sizes[0].every((n,i)=>n>sizes[1][i]));
  const top=project(-bolt.x,tray.depth-bolt.inset+bolt.radius,bolt.height)[1];
  const bottom=project(0,plinth.near,plinth.bottom-39)[1];
  assert.ok(top>330-sandHeight/2 && bottom<330+sandHeight/2);
  assert.ok(Math.abs((top+bottom)/2-330)<10);
});
for (const fps of [30,60])test("one 20 Hz drum packet leaves one peak and expires at 10 seconds at "+fps+" fps",()=>{
  const h=new RidgeHistory(),input=new Uint8Array(256);
  let last=-1;
  for(let i=0;i<=fps*11;i++){
    const id=Math.floor(i*20/fps);
    input[5]=id===0?232:0;
    h.sample(i?1/fps:0,input,48000,1,id!==last);last=id;
    const rows=new Set();
    h.pixels.forEach((v,j)=>{if(v)rows.add(Math.floor(j/128));});
    assert.equal(rows.size,i<fps*10?1:0);
  }
  h.reset();assert.equal(h.head,0);
});
test("history moves with a sweep, never rewrites peaks on held frames or seek",()=>{
  const h=new RidgeHistory();
  const a=new Uint8Array(256);
  a.fill(191,2,9);
  h.sample(.1,a,48000,1,true);
  const left=h.pixels.indexOf(Math.max(...h.pixels));
  h.sample(.16,a,48000,1,false);
  assert.equal(h.pixels.slice(128).some(Boolean),false);
  a.fill(0);a.fill(191,99,131);
  h.sample(.2,a,48000,1,true);
  assert.ok(h.pixels.lastIndexOf(Math.max(...h.pixels))%128>left+55);
  h.reset();assert.ok(!h.pixels.some(Boolean));
});
test("five new scenes use GL first, fail cleanly, and remove restoration listeners",()=>{
  for(const mode of gpu){
    const events=new Set();
    const scene=createVisualizerScene({
      getContext(type){assert.equal(type,"webgl2");return null;},
      addEventListener(type){events.add(type);},removeEventListener(type){events.delete(type);}
    },{mode,playing:true,settings:defaultSettings});
    assert.match(scene.failure(),/unavailable/);
    scene.dispose();scene.dispose();assert.equal(events.size,0);
  }
});

test("ridge travel stays continuous between audio packets and across texture wraps",()=>{
  for(const fps of [30,60,120]){
    const h=new RidgeHistory(), input=new Uint8Array(256);
    for(let i=1;i<=fps*21;i++){
      const before=h.head+h.progress;
      h.sample(1/fps,input,48000,1,false);
      const distance=(h.head+h.progress-before+72)%72;
      assert.ok(Math.abs(distance-7.2/fps)<1e-6);
    }
    h.reset();
    assert.equal(h.progress,0);
  }
});

test("held audio packets move geometry continuously at different frame rates",()=>{
  const input={low:1,mid:.7,high:.3,phrase:.9,accent:.8};
  const sample=(fps,cloud)=>{
    const r=new FieldResponse();
    for(let i=0;i<fps/5;i++){
      const prev=r.low.value;
      r.step(input,1/fps,cloud);
      assert.ok(prev<r.low.value && r.low.value<1);
      if(!i) assert.ok(r.low.value<.1);
    }
    return Object.keys(input).map(k=>r[k].value);
  };
  for(const cloud of [false,true]){
    const expected=sample(30,cloud);
    for(const fps of [60,120])
      sample(fps,cloud).forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-8));
  }
  assert.ok(sample(60,true)[0]<sample(60,false)[0]);
});

test("fine detail gets more samples without forcing full 4K cloud passes",()=>{
  for(const mode of gpu){
    const pixels=3840*2160;
    const [eco,standard,high]=[0,1,2].map(t=>fieldResolution(mode,pixels,t));
    assert.ok(eco<standard && standard<high && high<1);
    assert.ok(fieldResolution(mode,1920*1080,1)>=1);
    assert.equal(fieldResolution(mode,640*360,0),1);
    if(mode!=="nebulaStorm")assert.ok(fieldResolution(mode,864*540,2)>1);
  }
});

test("pulsar keeps native detail without oversampling the whole panel at 1.6x",()=>{
  const panel = 1424*743;
  assert.equal(fieldResolution("pulsar",panel,1),1);
  assert.ok(fieldResolution("pulsar",panel,2)<=1.2);
  assert.ok(fieldResolution("pulsar",3840*2160,2)**2*3840*2160<=3200001);
});

test("automatic resolution changes preserve the running mechanism and band count",()=>{
  const motion=load("src/visualizers/physical/motion.ts",()=>load("src/visualizers/musicDynamics.ts"));
  const pacing=load("src/visualizers/framePacing.ts");
  const frames=[], builds=[];
  const modules={"./motion":motion,"../framePacing":pacing,
    "./mechanical":{mechanical:(canvas,n)=>{builds.push(n);return m=>frames.push(m);}}};
  const {createPhysicalScene}=load("src/visualizers/physical/scene.ts",name=>modules[name]);
  const canvas={}, data=new Uint8Array(256).fill(160);
  const scene=createPhysicalScene(canvas,{mode:"mechanicalSpectrum",playing:true,playbackActive:true,
    accent:"#ccaa00",settings:defaultSettings,budget:{particleScale:1.5}});
  scene.resize({width:1100,height:650,cssWidth:1100});
  const width=canvas.width;
  const audio={getFrequencyData:()=>data,meters:()=>({sampleRate:48000,left:.4,right:.4})};
  for(let i=0;i<75;i++)scene.draw(100+i*50,audio);
  assert.equal(scene.failure(),undefined);
  assert.ok(canvas.width<width);
  assert.deepEqual(builds,[64,64]);
  assert.equal(new Set(frames).size,1);
  scene.update({mode:"mechanicalSpectrum",playing:true,playbackActive:true,sourceKey:"next-track",
    accent:"#ccaa00",settings:defaultSettings,budget:{particleScale:1.5}});
  assert.deepEqual(builds,[64,64,64]);
  scene.dispose();
});

// 2.20.37: dragging the window between maximized and restored repainted the
// music box (180–350 ms each) on every size, queued seconds of repaints in the
// shared worker and took the quality tiers down with them.
test("a 2-D instrument keeps its painted layers through a resize and repaints once the size rests",()=>{
  const motion=load("src/visualizers/physical/motion.ts",()=>load("src/visualizers/musicDynamics.ts"));
  const pacing=load("src/visualizers/framePacing.ts");
  const builds=[], frames=[], notes=[], listeners={};
  const modules={"./motion":motion,"../framePacing":pacing,
    "./musicBox":{musicBox:canvas=>{builds.push(canvas.width);return ()=>frames.push(canvas.width);}}};
  const {createPhysicalScene,flatDetail,flatNeedsRepaint,FLAT_SETTLE_MS}=load("src/visualizers/physical/scene.ts",name=>modules[name]);
  const canvas={addEventListener:(type,fn)=>{listeners[type]=fn;},removeEventListener:type=>{delete listeners[type];}};
  const scene=createPhysicalScene(canvas,{mode:"musicBox",playing:true,playbackActive:true,
    accent:"#ccaa00",settings:defaultSettings,budget:{particleScale:1.5}},undefined,message=>notes.push(message));
  const data=new Uint8Array(256).fill(160);
  const audio={getFrequencyData:()=>data,meters:()=>({sampleRate:48000,left:.4,right:.4})};
  let now=100;
  const run=ms=>{for(const end=now+ms;now<end;now+=16)scene.draw(now,audio);};
  scene.resize({width:1000,height:560,cssWidth:1000});
  assert.equal(builds.length,1);
  run(100);
  for(const [width,height] of [[1600,860],[640,483],[1683,912],[1000,560],[1401,708],[1683,912]]){
    scene.resize({width,height,cssWidth:width});
    run(32);
    assert.equal(frames.at(-1),canvas.width,"frames go on at the new size with the old layers");
  }
  assert.equal(builds.length,1,"no repaint while the size keeps changing");
  run(FLAT_SETTLE_MS+50);
  assert.equal(builds.length,2,"one repaint once the size has rested");
  assert.equal(builds[1],canvas.width);
  // Back to nearly the same size: the layers still fit.
  scene.resize({width:1690,height:915,cssWidth:1690});
  run(FLAT_SETTLE_MS+50);
  assert.equal(builds.length,2);
  assert.equal(flatNeedsRepaint(flatDetail(2000,1100),flatDetail(2100,1150)),false);
  assert.equal(flatNeedsRepaint(flatDetail(2000,1100),flatDetail(3000,1650)),true);
  assert.equal(flatNeedsRepaint(0,1),true);
  assert.equal(flatDetail(6000,3300),2.5,"capped as the layers are");
  // A lost 2-D context is left to restore itself (never cancelled), stops the
  // frames meanwhile and paints the instrument again on the new context.
  let cancelled=false;
  listeners.contextlost({preventDefault:()=>{cancelled=true;}});
  assert.equal(cancelled,false);
  const drawn=frames.length;
  run(100);
  assert.equal(frames.length,drawn);
  listeners.contextrestored();
  assert.equal(builds.length,3);
  run(50);
  assert.ok(frames.length>drawn);
  assert.equal(scene.failure(),undefined);
  assert.deepEqual(notes,["musicBox: 2D context lost","musicBox: 2D context restored"]);
  scene.dispose();
  assert.equal(listeners.contextlost,undefined);
});

test("VU waits only for its own art, never blocks other surfaces or a missing image",t=>{
  const old=new Map(["onmessage","postMessage","requestAnimationFrame"].map(k=>[k,globalThis[k]]));
  t.after(()=>{for(const [k,v] of old) {
    if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }});
  const draws=[], ready=[];
  let tick;
  globalThis.postMessage=event=>{
    if(event.type==="ready"){
      assert.ok(draws.includes(event.id),"reveal only after drawing this surface");
      ready.push(event.id);
    }
  };
  globalThis.requestAnimationFrame=fn=>{tick=fn;return 1;};
  load("src/workers/visualizer.worker.ts",()=>({
    createVisualizerScene(canvas){
      return {resize(){},setLensImage(){},wake(){},resting:()=>false,draw(){draws.push(canvas.id);}};
    }
  }));
  const send=(type,id,payload={})=>globalThis.onmessage({data:{type,id,...payload}});
  for(const id of [1,2,3]){
    send("attach",id,{canvas:{id}});
    send("configure",id,{options:{mode:id===3?"musicBox":"studioVu"}});
    send("layout",id,{layout:{}});
  }
  send("audio",1,{frequency:new Uint8Array(256),meters:{sampleRate:48000}});
  tick(1000);
  assert.deepEqual(draws.splice(0),[3]);
  assert.deepEqual(ready,[3]);
  send("panelArt",1,{panel:{close(){}}});
  tick(1050);
  assert.deepEqual(draws.splice(0),[1,3]);
  assert.deepEqual(ready,[3,1]);
  tick(1150);
  assert.deepEqual(draws,[1,2,3]);
  assert.deepEqual(ready,[3,1,2],"one ready event per canvas even after the fallback timeout");
});
