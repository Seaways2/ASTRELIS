const test = require("node:test");
const assert = require("node:assert/strict");
const { load, MusicDynamics, defaultSettings } = require("../../scripts/lib/sceneHarness.cjs");
const { PhysicalMotion } = load("src/visualizers/physical/motion.ts", () => ({ MusicDynamics }));
const { Suspension } = load("src/visualizers/physical/suspension.ts");
const modes = ["floatingFerrofluid", "cymatics", "mechanicalSpectrum", "ferrofluid"];
const meters = { sampleRate: 48000, left: .3, right: .3 };

function rig(mode, fps, speed = 1) {
  const m = new PhysicalMotion(1);
  const drop = new Suspension();
  const options = { mode, playing: true, settings: { ...defaultSettings, animationSpeed: speed } };
  const step = (bins, frame) => {
    m.advance(bins, meters, options, 1 / fps, frame);
    if (mode === "floatingFerrofluid") drop.advance(m, options);
  };
  // Fixed travel units, independent of tilt, lighting and free rotation.
  const travel = () => {
    const b = drop.lobes;
    switch (mode) {
      case "floatingFerrofluid": return (Math.hypot(b[0] - b[4], b[1] - b[5]) - .03) / .912;
      case "cymatics": return m.vibration * Math.min(1, 3 * m.energy);
      case "mechanicalSpectrum": return m.pistons.position[20];
      case "ferrofluid": return m.fluidOuter;
    }
  };
  return { m, options, step, travel };
}

function chorus(mode, fps, amplitude) {
  const { step, travel } = rig(mode, fps);
  const bins = new Uint8Array(1024), values = [];
  let re = 0, im = 0, pinned = 0, longest = 0, run = 0;
  for (let i = 0; i < fps * 40; i++) {
    const t = i / fps, phase = 6 * Math.PI * t;
    bins.fill(t < 5 ? 105 : 157, 1, 342);
    bins[4] = t < 5 ? 150 : 239;
    bins.fill(t < 5 ? 100 : Math.round(185 + amplitude * Math.sin(phase)), 8, 86);
    step(bins, i);
    if (t < 30) continue;
    const x = travel();
    re += x * Math.cos(phase);
    im += x * Math.sin(phase);
    values.push(x);
    if (x >= .98) { pinned++; run++; } else run = 0;
    longest = Math.max(longest, run);
  }
  values.sort((a, b) => a - b);
  const q = p => values[Math.floor(values.length * p)];
  return { span: q(.95) - q(.05), sync: 2 * Math.hypot(re, im) / values.length,
    pinned: pinned / values.length, longest: longest / fps };
}

for (const mode of modes) {
  test(mode + " keeps 3 Hz midrange detail under a fixed bass peak after 35 seconds", () => {
    const results = [30, 60].map(fps => {
      const control = chorus(mode, fps, 0);
      const soft = chorus(mode, fps, 8);
      const strong = chorus(mode, fps, 16);
      assert.ok(control.sync < .005);
      assert.ok(soft.span >= .1 && soft.sync > control.sync + .04);
      assert.ok(strong.sync > soft.sync * 1.3);
      for (const r of [soft, strong]) assert.ok(r.pinned < .05 && r.longest <= .5);
      return [soft.span, strong.span];
    });
    for (let i = 0; i < 2; i++) assert.ok(Math.abs(results[0][i] / results[1][i] - 1) <= .1);
  });

  test(mode + " responds to every beat at 20 Hz input independently of large events", () => {
    for (const fps of [30, 60]) for (const bpm of [90, 120, 150]) {
      const { m, step } = rig(mode, fps);
      const bins = new Uint8Array(256);
      const interval = fps * 60 / bpm;
      const hits = new Set();
      let large = 0, last = -Infinity;
      for (let i = -fps; i < interval * 16; i++) {
        const tick = Math.floor(i * 20 / fps);
        bins[1] = tick >= 0 && (tick * bpm) % 1200 < 2 * bpm ? 239 : 0;
        step(bins, tick);
        if (m.burst) { large++; assert.ok((i - last) / fps > .549); last = i; }
        if (!m.impulse) continue;
        // 90 BPM and a 20 Hz analyser do not divide evenly. Test from
        // the first render that can actually see the packet.
        const index = Math.floor(i / interval);
        const packet = Math.ceil(index * 1200 / bpm);
        assert.equal(i, Math.ceil(packet * fps / 20));
        assert.ok(!hits.has(index));
        hits.add(index);
        switch (mode) {
          case "floatingFerrofluid": assert.ok(m.accent > .1); break;
          case "cymatics": assert.ok(m.sandWave > .1); break;
          case "mechanicalSpectrum": assert.ok(Math.max(...m.pistons.position.subarray(0, 10)) > .05); break;
          case "ferrofluid": assert.ok(m.surface > .01); break;
        }
      }
      assert.equal(hits.size, 16);
      if (mode === "cymatics" && bpm === 120) assert.equal(large, 8);
    }
  });
}

test("opposing band changes survive at equal power, and a vowel needs no bass event", () => {
  const music = new MusicDynamics(defaultSettings);
  const bins = new Uint8Array(256);
  for (let i = 0; i < 180; i++) {
    bins[1] = i < 175 ? 190 : 116;
    bins[4] = i < 175 ? 116 : 190;
    music.update(music.sample(bins, 1 / 60, i, "song", true), 48000, i / 60, 1 / 60);
  }
  assert.ok(music.binDetail(1) < -.1 && music.binDetail(4) > .1);
  for (const mode of modes) {
    const { step, travel, m } = rig(mode, 60);
    const vowel = new Uint8Array(256);
    let peak = 0;
    for (let i = 0; i < 180; i++) {
      vowel.fill(i >= 30 && i < 65 ? 135 : 0, 3, 21);
      step(vowel, i);
      assert.equal(m.impulse, 0);
      peak = Math.max(peak, travel());
    }
    assert.ok(peak > .06 && travel() < .01, mode);
  }
});

test("cached frames expire safely, pause and seek re-prime, held notes do not pulse", () => {
  for (const fps of [30, 60]) for (const signal of [0, 18, 205, 220]) {
    const { m, step, options } = rig("cymatics", fps);
    const bins = new Uint8Array(256);
    bins[1] = signal;
    if (signal === 220) bins[5] = bins[9] = bins[12] = 172;
    if (signal === 18) bins.fill(18);
    for (let i = 0; i < 10 * fps; i++) {
      options.playing = i < 3 * fps || i >= 4 * fps;
      if (i === 7 * fps) options.sourceKey = "seek";
      step(bins, Math.floor(i * 20 / fps));
      assert.equal(m.impulse, 0);
      if (signal < 20) assert.equal(m.vibration, 0);
    }
    for (let i = 0; i < fps * 2; i++) step(bins, 999);
    assert.ok(m.energy < .001 && m.vibration === 0);
    step(bins, 1000);
    assert.equal(m.impulse, 0);
    assert.equal(bins[1], signal);
  }
});

test("speed changes animation time without moving beat or scatter timestamps", () => {
  const runs = [.25, 1, 2].map(speed => {
    const { step, m } = rig("cymatics", 60, speed);
    const events = [], bins = new Uint8Array(256);
    for (let i = 0; i < 600; i++) {
      bins[1] = i > 20 && i % 30 < 6 ? 238 : 50;
      step(bins, i);
      if (m.impulse || m.burst) events.push([i, !!m.burst]);
    }
    return events;
  });
  assert.deepEqual(runs[0], runs[1]);
  assert.deepEqual(runs[2], runs[1]);
});
test("animation speed changes mechanical inertia, not the analysis or target", () => {
  const slow = rig("mechanicalSpectrum", 60, .5);
  const fast = rig("mechanicalSpectrum", 60, 1.8);
  const bins = new Uint8Array(256);
  slow.step(bins, 0); fast.step(bins, 0);
  bins[1] = 210;
  slow.step(bins, 1); fast.step(bins, 1);
  assert.deepEqual(slow.m.pistons.target, fast.m.pistons.target);
  assert.equal(slow.m.impulse, fast.m.impulse);
  assert.ok(Math.max(...fast.m.pistons.position) > Math.max(...slow.m.pistons.position));
});

test("the same analysis packet is consumed once and its tail releases without rewriting source bytes", () => {
  const music = new MusicDynamics(defaultSettings);
  const bins = new Uint8Array(256);
  const feed = (time, packet, source) => {
    const input = music.sample(bins, 1 / 60, packet, source, true);
    music.update(input, 48000, time / 60, 1 / 60);
  };
  feed(0, 10, "A");
  bins.fill(205, 2, 36);
  feed(1, 20, "A");
  const first = music.accent;
  assert.ok(first > .75);
  for (let i = 2; i < 10; i++) feed(i, 20, "A");
  assert.ok(music.accent < first * .4);
  feed(11, 30, "B");
  assert.equal(music.phrase, 0);
  assert.equal(music.accent, 0);
  assert.equal(music.beatHit, false);
  assert.equal(bins[10], 205);
});

test("stable low-level jitter does not produce attacks or splits, independent of FFT size", () => {
  for (const size of [256, 1024]) {
    const { m, step } = rig("floatingFerrofluid", 60);
    const samples = new Uint8Array(size);
    let seed = 9821;
    for (let i = 0; i < 600; i++) {
      for (let j = 0; j < size; j++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        samples[j] = seed >>> 27;
      }
      step(samples, i);
      assert.equal(m.energy + m.impulse + m.accent, 0);
    }
  }
});

for(const fps of [30,60])test("music box plucks only fresh attacks, limits chords and coasts to rest at "+fps+" fps",()=>{
  const {m,options,step}=rig("musicBox",fps);
  const bins=new Uint8Array(256);
  step(bins,0);
  bins[3]=bins[37]=bins[90]=bins[164]=244;
  step(bins,1);
  const comb=m.reeds, count=()=>comb.attackAge.filter(v=>v<.04).length;
  assert.ok(count()>0&&count()<=3);
  const fixed=comb.pins.slice();
  for(let i=0;i<fps;i++)step(bins,1);
  assert.equal(count(),0);assert.deepEqual(comb.pins,fixed);
  const phase=comb.phase;
  options.playing=false;
  for(let i=0;i<fps*2;i++)step(bins,i+2);
  assert.equal(count(),0);assert.ok(comb.phase>=phase && comb.phase-phase<.06);assert.equal(comb.speed,0);assert.deepEqual(comb.pins,fixed);
  assert.ok(comb.attackAge.every(x=>x>1.5));
});
test("the music box barrel winds with the section loudness and its lamp swells and fades slowly",()=>{
  const { Reeds } = load("src/visualizers/physical/motion.ts", () => ({ MusicDynamics }));
  const options={mode:"musicBox",playing:true,settings:{...defaultSettings}};
  const run=energy=>{
    const reeds=new Reeds(), quiet=new Uint8Array(256);
    for(let i=0;i<180;i++) reeds.advance(quiet,48000,options,1/60,false,false,energy);
    return reeds;
  };
  const loud=run(1), soft=run(.01);
  assert.equal(run(0).phase,0);
  // .97 against .45 rad/s once the lamp has risen (it starts from zero here).
  assert.ok(loud.phase>soft.phase*1.8, `loud ${loud.phase} soft ${soft.phase}`);
  // A middling level keeps the old constant pace of .71 rad/s.
  assert.ok(Math.abs(run(.5).phase-.71*3)<.2);
  assert.ok(loud.swell>.95 && soft.swell<.011);
  // Half a second of loudness reaches only part of the lamp; it fades over seconds.
  const reeds=new Reeds();
  for(let i=0;i<15;i++) reeds.advance(new Uint8Array(256),48000,options,1/60,false,false,1);
  assert.ok(reeds.swell>.3 && reeds.swell<.5, String(reeds.swell));
  const lit=reeds.swell;
  for(let i=0;i<30;i++) reeds.advance(new Uint8Array(256),48000,options,1/60,false,false,0);
  assert.ok(reeds.swell>lit*.6, String(reeds.swell));
  // Paused, it is out before the scene rests (1.65 s), not frozen part-lit.
  const paused={...options,playing:false};
  const full=run(1);
  for(let i=0;i<99;i++) full.advance(new Uint8Array(256),48000,paused,1/60,false,false,1);
  assert.ok(full.swell<.01, String(full.swell));
  // A new track's motion starts from the old lamp level instead of blinking off.
  const before=new PhysicalMotion(1), after=new PhysicalMotion(1);
  before.reeds=run(1);
  after.carryLamp(before);
  assert.equal(after.reeds.swell,before.reeds.swell);
  const silent=new PhysicalMotion(1);
  silent.carryLamp(new PhysicalMotion(1));
  assert.equal(silent.reeds,undefined);
});

test("20 Hz packets keep selecting different reeds under sustained bass with equal energy band swaps",()=>{
  const events=[];
  for(const fps of [30,60]){
    const {m,step}=rig("musicBox",fps),bins=new Uint8Array(256);
    const picks=new Set();let strikes=0;
    for(let i=0;i<fps*35;i++){
      const frame=Math.floor(i*20/fps);
      bins.fill(0);bins[1]=244;bins[Math.floor(frame/10)%2?11:74]=190;
      step(bins,frame);
      m.reeds.attackAge.forEach((t,j)=>{if(t===0){picks.add(j);strikes++;}});
    }
    assert.ok(picks.size>=2&&strikes>=68);events.push(strikes);
  }
  assert.equal(events[0],events[1]);
});
