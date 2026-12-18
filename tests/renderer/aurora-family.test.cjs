const test = require("node:test");
const assert = require("node:assert/strict");
const { load, createVisualizerScene, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { family, paletteFor, patchPalette, toggleRecommendation, paletteAccent, parsePreferences, syncPalette, paletteStops, Gradient } = load("src/visualizers/auroraPalette.ts");
const { Ripples } = load("src/visualizers/scenes/liquidMirror.ts");

test("legacy profiles use classic mirror and theme colours, corrupt values are bounded", () => {
  assert.equal(parsePreferences("{").liquid, false);
  assert.equal(parsePreferences(null).shared.preset, "theme");
  const p = parsePreferences(JSON.stringify({liquid:"true",bands:500,ripple:30,shared:{preset:"bad",exposure:-4}}));
  assert.deepEqual([p.liquid,p.bands,p.ripple,p.shared.preset,p.shared.exposure],[false,128,2,"theme",.5]);
});

test("liquid mirror ribbon intensity survives reload, allows zero and updates the active shader", () => {
  const style = value => parsePreferences(JSON.stringify({liquid:true, contour:value}));
  assert.equal(style().contour, 1);
  assert.equal(style(4).contour, 2);
  assert.equal(style(-1).contour, 0);
  const sent = [];
  const gl = new Proxy({
    getUniformLocation: (_, key) => key,
    uniform1f(key, value) { if (key === "uContour") sent.push(value); },
    isContextLost: () => false, FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1
  }, {get:(o,k)=>o[k]??(()=>true)});
  const options = contour => {
    const p = style(contour);
    return {mode:"mirror", playing:true, playbackActive:true, settings:defaultSettings, glowStrength:1,
      aurora:{...p.shared, theme:"#9988ff", liquid:true, bands:p.bands, reflection:p.reflection, ripple:p.ripple, contour:p.contour}};
  };
  const scene = createVisualizerScene({getContext:()=>gl}, options());
  scene.resize({width:640,height:400,cssWidth:640,cssHeight:400});
  assert.equal(scene.failure(), undefined);
  for (const value of [1,0,.5,2]) {
    assert.equal(scene.update(options(value)), true);
    scene.draw(100 + sent.length * 50, {getFrequencyData:()=>new Uint8Array(256).fill(155), meters:()=>({sampleRate:48000})});
  }
  assert.deepEqual(sent, [1,0,.5,2]);
  scene.dispose();
});

test("unlinked mirror keeps its sunset while shared glacier survives restart", () => {
  let prefs = parsePreferences(null);
  prefs.shared.preset = "glacier";
  prefs = syncPalette(prefs,"mirror",false);
  assert.equal(prefs.local.mirror.preset,"glacier");
  prefs.local.mirror.preset = "sunset";
  prefs = parsePreferences(JSON.stringify(prefs));
  assert.equal(prefs.shared.preset,"glacier");
  assert.equal(prefs.local.mirror.preset,"sunset");
  assert.deepEqual(syncPalette(prefs,"mirror",true).local,{});
});

test("album art keeps single swatches and only falls back when no colour is available", () => {
  const p = { ...parsePreferences(null).shared, preset:"cover",manual:"jade" };
  assert.deepEqual(paletteStops(p),paletteStops({...p,preset:"jade"}));
  const single = { ...p, cover:["rgb(255, 0, 0)",""] };
  assert.equal(paletteAccent(single),"#ff0000");
  assert.deepEqual([...paletteStops(single)],[1,0,0,1,0,0,1,0,0,1,0,0]);
  const colours = paletteStops({...p,cover:["rgb(255, 0, 0)","rgb(0, 0, 255)"]});
  assert.deepEqual([...colours.slice(0,3),...colours.slice(-3)],[1,0,0,0,0,1]);
});

test("a second colour change starts where the first transition was interrupted", () => {
  const p = { ...parsePreferences(null).shared,preset:"aurora" };
  const g = new Gradient(p);
  let stops;
  function sample() {
    g.bind({uniform3fv:(_,values)=>{stops=values.slice();},uniform1f(){}},{uniforms:{}});
    return stops;
  }
  g.update({...p,preset:"jade"});
  g.advance(.22);
  const halfway = sample();
  g.update({...p,preset:"sunset"});
  assert.deepEqual(sample(),halfway);
  g.advance(.45);
  assert.deepEqual(sample(),paletteStops({...p,preset:"sunset"}));
});

test("ripples use elapsed time, reject repeated impulses and clear in calm mode", () => {
  const run = fps => {
    const waves = new Ripples();
    waves.step(0,true,2,.3,false);
    for(let i=0;i<fps;i++) waves.step(1/fps,i===0,1,.6,false);
    assert.equal(waves.data[6],0);
    assert.ok(Math.abs(waves.data[2]-Math.exp(-2))<1e-5);
    return waves;
  };
  const a=run(30), b=run(60);
  assert.ok(Math.abs(a.data[1]-b.data[1])<1e-5);
  a.step(.01,true,1,.5,true);
  assert.equal(a.data[2],0);
});

test("liquid mirror claims WebGL2 before 2D and reports initialization failure", () => {
  const calls=[];
  const canvas={getContext(type){calls.push(type);return null;}};
  const prefs=parsePreferences(null);
  const scene=createVisualizerScene(canvas,{mode:"mirror",settings:defaultSettings,aurora:{...prefs.shared,theme:"#456789",liquid:true}});
  assert.deepEqual(calls,["webgl2"]);
  assert.match(scene.failure(),/WebGL2/);
  scene.dispose();
  scene.dispose();
});

test("palette-enabled effects share the theme and can detach their own palette", () => {
  const prefs = parsePreferences(null);
  const theme = "#90dcff";
  assert.equal(paletteAccent({ ...prefs.shared, theme }), theme);
  assert.equal(paletteAccent({ ...prefs.shared, preset: "sunset" }), "#ff8339");
  const cover = { ...prefs.shared, preset: "cover", cover: ["#ff0000","#ff8800"] };
  assert.match(paletteAccent(cover), /^#ff[0-7][0-9a-f]00$/);
  assert.equal(family.length, 15);
  for (const mode of family) {
    const detached = syncPalette(prefs, mode, false);
    detached.local[mode].preset = "jade";
    const restored = parsePreferences(JSON.stringify(detached));
    assert.equal(paletteAccent(restored.local[mode]), "#17ebb3");
    assert.equal(restored.shared.preset, "theme");
    assert.deepEqual(syncPalette(restored, mode, true), prefs);
  }
});

test("field scenes fade between theme hues and preserve explicit gradients and covers", () => {
  const initial = { ...parsePreferences(null).shared, theme:"#308bff" };
  const read = g => {
    let ramp;
    g.bind({uniform3fv:(_,v)=>{ramp=Array.from(v);},uniform1f(){}},{uniforms:{}});
    return ramp;
  };
  const gradient = new Gradient(initial, initial.theme);
  const blue = read(gradient);
  assert.ok(blue[5] > blue[3] && blue[8] > blue[6]);
  const warm = {...initial,theme:"#ffa632"};
  gradient.update(warm,warm.theme);
  assert.deepEqual(read(gradient),blue);
  gradient.advance(.225);
  const mid = read(gradient);
  gradient.advance(.225);
  const gold = read(gradient);
  assert.ok(gold[3]>gold[5] && gold[6]>gold[8]);
  assert.ok(mid.every((v,i)=>Math.abs(v-(blue[i]+gold[i])*.5)<1e-6));
  for(const preset of ["jade","cover"]) {
    const custom={...warm,preset,cover:["#3500ff","#00ff44"]};
    gradient.update(custom,initial.theme);
    gradient.advance(1);
    assert.deepEqual(read(gradient),Array.from(paletteStops(custom)));
  }
});

test("recommendations survive reload, respect local overrides and restore the original palette only", () => {
  const old=parsePreferences(JSON.stringify({shared:{preset:"cover",manual:"jade",saturation:.8},
    local:{pulse:{preset:"sunset"},particleBloom:{preset:"theme"}},liquid:true}));
  const copy=JSON.stringify(old);
  let p=toggleRecommendation(old);
  assert.deepEqual(paletteFor(p,"pulse"),old.local.pulse);
  assert.equal(paletteFor(p,"mirror").preset,"aurora");
  p=patchPalette(p,"mirror",{preset:"glacier",exposure:.75});
  assert.deepEqual(paletteFor(p,"liquidAurora"),paletteFor(p,"mirror"));
  assert.equal(paletteFor(p,"particleBloom").preset,"theme");
  p=syncPalette(p,"liquidAurora",false);
  p=patchPalette(p,"mirror",{preset:"jade"});
  assert.equal(paletteFor(p,"liquidAurora").preset,"glacier");
  p=syncPalette(p,"liquidAurora",true);
  assert.equal(paletteFor(p,"liquidAurora").preset,"jade");
  p.trial.linked=false;
  assert.deepEqual(paletteFor(p,"mirror"),old.shared);
  p=patchPalette(p,"mirror",{preset:"frost"});
  assert.deepEqual(paletteFor(p,"liquidAurora"),old.shared);
  p=patchPalette(p,"pulse",{preset:"amber"});
  const reloaded=parsePreferences(JSON.stringify({...p,bands:256,ripple:.3}));
  assert.equal(paletteFor(reloaded,"pulse").preset,"amber");
  assert.equal(JSON.stringify(old),copy);
  assert.deepEqual(toggleRecommendation(reloaded),{...old,bands:256,ripple:.3});
});

test("classic mirror stays independent and palette transitions are time based even during rapid cover changes", () => {
  const p=toggleRecommendation(parsePreferences(null));
  assert.deepEqual(paletteFor(p,"mirror"),p.shared);
  assert.equal(paletteFor(p,"pulse").preset,"amber");
  assert.equal(parsePreferences('{"trial":true}').trial,undefined);
  const sample = g => {
    let stops;
    g.bind({uniform3fv:(_,v)=>{stops=Array.from(v);},uniform1f(){}},{uniforms:{}});
    return stops;
  };
  const run = hz => {
    const base={...p.shared,preset:"cover",cover:["#eb6338","#123456"]};
    const g=new Gradient(base);
    g.update({...base,cover:["#efefff","#10ff00"]});
    for(let i=0;i<hz/5;i++) g.advance(1/hz);
    const before=sample(g);
    g.update({...base,cover:["#3388dd","#ff1133"]});
    assert.deepEqual(sample(g),before);
    for(let i=0;i<hz/5;i++) g.advance(1/hz);
    return sample(g);
  };
  const a=run(30),b=run(120);
  assert.ok(a.every((v,i)=>Math.abs(v-b[i])<1e-6));
});
