const test = require("node:test");
const assert = require("node:assert/strict");
const { load, createVisualizerScene, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { family, paletteAccent, parsePreferences, syncPalette, paletteStops, Gradient } = load("src/visualizers/auroraPalette.ts");
const { Ripples } = load("src/visualizers/scenes/liquidMirror.ts");

test("legacy profiles use classic mirror and theme colours, corrupt values are bounded", () => {
  assert.equal(parsePreferences("{").liquid, false);
  assert.equal(parsePreferences(null).shared.preset, "theme");
  const p = parsePreferences(JSON.stringify({liquid:"true",bands:500,ripple:30,shared:{preset:"bad",exposure:-4}}));
  assert.deepEqual([p.liquid,p.bands,p.ripple,p.shared.preset,p.shared.exposure],[false,128,2,"theme",.5]);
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

test("all nine effects share the theme and can detach their own palette", () => {
  const prefs = parsePreferences(null);
  const theme = "#90dcff";
  assert.equal(paletteAccent({ ...prefs.shared, theme }), theme);
  assert.equal(paletteAccent({ ...prefs.shared, preset: "sunset" }), "#ff8339");
  const cover = { ...prefs.shared, preset: "cover", cover: ["#ff0000","#ff8800"] };
  assert.match(paletteAccent(cover), /^#ff[0-7][0-9a-f]00$/);
  assert.equal(family.length, 9);
  for (const mode of family) {
    const detached = syncPalette(prefs, mode, false);
    detached.local[mode].preset = "jade";
    const restored = parsePreferences(JSON.stringify(detached));
    assert.equal(paletteAccent(restored.local[mode]), "#17ebb3");
    assert.equal(restored.shared.preset, "theme");
    assert.deepEqual(syncPalette(restored, mode, true), prefs);
  }
});
