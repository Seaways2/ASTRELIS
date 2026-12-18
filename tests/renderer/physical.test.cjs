const test = require("node:test");
const assert = require("node:assert/strict");
const { load, createVisualizerScene, MusicDynamics, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { loadPlayerStore } = require("./helpers/player-store-harness.cjs");
const { PhysicalMotion, Pistons, sizes } = load("src/visualizers/physical/motion.ts", () => ({ MusicDynamics }));
const { physicalModes, VISUALIZER_MODES, normalizeVisualizerMode } = load("src/utils/visualizerMode.ts");
const meters = { sampleRate: 48000, left: .33, right: .33 };
const options = mode => ({mode, settings:defaultSettings, accent:"#69bbff", playing:true, playbackActive:true});
const bins = n => { const a = new Uint8Array(256); a[n] = 214; return a; };

test("physical presets retain old profiles, validate tuning and only reset their own controls", () => {
  const { visualControlsFor }=load("src/utils/visualizerSettings.ts");
  assert.equal(new Set(VISUALIZER_MODES).size,18);
  for(const mode of physicalModes){
    assert.equal(normalizeVisualizerMode(mode),mode);
    const { store }=loadPlayerStore({initialStorage:[
      ["auralis.visualizer.layout-v2","1"],["auralis.visualizer",mode],
      ["auralis.visual.settings",JSON.stringify({lineWidth:3,mechanicalDamping:42,sandScatter:0,fluidSharpness:"bad"})]
    ]});
    const state=store.getState();
    assert.equal(state.visualizer,mode);
    assert.deepEqual([state.visualSettings.mechanicalDamping,state.visualSettings.sandScatter,state.visualSettings.fluidSharpness],[1.2,0,1.6]);
    const keys=visualControlsFor(mode);
    assert.equal(keys.length, mode === "mechanicalSpectrum" ? 6 : mode === "musicBox" ? 4 : 5);
    assert.equal(keys.includes("mechanicalDecaySpeed"), mode === "mechanicalSpectrum");
    state.resetVisualSettings(keys);
    assert.equal(store.getState().visualSettings.lineWidth,3);
    assert.equal(store.getState().visualSettings.sandScatter,mode==="cymatics"?1:0);
  }
});

test("mechanical decay persists and resets independently of the ordinary bars", () => {
  const { visualControlsFor } = load("src/utils/visualizerSettings.ts");
  const { store, persisted } = loadPlayerStore();
  const state = store.getState();
  assert.equal(state.visualSettings.mechanicalDecaySpeed, 2.5);
  state.setVisualSetting("decaySpeed", .55);
  state.setVisualSetting("mechanicalDecaySpeed", .25);
  const restored = loadPlayerStore({initialStorage:[...persisted]}).store;
  assert.equal(restored.getState().visualSettings.mechanicalDecaySpeed, .25);
  restored.getState().resetVisualSettings(visualControlsFor("mechanicalSpectrum"));
  assert.equal(restored.getState().visualSettings.mechanicalDecaySpeed, 2.5);
  assert.equal(restored.getState().visualSettings.decaySpeed, .55);
});

test("mechanical rods attack freely, decay by travel per second and settle on pause", () => {
  for (const fps of [30, 60]) for (const speed of [.65, 1, 2]) {
    const m = new PhysicalMotion(1);
    const o = {...options("mechanicalSpectrum"), settings:{...defaultSettings, animationSpeed:speed, mechanicalDecaySpeed:.25}};
    const step = (signal, frames) => {
      for (let i=0; i<frames; i++) m.advance(signal, meters, o, 1/fps);
      return Math.max(...m.pistons.position);
    };
    const high = step(bins(1), fps);
    assert.ok(high>.55);
    const low = step(bins(-1), fps/5);
    assert.ok(Math.abs(high-low-.05)<.002);
    o.settings.mechanicalDecaySpeed = 1;
    const fast = step(bins(-1), fps/5);
    assert.ok(Math.abs(low-fast-.2)<.003);
    assert.ok(step(bins(1),fps/5)>fast+.1);
    o.settings.mechanicalDecaySpeed = .05;
    o.playing = false;
    assert.ok(step(bins(-1),fps)<.001);
  }
});

test("frequency sweep has no holes and 250, 1000 and 8000 Hz move to the right", () => {
  for(const rate of [32000,44100,48000,96000]){
    for(const {rods} of sizes){
      const rack=new Pistons(rods);
      let previous=-1;
      for(let i=0;i<Math.min(256,20000*512/rate);i++){
        rack.measure(bins(i),rate,1);
        const max=Math.max(...rack.target);
        assert.ok(max>.23);
        const pos=rack.target.indexOf(max);
        assert.ok(pos>=previous-1);
        previous=pos;
      }
      const response=[250,1000,8000].map(hz=>{
        rack.measure(bins(Math.round(hz*512/rate)),rate,1);
        return rack.target.indexOf(Math.max(...rack.target));
      });
      assert.ok(response[0]<response[1]&&response[1]<response[2]);
    }
  }
});

test("20 Hz analysis at 30/60 fps produces one strike, stable travel and comparable release", () => {
  function run(fps){
    const motion=new PhysicalMotion(1);
    const peaks=[];let hits=0;
    for(let i=0;i<fps;i++){
      const sample=Math.floor(i*20/fps);
      motion.advance(sample<10?bins(1):bins(-1),meters,options("mechanicalSpectrum"),1/fps);
      if(motion.impulse)hits++;
      if((i+1)%(fps/10)===0)peaks.push(Math.max(...motion.pistons.position));
    }
    assert.equal(hits,1);
    assert.ok(peaks[0]>.4 && peaks.at(-1)<.005);
    assert.ok(Math.abs(peaks[2]-peaks[4])<.01);
    return peaks;
  }
  const a=run(30),b=run(60);
  for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<.035);
});

test("mono is centered, the noise gate has hysteresis and a long frame is capped",()=>{
  const m=new PhysicalMotion(1),o=options("ferrofluid");
  for(const [volume,open] of [[26,false],[80,true],[26,true],[15,false]]){
    m.advance(new Uint8Array(256).fill(volume),meters,o,11);
    assert.equal(m.dt,.05);
    assert.equal(m.balance,0);
    assert.equal(m.open,open);
  }
  for(let i=0;i<40;i++)m.advance(bins(66),{...meters,leftRms:0,rightRms:.4},o,.05);
  assert.ok(m.balance>.9 && m.bass<.001 && m.kick<.001);
  for(let i=0;i<50;i++)m.advance(bins(1),meters,{...o,playing:false},.05);
  assert.ok(m.bass<.001&&m.energy<.001&&Math.abs(m.balance)<.01);
});

test("sand waits for a stable mode and interpolates during changes",()=>{
  const m=new PhysicalMotion(1),o=options("cymatics");
  const play=(bin,n)=>{for(let i=0;i<n;i++)m.advance(bins(bin),meters,o,.05);};
  play(1,20);assert.equal(m.to,2);
  play(1,14);assert.equal(m.to,0);assert.ok(m.mix>0&&m.mix<1);
  play(1,30);assert.equal(m.mix,1);
  play(85,6);assert.equal(m.to,0);
  play(85,5);assert.ok(m.to>2&&m.mix<1&&m.from===0);
});

test("GPU scenes handle unavailable GL and release every partial resource exactly once",()=>{
  for(const mode of ["ferrofluid","floatingFerrofluid","cymatics"]){
    const layout={width:800,height:500,cssWidth:800,cssHeight:500};
    const o=options(mode);
    const missing=createVisualizerScene({getContext:()=>null},o);
    missing.resize(layout);
    assert.match(missing.failure(),/WebGL2/);
    missing.dispose();
    const calls=[],events=new Set();
    const gl=new Proxy({getShaderParameter:()=>false,getShaderInfoLog:()=>"forced error",
      isContextLost:()=>false,createShader:()=>({}),deleteShader:()=>calls.push("deleted"),
      getExtension:()=>({loseContext:()=>calls.push("lost")})},{get:(o,k)=>o[k]??(()=>{})});
    const scene=createVisualizerScene({getContext:()=>gl,addEventListener:name=>events.add(name),removeEventListener:name=>events.delete(name)},o);
    scene.resize(layout);
    assert.match(scene.failure(),/forced error/);
    scene.dispose();scene.dispose();scene.releaseContext();
    assert.deepEqual(calls,["deleted","lost"]);
    assert.equal(events.size,0);
  }
});

test("pausing reaches rest, resume wakes the scene and source changes clear old piston travel",()=>{
  const {installCanvasGlobals,lightCanvas}=require("../../scripts/lib/sceneHarness.cjs");
  installCanvasGlobals();
  const canvas=lightCanvas({light:0});
  const ctx=canvas.getContext("2d");
  let tip=0;
  ctx.drawImage=(...args)=>{ if(args.length===9&&args[5]<110 && args[7]===32)tip=args[6]; };
  const initial=options("mechanicalSpectrum"),scene=createVisualizerScene(canvas,initial);
  scene.resize({width:640,height:450,cssWidth:640,cssHeight:450});
  let data=bins(0),time=0;
  const draw=n=>{for(let i=0;i<n;i++)scene.draw(time+=20,{getFrequencyData:()=>data,meters:()=>meters});};
  draw(24);assert.ok(tip>0&&tip<200);
  scene.update({...initial,playing:false});draw(110);
  assert.equal(scene.resting(),true);
  assert.ok(tip>323);
  scene.update(initial);draw(25);
  assert.equal(scene.resting(),false);
  assert.ok(tip<200);
  data=new Uint8Array(256);scene.update({...initial,sourceKey:"seek-1"});draw(1);
  assert.equal(tip,371);
  assert.equal(scene.failure(),undefined);
  scene.dispose();
});

test("physical artwork loads during playback and all tiers align with the 16 machined bearings", () => {
  const { installCanvasGlobals, lightCanvas } = require("../../scripts/lib/sceneHarness.cjs");
  installCanvasGlobals();
  const finishes = { width: 2048, height: 1024 };
  const {pistonLayout} = load("src/visualizers/physical/mechanical.ts");
  for (const [i, { rods }] of sizes.entries()) {
    const canvas = lightCanvas({ light: 0 }), draws = [];
    const ctx = canvas.getContext("2d");
    const scales=[];
    ctx.drawImage = (image, ...args) => draws.push({image,args});
    ctx.scale = (x,y) => scales.push([x,y]);
    const settings = { ...options("mechanicalSpectrum"), budget: { particleScale: [.5, 1, 1.5][i] } };
    const scene = createVisualizerScene(canvas, settings);
    scene.resize({ width: 800, height: 500, cssWidth: 800, cssHeight: 500 });
    const audio = { getFrequencyData: () => bins(0), meters: () => meters };
    for (let j = 1; j <= 25; j++) scene.draw(j * 40, audio);
    draws.length = scales.length = 0;
    scene.setLogo(undefined, finishes);
    scene.draw(1040, audio);
    assert.equal(scene.failure(), undefined);
    assert.ok(draws.every(({image})=>image!==finishes), "no per-frame texture sampling");
    const shafts = draws.filter(d => d.args.length === 8);
    assert.equal(shafts.length, rods);
    assert.equal(scales.length,16);
    assert.equal(draws.filter(d=>d.args[2]===10 && d.args[3]===68).length,16);
    assert.ok(scales.every(([x,y])=>x===y), "pinions must remain circular");
    assert.ok(shafts[0].args[5] < 200, "loading materials must not reset piston travel");
    for (const [j,{image,args}] of shafts.entries()) {
      const [x,y,w,h,left,top,width,height] = args;
      const { x: centre,r,sleeve } = pistonLayout(rods,j);
      assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=image.width && y+h<=image.height);
      assert.equal(w/width,h/height,"no stretching");
      assert.equal(left+width/2,centre);
      assert.ok(Math.abs(top+height-391)<1e-6);
      assert.ok(top>110 && sleeve>r);
      if(j) assert.ok(centre-pistonLayout(rods,j-1).x>2*sleeve);
    }
    scene.dispose();
  }
});

test("ferrofluid supersampling stays bounded and respects the low-performance option", () => {
  for (const [width, height, scale, expected] of [[640, 400, .5, 640], [640, 400, 1, 1024], [640, 400, 1.5, 1280], [3840, 2160, 1.5, null]]) {
    const canvas = { getContext: () => null };
    const scene = createVisualizerScene(canvas, { ...options("ferrofluid"), budget: { particleScale: scale } });
    scene.resize({ width, height, cssWidth: width, cssHeight: height });
    if (expected) assert.equal(canvas.width, expected);
    assert.ok(canvas.width * canvas.height <= 5000000);
    scene.dispose();
  }
});

test("ferrofluid rises progressively, sends a delayed wave outwards and settles on pause", () => {
  function play(fps) {
    const m = new PhysicalMotion(1), o = options("ferrofluid"), values = [];
    let previous = 0;
    for (let i = 0; i < fps * 3; i++) {
      o.playing = i < fps;
      m.advance(bins(1), meters, o, 1 / fps);
      const center = m.fluidHeight + .27 * m.fluidPulse;
      assert.ok(Math.abs(center - previous) * fps < 6, "no single-frame kick or collapse");
      if (i === 0) assert.ok(m.impulse > .8 && center < .1 && m.burst === 0);
      if (i === fps / 5) assert.ok(center > .45 && m.fluidOuter < center);
      if ((i + 1) % (fps / 10) === 0) values.push(center);
      previous = center;
    }
    assert.ok(previous < .001 && m.fluidOuter < .001);
    return values;
  }
  const a = play(30), b = play(60);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < .08);
});

test("ferrofluid leaves space between splashes and suppresses them in calm mode", () => {
  for (const calm of [false, true]) {
    const m = new PhysicalMotion(1), o = { ...options("ferrofluid"), calm };
    let last = -Infinity, count = 0;
    for (let frame = 0; frame < 480; frame++) {
      const input = bins(1);
      input[1] = frame % 20 < 7 ? 255 : 100;
      m.advance(input, meters, o, 1 / 60);
      if (m.burst) {
        assert.ok(frame - last >= 144);
        last = frame;
        count++;
      }
    }
    if (calm) assert.equal(count, 0);
    else assert.ok(count >= 2 && count <= 4);
  }
});

const { Suspension } = load("src/visualizers/physical/suspension.ts");

test("floating ferrofluid presets round-trip without changing the original fluid controls", () => {
  const { visualControlsFor } = load("src/utils/visualizerSettings.ts");
  const { store } = loadPlayerStore({initialStorage:[
    ["auralis.visualizer.layout-v2","1"], ["auralis.visualizer","floatingFerrofluid"],
    ["auralis.visual.settings",JSON.stringify({fluidViscosity:.7,fluidSharpness:2.2,floatViscosity:1.3,floatStretch:1.35})]
  ]});
  const state = store.getState();
  assert.equal(state.visualizer, "floatingFerrofluid");
  assert.equal(state.visualSettings.floatStretch, 1.35);
  assert.equal(state.visualSettings.floatViscosity, 1.3);
  state.resetVisualSettings(visualControlsFor("floatingFerrofluid"));
  const s = store.getState().visualSettings;
  assert.deepEqual([s.floatViscosity, s.floatStretch, s.fluidViscosity, s.fluidSharpness], [1,1,.7,2.2]);
});

test("suspended lobes stay inside the glass, stay attached to a pole and recombine at rest", () => {
  for (const fps of [20,30,60]) {
    const m = new PhysicalMotion(1), fluid = new Suspension();
    const o = options("floatingFerrofluid");
    o.settings = {...o.settings, animationSpeed:2, floatStretch:1.6, floatViscosity:.55};
    const signal = new Uint8Array(256), b = fluid.lobes;
    let peak = 0;
    const span = (i,j) => Math.hypot(b[i]-b[j],b[i+1]-b[j+1],b[i+2]-b[j+2]);
    for(let i=0;i<fps*7;i++){
      o.playing = i < fps*5;
      signal.fill(i%9===0 ? 212 : 36);
      signal[1] = i%(fps/2) < fps/6 ? 253 : 104;
      m.advance(signal, {...meters,left:0,right:.9}, o, 1/fps);
      fluid.advance(m,o);
      for(let k=0;k<24;k+=4) {
        assert.ok(b[k+3]>0 && Math.hypot(b[k],b[k+1])+b[k+3]<.95);
      }
      for(const [a,c] of [[12,0],[16,4],[8,12],[20,16]])assert.ok(span(a,c)<b[a+3]+b[c+3]);
      peak = Math.max(peak,span(0,4));
    }
    assert.ok(peak>.8 && span(0,4)<.04);
    assert.ok(Math.abs(b[1]+.22)<.03 && fluid.ripple<.001);
  }
});

test("a sustained midrange voice stretches the drop without kick events and responds to its slider", () => {
  const run = (floatStretch, fps) => {
    const fluid = new Suspension(), o = options("floatingFerrofluid");
    o.settings = {...o.settings, floatStretch};
    for(let i=0;i<fps;i++)fluid.advance({time:i/fps,dt:1/fps,energy:.44,bass:0,mid:.68,high:.09,balance:0,kick:0,impulse:0},o);
    const b = fluid.lobes;
    return Math.hypot(b[0]-b[4],b[1]-b[5]);
  };
  assert.ok(run(1.3,60) > run(.45,60)+.2);
  assert.ok(Math.abs(run(1,30)-run(1,60))<.035);
});

test("the four visualizer groups list every wheel destination exactly once in switching order", () => {
  const { visualizerGroups } = load("src/utils/visualizerMode.ts");
  const { modes } = load("src/app/appShell.ts", () => ({ VISUALIZER_MODES }));
  assert.deepEqual(visualizerGroups.map(g => g.id), ["space", "analysis", "light", "physical"]);
  const listed = visualizerGroups.flatMap(g => g.modes);
  assert.equal(listed.length, new Set(listed).size);
  assert.deepEqual(listed, modes.map(mode => mode.id));
  assert.deepEqual(visualizerGroups.at(-1).modes, physicalModes);
});

test("music box reuses its brushed steel atlas and keeps reed feet fixed during a strike", () => {
  const blades = [];
  const brush = () => new Proxy({
    canvas: {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} })
  }, {get: (target,key) => target[key] ?? (()=>{})});
  const materials = {...load("src/visualizers/physical/materials.ts"), layer: brush};
  const {musicBox} = load("src/visualizers/physical/musicBox.ts",
    name => name === "./materials" ? materials : {gearTrain: () => () => {}});
  const c = brush();
  c.drawImage = (...args) => { if (args.length === 9) blades.push(args); };
  const render = musicBox({width:1200,height:660,getContext:()=>c},()=>options("musicBox"));
  const reeds = {age:Array(40).fill(3),strikes:Array(40).fill(1),pins:Array(720).fill(-10),phase:0};
  render({reeds});
  reeds.age[5] = .054;
  render({reeds});
  assert.equal(blades.length,80);
  const sources = new Set();
  for (let i=0; i<40; i++) {
    const a = blades[i], b = blades[i+40];
    sources.add(a[1]+","+a[2]);
    assert.equal(a[0],b[0]);
    assert.deepEqual(a.slice(1,6),b.slice(1,6));
    assert.ok(Math.abs(a[6]+a[8]-b[6]-b[8]) < 1e-6);
    assert.equal(b[6] !== a[6],i === 5);
  }
  assert.equal(sources.size,40);
  // The resampled atlas needs clear space between rows to keep the next
  // tine's tip out of the heel when the source rectangle is stretched.
  const rows = [...new Set(blades.map(a => a[2]))].sort((a,b) => a-b);
  assert.ok(rows[0] >= 1);
  for (let i=1; i<rows.length; i++) {
    assert.ok(rows[i]-rows[i-1] >= blades[0][4]+2);
  }
  for (const blade of blades) {
    assert.equal(blade[0],blades[0][0]);
    assert.ok(blade.slice(1,5).every(Number.isInteger));
  }
});

test("MB-05 kit keeps the original gear pivots, pins and reed travel, including pause and fallback", () => {
  const kit = {width:2160,height:1672};
  const parts = [];
  const brush = () => new Proxy({
    canvas: {},
    drawImage(source,...args) { if (source === kit) parts.push(args); },
    createLinearGradient: () => ({addColorStop() {}}),
    createRadialGradient: () => ({addColorStop() {}})
  }, {get: (target,key) => target[key] ?? (()=>{})});
  const materials = {...load("src/visualizers/physical/materials.ts"), layer: brush};
  const gears = load("src/visualizers/physical/musicBoxGears.ts",()=>materials);
  const { musicBox } = load("src/visualizers/physical/musicBox.ts",
    name => name === "./materials" ? materials : gears);
  const opts = options("musicBox");
  function instrument(panel) {
    const trace = [], c = brush();
    c.drawImage = (source,...args) => {
      assert.notEqual(source,kit, "source art must only be sampled at build time");
      trace.push(args);
    };
    c.translate = (...args) => trace.push(args);
    c.rotate = angle => trace.push(angle);
    const draw = musicBox({width:1200,height:660,getContext:()=>c},()=>opts,undefined,undefined,panel);
    return motion => { trace.length=0; draw(motion); return trace; };
  }
  const classic = instrument(undefined);
  const invalid = instrument({width:1024,height:1024});
  const textured = instrument(kit);
  assert.deepEqual(parts.filter(a=>a[1]===1216 && a[2]===a[3]).map(a=>a.slice(0,4)),
    [[448,1216,336,336],[792,1216,272,272],[0,1216,440,440]]);
  assert.equal(parts.filter(a=>a[0]===1808).length,40);
  const count = parts.length;
  const { Reeds } = load("src/visualizers/physical/motion.ts",()=>({ MusicDynamics }));
  const reeds = new Reeds();
  for (let n=0; n<100; n++) {
    opts.playing = n<55 || n>=75;
    const phase = reeds.phase;
    const pins = reeds.pins.slice();
    reeds.advance(n%4===0 ? bins(1+n%28) : new Uint8Array(256),48000,opts,1/60,true,n===0);
    if (!opts.playing) {
      assert.equal(reeds.phase,phase);
      assert.deepEqual(reeds.pins,pins);
    }
    const expected = classic({reeds});
    assert.deepEqual(textured({reeds}),expected);
    assert.deepEqual(invalid({reeds}),expected);
  }
  assert.ok(reeds.pins.some(v=>v>0));
  assert.equal(parts.length,count);
});

test("music box gears mesh at their pitch circles and rotate without stretching", () => {
  const { train, gearTrain } = load("src/visualizers/physical/musicBoxGears.ts", () => ({
    layer: () => brush, glow() {}, grad() {}, oval() {}
  }));
  assert.equal(train.length, 3);
  const [first, middle, last] = train;
  assert.ok(Math.hypot(last.x - first.x, last.y - first.y) > last.tip + first.tip);
  for (const [a,b] of [[first,middle], [middle,last]]) {
    const direction = Math.atan2(b.y - a.y, b.x - a.x);
    assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - a.pitch - b.pitch) < 1e-8);
    assert.ok(Math.abs(a.rate * a.teeth + b.rate * b.teeth) < 1e-8);
    for (const t of [0, .42, 3, 19, 530]) {
      const p = (direction - a.offset - a.rate * t) * a.teeth;
      const q = (direction + Math.PI - b.offset - b.rate * t) * b.teeth;
      assert.ok(Math.abs(Math.cos(p + q) + 1) < 1e-8, "tooth meets gap");
    }
  }

  const brush = new Proxy({}, {get: () => () => {}});
  const paint = gearTrain(brush);
  let draws = 0;
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {},
    drawImage(_sprite, _x, _y, w, h) { assert.equal(w, h); draws++; }
  };
  for (const phase of [0, .77, 3]) paint(ctx, phase);
  assert.ok(draws >= 9);
});

test("physical cabinets reuse the full brand mask without stretching or applying text fonts", t => {
  const { nameplate } = load("src/visualizers/physical/materials.ts");
  const mark = {width:1511,height:216};
  const calls = [];
  const context = new Proxy({
    drawImage(...args) { calls.push(args); },
    createLinearGradient() { return {addColorStop() {}}; },
    fillText() { assert.fail("Nameplates must be independent of worker fonts"); }
  }, {get: (object,key) => object[key] ?? (()=>{})});
  const original = globalThis.OffscreenCanvas;
  t.after(() => {
    if (original === undefined) delete globalThis.OffscreenCanvas;
    else globalThis.OffscreenCanvas = original;
  });
  globalThis.OffscreenCanvas = class { getContext() { return context; } };
  for (const code of ["FF-01","CY-02","MS-03","MB-05"]) {
    calls.length = 0;
    nameplate(context, code, 517, mark);
    assert.equal(calls[0][0], mark);
    const [,x,,w,h] = calls[1];
    assert.equal(x + w/2, 600);
    assert.ok(Math.abs(w/h - mark.width/mark.height) < 1e-8);
  }
  calls.length = 0;
  nameplate(context, "SV-04", 517, mark);
  assert.equal(calls.length, 0, "VU already shows its mask between the meters");
});

test("the magnetic stage inlays stay concentric at a single viewing angle", () => {
  const circles=[];
  const materials = {
    cabinet() {}, glow() {}, grad() {}, texture() {}, canopy() {},
    oval(_ctx,x,y,w,h) { circles.push({x,y,w,h}); }
  };
  const {floating} = load("src/visualizers/physical/floating.ts", id=>id==="./materials"?materials:{});
  const device = {
    tier:1,accent:"#88aaff", program:()=>({uniforms:{}}),
    layer(paint) { paint({}); }
  };
  floating(device,()=>options("floatingFerrofluid"),{});
  const inlays=circles.filter(r=>r.y===450);
  assert.ok(inlays.length>=4);
  for (const [index,r] of inlays.entries()) {
    assert.equal(r.x,600);
    assert.ok(Math.abs(r.h/r.w-.09)<1e-6);
    if(index) assert.ok(r.w<inlays[index-1].w);
  }
});

test("the cabinet tint and rim have matching shoulders and straight walls down to the deck", () => {
  const {cabinet, canopy, lidStops} = load("src/visualizers/physical/materials.ts");
  for (const [model, top, base] of [["FF-01",104,475], ["MS-03",97,421], ["MB-05",90,474]]) {
    const paths = [];
    const ctx = new Proxy({
      createLinearGradient: () => ({addColorStop() {}}),
      createRadialGradient: () => ({addColorStop() {}}),
      roundRect(x,y,w,h,radii) {
        if (x === 48 && y === top && w === 1104) paths.push([y+h,radii]);
      }
    }, {get: (target,key) => target[key] ?? (()=>{})});
    cabinet(ctx,model,base,"#abdcef",top);
    canopy(ctx,top,base);
    assert.equal(paths.length,2);
    const [[tintBottom,tint],[rimBottom,rim]] = paths;
    assert.equal(tintBottom,base);
    assert.ok(rimBottom >= base);
    assert.deepEqual(tint,rim);
    assert.ok(tint[0] > 0 && tint[1] > 0);
    assert.deepEqual(tint.slice(2),[0,0]);
  }
  for (const stop of lidStops.split(" ").slice(0,2)) {
    assert.ok(stop.length === 9 && parseInt(stop.slice(-2),16) < 64);
  }
});
