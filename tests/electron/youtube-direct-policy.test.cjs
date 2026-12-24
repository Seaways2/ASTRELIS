const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{onlineViewHarness,bounds}=require('../helpers/onlineViewHarness.cjs');
test('online preload keeps direct playback and analyses only its current media element',()=>{
 const source=fs.readFileSync(require.resolve('../../dist-electron/online-preload.js'),'utf8');
 assert.ok(source.includes('captureStream'));
 assert.ok(source.includes('querySelectorAll("video, audio")'));
 assert.ok(source.includes('silent.gain.value = 0'));
 assert.ok(source.includes('online:analysis-frame'));
 assert.ok(!source.includes('getDisplayMedia'));
 assert.ok(!source.includes('createMediaElementSource'));
});
test('volume uses player API while custom output and native capture remain disabled',async()=>{
 const h=onlineViewHarness();
 h.emit('browser:show',bounds);
 const {scripts}=h.views[0].webContents;
 h.emit('browser:volume',0,true);
 assert.equal(scripts.length,1);
 assert.ok(scripts[0].includes('__astrelisVolumeRequest'));
 assert.equal(typeof h.handles.get('browser:set-output'),'function');
 const source=fs.readFileSync(require.resolve('../../dist-electron/ipc/nativeAudioIpc.js'),'utf8');
 assert.ok(source.includes('实验性 Native/VST 捕获已移除'));
});
