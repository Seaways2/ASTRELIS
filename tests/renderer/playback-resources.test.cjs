const { createPlayback, mountHook } = require("./helpers/hook-harness.cjs");
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const exportsForTest = {};
const videoExports={};
Function('exports',ts.transpileModule(fs.readFileSync(path.join(root,'src/utils/videoTrack.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(videoExports);
const onlineExports={};
Function('exports',ts.transpileModule(fs.readFileSync(path.join(root,'src/utils/onlineTrack.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(onlineExports);
Function('exports','require', ts.transpileModule(fs.readFileSync(path.join(root,'src/utils/playbackResources.ts'),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(exportsForTest,name=>name==='./onlineTrack'?onlineExports:videoExports);
const {prefetchTarget} = exportsForTest;
const tracks=[{id:'a',sourcePath:'a.dts',format:'DTS'},{id:'b',sourcePath:'b.flac',format:'FLAC'}];
test('mixed video queues do not predecode videos as music',()=>{
 const video={id:'v',sourcePath:'movie.mkv',format:'MKV',mediaKind:'video'};
 assert.equal(prefetchTarget([tracks[0],video],0,true,false,false,'all'),undefined);
 assert.equal(prefetchTarget([video,tracks[0]],0,true,false,false,'all'),undefined);
 assert.equal(videoExports.isVideoTrack({format:'mp4'}),true);
 assert.equal(videoExports.isVideoTrack({format:'DTS'}),false);
});
test('prefetch selects only the deterministic next local file and respects queue end/repeat',()=>{
  assert.equal(prefetchTarget(tracks,0,true,false,false,'off'),tracks[1]);
  assert.equal(prefetchTarget(tracks,1,true,false,false,'all'),tracks[0]);
  assert.equal(prefetchTarget(tracks,1,true,false,false,'off'),undefined);
  assert.equal(prefetchTarget(tracks,0,true,false,false,'one'),undefined);
  for(const [playing,online,shuffle] of [[false,false,false],[true,true,false],[true,false,true]])
    assert.equal(prefetchTarget(tracks,0,playing,online,shuffle,'all'),undefined);
  assert.equal(prefetchTarget([tracks[0]],0,true,false,false,'all'),undefined);
  assert.equal(prefetchTarget([tracks[0],{id:'online',format:'NETEASE',sourcePath:'remote'}],0,true,false,false,'all'),undefined);
  assert.equal(prefetchTarget([tracks[0],{id:'netease-1',format:'MP3',sourcePath:'remote',onlineSource:{provider:'netease',id:'1'}}],0,true,false,false,'all'),undefined,'any online stream, whatever its format label');
});
// The analysis settings the engine and the online page get.
function analysisRouting(props) {
  const calls=[], record=name=>(...args)=>calls.push([name,...args]);
  mountHook({ file:'src/hooks/useAnalysisRouting',
    stubs:{ 'src/audio/AudioEngine':{ ANALYSIS_FFT_SIZE:2048, LOW_PERFORMANCE_FFT_SIZE:512, audioEngine:{ analysisSampleRate:48000, setFade:record('fade'), setAnalysisDemand:record('demand'), setAnalysisConfig:record('config') } } },
    globals:{ window:{ desktop:{ nativeAudio:{ command:record('native') }, browser:{ setAnalysisConfig:record('page'), onAnalysis(){}, onAnalysisReset(){} } } } }
  }, { state:{ fadeMs:300, visualSettings:{ smoothing:.7 } }, lowPerformanceMode:false, streamOnlineSource:false, nativePlayback:false, analysisNeeded:false, ...props });
  return calls;
}
test('hidden status retains transport polling without FFT; hidden canvas stops its animation loop',async()=>{
  for (const analysisNeeded of [true,false]) {
    let position=0;
    const player=createPlayback({ tracks:[{ id:'A', name:'A', format:'FLAC', url:'a', sourcePath:'C:/a.flac', nativePath:'C:/a.flac' }], state:{ playing:true },
      props:{ nativePlayback:true, analysisNeeded }, reply:command=>command.type==='status' ? { ok:true, position:++position, duration:200 } : { ok:true } });
    await player.settle();
    assert.deepEqual(player.window.delays('interval'),[analysisNeeded ? 50 : 500]);
    const times=[];
    for (let tick=0;tick<6;tick++) { await player.window.run('interval'); times.push(player.s().currentTime); }
    // The clock keeps its pace: every slow poll, every fifth fast one.
    assert.deepEqual(times,analysisNeeded ? [1,1,1,1,1,6] : [1,2,3,4,5,6]);
    assert.deepEqual(player.of('native').filter(entry=>entry[1]==='status').map(entry=>entry[2].analysis),Array(6).fill(analysisNeeded));
    assert.equal(player.analysis.length,analysisNeeded ? 6 : 0);
    const calls=analysisRouting({ analysisNeeded });
    assert.deepEqual(calls.find(([name])=>name==='demand'),['demand',analysisNeeded]);
    assert.deepEqual(calls.find(([name])=>name==='page'),['page',{ enabled:analysisNeeded, fftSize:2048, sampleRate:48000 }]);
  }
  const canvas=fs.readFileSync(path.join(root,'src/visualizers/VisualizerCanvas.tsx'),'utf8');
  assert.match(canvas,/if \(!current \|\| !visible\) return;[\s\S]*?return \(\) => current\.stop\(\);/);
});
