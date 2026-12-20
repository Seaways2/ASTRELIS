const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../../scripts/lib/sceneHarness.cjs");
const { stereoBands, readNativeBands } = load("src/audio/stereoBands.ts");
const { TubeDrive } = load("src/visualizers/scenes/tubeDrive.ts");
const signal = (hz,rate,n) => Float32Array.from({length:n},(_,i)=>.4*Math.sin(2*Math.PI*i*hz/rate));
function settle(drive,bands,playing=true,stopped=false,n=240,hz=60) {
  for (let i=0;i<n;i++) drive.advance(bands,playing,stopped,1/hz);
  return Array.from(drive.levels);
}

test("six isolated tones reach their own filament, opposite channel remains dim",()=>{
  for(const rate of [32000,44100,48000,96000,192000]) {
    for (const [i,hz] of [80,1000,8000,8000,1000,80].entries()) {
      const x=signal(hz,rate,Math.max(1024,rate/48)), z=new Float32Array(x.length);
      const bands=i<3?stereoBands(x,z,rate):stereoBands(z,x,rate);
      const v=settle(new TubeDrive(),bands);
      assert.equal(v.indexOf(Math.max(...v)),i,rate+" Hz / tube "+i);
      assert.ok(v[i]>.35 && v[5-i]<.026);
    }
  }
});
test("mono is symmetric, silence, hiss and missing native packets cannot light a tube",()=>{
  const a=signal(1000,48000,1024),drive=new TubeDrive();
  const v=settle(drive,stereoBands(a,a,48000));
  assert.deepEqual(v,v.slice().reverse());
  for(const input of [undefined,{left:[0,.0003,0],right:[.0004,0,0]}]) {
    assert.ok(settle(drive,input).every(x=>x<.026));
  }
  assert.equal(readNativeBands([1,2,3],[0,NaN,1]),undefined);
  assert.equal(readNativeBands([1,2],[1,2,3]),undefined);
  assert.deepEqual(readNativeBands([1,0,0],[0,0,1]),{left:[1,0,0],right:[0,0,1]});
});
test("warm start, pause, resume, track change, decay order and full stop",()=>{
  const drive=new TubeDrive(), input={left:[.1,.1,.1],right:[.1,.1,.1]};
  assert.ok(drive.advance(input,true,false,.016)[0]<.02);
  const steady=settle(drive,input);
  drive.resetSource();
  assert.deepEqual(Array.from(drive.levels),steady);
  const [bass,mid,high]=settle(drive,input,false,false,8);
  assert.ok(bass>mid && mid>high);
  assert.ok(settle(drive,input,false).every(x=>Math.abs(x-.025)<.0001));
  assert.ok(drive.advance(input,true,false,.016)[0]>.08);
  assert.ok(settle(drive,input,false,true,480).every(x=>x<.0001));
});
test("a sustained chorus retains transient headroom at low and high frame rates",()=>{
  for(const fps of [15,30,60,144]) {
    const drive=new TubeDrive(), input={left:[.36,.28,.1],right:[.31,.23,.1]};
    const steady=settle(drive,input,true,false,fps*6,fps);
    const hit=settle(drive,{...input,left:[.7,.28,.1]},true,false,Math.ceil(fps*.09),fps);
    assert.ok(hit[0]>steady[0]+.15 && hit[0]<.9);
    assert.ok(Math.abs(hit[5]-steady[5])<.008);
  }
});
