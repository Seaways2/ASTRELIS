// 2.18.51: the optical deck's star river ("落星成河", src/components/deck/*).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const cache = new Map();
function load(file) {
  const full = path.resolve(root, file);
  if (cache.has(full)) return cache.get(full);
  const exports = {};
  cache.set(full, exports);
  const source = fs.readFileSync(full, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  Function("exports", "require", output)(exports, name => {
    if (!name.startsWith(".")) throw new Error(`unexpected import ${name}`);
    return load(path.relative(root, path.resolve(path.dirname(full), `${name}.ts`)));
  });
  return exports;
}
const arm = load("src/components/deck/armGeometry.ts");
const flow = load("src/components/deck/deckFlow.ts");
const sprites = load("src/components/deck/deckSprites.ts");

const layoutFor = (scene = 166, width = 258) => ({ width, height: scene + 20, cx: width / 2, cy: scene / 2, scene, disc: .36 * scene, riverY: scene + 10 });
const loud = { level: .8, beat: .6, beatHit: false, beatStrength: 0, high: .5, spin: 1, playing: true };
const quiet = { level: 0, beat: 0, beatHit: false, beatStrength: 0, high: 0, spin: 0, playing: false };

test("the laser arm reads from the inner tracks to the outer ones and always lands on the disc", () => {
  assert.equal(arm.armAngleForProgress(0, 200), arm.ARM_START_DEG);
  assert.equal(arm.armAngleForProgress(200, 200), arm.ARM_END_DEG);
  assert.equal(arm.armAngleForProgress(500, 200), arm.ARM_END_DEG);
  assert.equal(arm.armAngleForProgress(10, 0), undefined);
  assert.equal(arm.armAngleForProgress(Number.NaN, 200), undefined);
  for (const scene of [148, 166, 186, 240]) {
    const disc = .36 * scene;
    let previous = 0;
    for (let progress = 0; progress <= 1.0001; progress += .05) {
      const tip = arm.armTip(scene, arm.armAngleForProgress(progress, 1));
      const radius = Math.hypot(tip.x, tip.y);
      assert.ok(radius > .3 * disc && radius < .9 * disc, `scene ${scene} progress ${progress.toFixed(2)}: ${(radius / disc).toFixed(2)} R`);
      // Near the start the head passes its closest point to the centre: allow half a pixel.
      assert.ok(radius >= previous - .5, "moves outwards");
      previous = radius;
    }
  }
});

test("the same seed gives the same stars; quality scales the populations", () => {
  const a = flow.createDeckFlow(layoutFor(), "high"), b = flow.createDeckFlow(layoutFor(), "high");
  assert.deepEqual(a.motes.map(m => m.t), b.motes.map(m => m.t));
  assert.deepEqual(a.stars, b.stars);
  const low = flow.createDeckFlow(layoutFor(), "low");
  assert.ok(low.motes.length < a.motes.length && low.river.length < a.river.length && low.maxFallers < a.maxFallers);
  assert.equal(a.motes.length, 36 + 8);
  assert.equal(a.maxFallers, 8);
});

test("background stars keep clear of the disc, the laser arm and each other", () => {
  for (const scene of [148, 166, 186]) {
    const state = flow.createDeckFlow(layoutFor(scene), "high"), { cx, cy, disc } = state.layout, pivot = arm.armPivot(scene);
    assert.ok(state.stars.length >= 4, `scene ${scene}: ${state.stars.length} stars`);
    for (const star of state.stars) {
      assert.ok(Math.hypot(star.x - cx, star.y - cy) >= 1.25 * disc);
      assert.ok(Math.hypot(star.x - cx - pivot.x, star.y - cy - pivot.y) >= .33 * scene + 6);
      assert.ok(star.arm >= 4, "arms at least 4 px");
      for (const other of state.stars) if (other !== star) assert.ok(Math.hypot(star.x - other.x, star.y - other.y) >= 16);
    }
  }
});

test("falling stars always land in the river, never cross the title and stay within the limit", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  let launched = 0, landed = 0;
  let previous = new Set();
  for (let frame = 0; frame < 30 * 40; frame++) {
    const hit = frame % 15 === 0;
    flow.stepDeckFlow(state, { ...loud, beatHit: hit, beatStrength: hit ? .9 : 0 }, 1 / 30);
    assert.ok(state.fallers.length <= state.maxFallers);
    const now = new Set(state.fallers);
    for (const faller of previous) if (!now.has(faller)) {
      // A star only leaves the sky by landing: its fall has run its whole time.
      assert.ok(faller.age >= faller.duration, "landed, not dropped");
      landed++;
    }
    for (const faller of now) {
      if (!previous.has(faller)) launched++;
      assert.equal(faller.to.y, state.layout.riverY);
      assert.ok(faller.at.y <= state.layout.riverY + .01, "never below the river line");
      assert.ok(faller.at.x >= 0 && faller.at.x <= state.layout.width);
    }
    previous = now;
  }
  assert.ok(launched >= 20, `launched ${launched}`);
  assert.equal(landed + state.fallers.length, launched);
});

test("energy eases: the river's centre star cannot brighten by more than 0.06 in a frame", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  let largest = 0;
  for (let frame = 0; frame < 120; frame++) {
    const before = state.energy;
    flow.stepDeckFlow(state, frame % 30 < 15 ? { ...loud, level: 1, beat: 1 } : quiet, 1 / 30);
    largest = Math.max(largest, Math.abs(state.energy - before));
  }
  // The steepest use of the energy is the river's centre star (0.45 × energy).
  assert.ok(.45 * largest <= .06, `energy step ${largest.toFixed(3)}`);
});

test("after a pause the river settles, so the animation loop can stop", () => {
  const state = flow.createDeckFlow(layoutFor(), "medium");
  for (let i = 0; i < 300; i++) flow.stepDeckFlow(state, { ...loud, beatHit: i % 15 === 0, beatStrength: .9 }, 1 / 30);
  assert.equal(flow.deckFlowSettled(state), false);
  let seconds = 0;
  while (!flow.deckFlowSettled(state) && seconds < 20) { flow.stepDeckFlow(state, quiet, 1 / 30); seconds += 1 / 30; }
  assert.ok(seconds < 10, `settled after ${seconds.toFixed(1)} s`);
});

test("one frame is a bounded number of sprite draws, with no blur or shadow", () => {
  const calls = { drawImage: 0, stroke: 0, set: new Set() };
  const gradient = { addColorStop() {} };
  const context = new Proxy({}, {
    get(_, key) {
      if (key === "drawImage") return () => { calls.drawImage++; };
      if (key === "stroke") return () => { calls.stroke++; };
      if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
      return () => {};
    },
    set(_, key, value) { calls.set.add(key); if (key === "globalCompositeOperation") calls.last = value; return true; }
  });
  const state = flow.createDeckFlow(layoutFor(), "high");
  for (let i = 0; i < 200; i++) flow.stepDeckFlow(state, { ...loud, beatHit: i % 15 === 0, beatStrength: .9 }, 1 / 30);
  flow.drawDeckFlow(context, state, fakeSprites());
  assert.ok(calls.drawImage > 20 && calls.drawImage < 160, `drawImage ${calls.drawImage}`);
  assert.ok(!calls.set.has("shadowBlur") && !calls.set.has("filter"));
  assert.equal(calls.last, "source-over", "leaves the context in normal compositing");
});

// Sprites as distinct objects, so a recording context can tell which star was drawn.
function fakeSprites() {
  const ramp = Array.from({ length: sprites.RAMP_STEPS }, (_, index) => `ramp-${index}`);
  return { cross: [{ kind: "cross" }, { kind: "cross" }], accent: { kind: "accent" }, dots: Array.from({ length: 5 }, () => ({ kind: "dot" })), ramp, accentColor: "accent-colour", light: false };
}
// A context that records every draw with the alpha and stroke style in force.
function recorder() {
  const log = { images: [], strokes: [], lineCapAtOrbit: [] };
  const state = { globalAlpha: 1, strokeStyle: "", lineCap: "butt", lineWidth: 1 };
  const gradient = { addColorStop() {} };
  const context = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "drawImage") return (image, x, y, w) => log.images.push({ image, x, y, size: w, alpha: target.globalAlpha });
      if (key === "stroke") return () => log.strokes.push({ style: target.strokeStyle, alpha: target.globalAlpha, width: target.lineWidth, cap: target.lineCap });
      if (key === "createLinearGradient" || key === "createRadialGradient") return () => gradient;
      return () => {};
    },
    set(target, key, value) { target[key] = value; return true; }
  });
  return { context, log };
}
const armOf = size => size * sprites.CROSS_ARM / sprites.CROSS_SPRITE;

test("every cross star is drawn with arms of at least 4 px; leading and centre stars are bigger", () => {
  const state = flow.createDeckFlow(layoutFor(), "high"), look = fakeSprites();
  const head = { x: 20, y: -30 };
  // Quiet, still and loud frames, at many orbit phases (behind the disc a star is drawn smallest).
  const checkArms = label => {
    const { context, log } = recorder();
    flow.drawDeckFlow(context, state, look);
    for (const entry of log.images) if (entry.image.kind !== "dot") assert.ok(armOf(entry.size) >= 4 - 1e-9, `${label}: arm ${armOf(entry.size).toFixed(2)} px`);
  };
  const still = flow.createDeckFlow(layoutFor(), "high");
  flow.stillDeckFlow(still);
  { const { context, log } = recorder(); flow.drawDeckFlow(context, still, look); for (const entry of log.images) if (entry.image.kind !== "dot") assert.ok(armOf(entry.size) >= 4 - 1e-9, `still: ${armOf(entry.size).toFixed(2)}`); }
  for (let i = 0; i < 600; i++) { flow.stepDeckFlow(state, { ...quiet, spin: 1, playing: true }, 1 / 30); if (i % 20 === 0) checkArms(`quiet ${i}`); }
  for (let i = 0; i < 300; i++) flow.stepDeckFlow(state, { ...loud, head, beatHit: i % 15 === 0, beatStrength: .9 }, 1 / 30);
  const { context, log } = recorder();
  flow.drawDeckFlow(context, state, look);
  const crosses = log.images.filter(entry => entry.image.kind !== "dot");
  assert.ok(crosses.length > 10);
  for (const entry of crosses) assert.ok(armOf(entry.size) >= 4 - 1e-9, `arm ${armOf(entry.size).toFixed(2)} px`);
  // Two leading stars (8 px, ±) and the river's centre star (6 px) are in the accent.
  const accents = log.images.filter(entry => entry.image.kind === "accent").map(entry => armOf(entry.size));
  assert.ok(accents.some(arm => arm >= 7.5), `leading ${accents.map(a => a.toFixed(1))}`);
  assert.ok(accents.some(arm => Math.abs(arm - 6) < .01), "centre star 6 px");
  // The reading arc is drawn in the accent colour.
  assert.ok(log.strokes.some(stroke => stroke.style === "accent-colour"));
});

test("the orbit line runs from the first colour on the left to the second on the right, like the river", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  state.energy = 1;
  const segments = [];
  const { context, log } = recorder();
  // Record the orbit segments' positions through moveTo.
  let lastMove = null;
  const moving = new Proxy(context, {
    get(target, key) {
      if (key === "moveTo") return (x, y) => { lastMove = { x, y }; };
      if (key === "stroke") return () => { if (typeof target.strokeStyle === "string" && target.strokeStyle.startsWith("ramp-") && lastMove) segments.push({ x: lastMove.x, index: Number(target.strokeStyle.slice(5)) }); };
      return target[key];
    },
    set(target, key, value) { target[key] = value; return true; }
  });
  flow.drawDeckFlow(moving, state, fakeSprites());
  void log;
  const left = segments.filter(segment => segment.x < state.layout.cx - .8 * state.orbit.a);
  const right = segments.filter(segment => segment.x > state.layout.cx + .8 * state.orbit.a);
  assert.ok(left.length && right.length);
  assert.ok(left.every(segment => segment.index <= 1), `left ${left.map(s => s.index)}`);
  assert.ok(right.every(segment => segment.index >= sprites.RAMP_STEPS - 2), `right ${right.map(s => s.index)}`);
});

test("every frame starts with flat line caps, whatever the river left behind", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  const { context, log } = recorder();
  flow.stepDeckFlow(state, loud, 1 / 30);
  flow.drawDeckFlow(context, state, fakeSprites());
  context.lineCap = "round";
  log.strokes.length = 0;
  flow.drawDeckFlow(context, state, fakeSprites());
  const orbit = log.strokes.filter(stroke => String(stroke.style).startsWith("ramp-"));
  assert.ok(orbit.length > 20 && orbit.every(stroke => stroke.cap === "butt"));
  assert.equal(context.lineCap, "butt", "and ends with them");
});

test("pausing and resuming never jumps the river line or the twinkle: everything that depends on playing eases", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  const look = fakeSprites();
  const riverCore = () => {
    const { context, log } = recorder();
    flow.drawDeckFlow(context, state, look);
    // The river's 1 px core is the last 1 px stroke drawn with the gradient (not a ramp colour, not the accent).
    const core = log.strokes.filter(stroke => stroke.width === 1 && typeof stroke.style !== "string").pop();
    return core.alpha;
  };
  for (const dt of [1 / 30, 1 / 20]) {
    let previous = riverCore(), largest = 0;
    for (let frame = 0; frame < 240; frame++) {
      const playing = frame % 80 < 40;
      flow.stepDeckFlow(state, playing ? { ...loud, level: 1, beat: 1, high: 1 } : quiet, dt);
      const now = riverCore();
      largest = Math.max(largest, Math.abs(now - previous));
      previous = now;
    }
    assert.ok(largest <= .06, `dt ${dt.toFixed(3)}: river core step ${largest.toFixed(3)}`);
  }
  assert.ok(state.live >= 0 && state.live <= 1);
});

// Every star drawn in a frame, by kind and centre (the falling stars' 3-point trails are left out:
// they are re-sampled every 60 ms by design and are at most 0.35).
const TRAIL = 1.2 * sprites.DOT_SPRITE / 8;
function drawnStars(state, look) {
  const { context, log } = recorder();
  flow.drawDeckFlow(context, state, look);
  return log.images
    .filter(entry => !(entry.image.kind === "dot" && Math.abs(entry.size - TRAIL) < 1e-6))
    .map(entry => ({ kind: entry.image.kind, x: entry.x + entry.size / 2, y: entry.y + entry.size / 2, alpha: Math.min(1, entry.alpha) }));
}
// The largest change of any one star between two frames. A star is matched with the closest-in-brightness
// star of the same kind within 8 px in the other frame (a falling star moves about 5 px a 50 ms frame just
// before it lands); one that appears or vanishes is compared with 0.
function largestStep(before, after) {
  const change = (star, others) => {
    let best = star.alpha;
    for (const other of others) if (other.kind === star.kind && Math.hypot(other.x - star.x, other.y - star.y) <= 8) best = Math.min(best, Math.abs(other.alpha - star.alpha));
    return { value: best, star };
  };
  let worst = { value: 0 };
  for (const star of after) { const c = change(star, before); if (c.value > worst.value) worst = c; }
  for (const star of before) { const c = change(star, after); if (c.value > worst.value) worst = c; }
  return worst;
}

test("no star changes brightness by more than 0.06 in a frame: landing, shedding, the disc's rim, play and pause", () => {
  for (const [dt, quality] of [[1 / 30, "high"], [1 / 20, "low"]]) {
    const state = flow.createDeckFlow(layoutFor(), quality), look = fakeSprites();
    let previous = drawnStars(state, look), worst = { value: 0 }, at = -1;
    const frames = Math.round(60 / dt);
    for (let frame = 0; frame < frames; frame++) {
      const second = frame * dt, playing = second % 20 < 14;
      const hit = playing && frame % Math.round(.5 / dt) === 0;
      const head = playing ? { x: 20 + 10 * Math.sin(second / 7), y: -30 } : undefined;
      flow.stepDeckFlow(state, playing ? { ...loud, level: .5 + .5 * Math.sin(second), beat: hit ? 1 : .2, beatHit: hit, beatStrength: hit ? .9 : 0, high: .5 + .5 * Math.sin(second * 3), head } : quiet, dt);
      const now = drawnStars(state, look), step = largestStep(previous, now);
      if (step.value > worst.value) { worst = step; at = second; }
      previous = now;
    }
    // + 0.004: a star fainter than that is not drawn at all, so its last step reads up to 0.004 larger.
    assert.ok(worst.value <= flow.MAX_ALPHA_STEP + .004,
      `${quality} @ ${Math.round(dt * 1000)} ms: ${worst.star?.kind} at (${worst.star?.x.toFixed(1)}, ${worst.star?.y.toFixed(1)}) changed ${worst.value.toFixed(3)} at ${at.toFixed(2)} s`);
  }
});

test("the river swings with the music as one smooth wave: louder is higher, a kick swells it, nothing twitches", () => {
  const xs = Array.from({ length: 41 }, (_, i) => 258 * (.05 + .9 * i / 40));
  // A song with a kick every 0.5 s whose loudness rises and falls over 8 s; the beat envelope
  // arrives as the deck samples it (every 66 ms) and decays between kicks.
  const run = (dt, seconds, levelOf) => {
    const state = flow.createDeckFlow(layoutFor(), "high");
    let heard = { ...loud }, sampledAt = -1, previous = xs.map(x => flow.riverHeight(state, x)), largestMove = 0;
    const amplitudes = [];
    for (let t = 0; t < seconds; t += dt) {
      if (t - sampledAt >= .066) {
        sampledAt = t;
        const sinceKick = t % .5, beat = Math.exp(-sinceKick / .12);
        heard = { ...loud, level: levelOf(t), beat, beatHit: sinceKick < .066, beatStrength: .9 };
      }
      flow.stepDeckFlow(state, heard, dt);
      heard = { ...heard, beatHit: false };
      const now = xs.map(x => flow.riverHeight(state, x));
      if (t > 1) largestMove = Math.max(largestMove, ...now.map((y, i) => Math.abs(y - previous[i])));
      previous = now;
      amplitudes.push({ t, a: flow.riverAmplitude(state), sinceKick: t % .5 });
    }
    return { largestMove, amplitudes, state };
  };
  // Smooth: at 60 fps no point of the line moves more than 0.7 px a frame, at 30 fps 1.4 px.
  for (const [dt, limit] of [[1 / 60, .7], [1 / 30, 1.4]]) {
    const { largestMove } = run(dt, 16, t => .5 + .5 * Math.sin(t * Math.PI / 4));
    assert.ok(largestMove <= limit, `dt ${dt.toFixed(3)}: ${largestMove.toFixed(2)} px in one frame`);
  }
  // Follows loudness: the loud stretch swings well over twice as far as the quiet one.
  const { amplitudes, state } = run(1 / 60, 16, t => t % 8 < 4 ? .1 : 1);
  const mean = list => list.reduce((sum, item) => sum + item.a, 0) / list.length;
  const quietPart = amplitudes.filter(item => item.t > 10 && item.t % 8 < 4 && item.t % 8 > 2.5);
  const loudPart = amplitudes.filter(item => item.t > 10 && item.t % 8 > 6);
  assert.ok(mean(loudPart) > 2 * mean(quietPart), `loud ${mean(loudPart).toFixed(2)} vs quiet ${mean(quietPart).toFixed(2)} px`);
  assert.ok(mean(loudPart) >= 3.5, `loud swing ${mean(loudPart).toFixed(2)} px`);
  // Follows the kick: just after a kick the river is higher than just before the next one.
  const afterKick = amplitudes.filter(item => item.t > 12 && item.sinceKick > .1 && item.sinceKick < .2);
  const beforeKick = amplitudes.filter(item => item.t > 12 && item.sinceKick > .42);
  assert.ok(mean(afterKick) > mean(beforeKick) + .5, `after ${mean(afterKick).toFixed(2)} before ${mean(beforeKick).toFixed(2)}`);
  // It stays in the river row.
  assert.ok(Math.max(...amplitudes.map(item => item.a)) <= state.layout.height - state.layout.riverY - 3 + 1e-9);
});

test("high and medium draw the river every display frame, low every other one", () => {
  assert.ok(flow.DECK_FLOW_QUALITY.high.frameMs < 1000 / 60 && flow.DECK_FLOW_QUALITY.medium.frameMs < 1000 / 60);
  assert.ok(flow.DECK_FLOW_QUALITY.low.frameMs < 2000 / 60 && flow.DECK_FLOW_QUALITY.low.frameMs > 1000 / 60);
});

test("the reading arc glides to a new position instead of jumping its gap", () => {
  const state = flow.createDeckFlow(layoutFor(), "high");
  const end = arm.armTip(166, arm.ARM_END_DEG), start = arm.armTip(166, arm.ARM_START_DEG);
  for (let i = 0; i < 60; i++) flow.stepDeckFlow(state, { ...loud, head: end }, 1 / 20);
  // A new track: the arm swings back to the start.
  let previous = state.read.angle, largest = 0;
  for (let i = 0; i < 60; i++) {
    flow.stepDeckFlow(state, { ...loud, head: start }, 1 / 20);
    largest = Math.max(largest, Math.abs(state.read.angle - previous));
    previous = state.read.angle;
  }
  assert.ok(largest * 180 / Math.PI < 5, `${(largest * 180 / Math.PI).toFixed(1)}° in one frame`);
  assert.ok(Math.abs(state.read.angle - Math.atan2(start.y, start.x)) < .01, "arrives");
});

test("a still frame (reduced motion) is the resting picture and still shows the river's stars", () => {
  const state = flow.createDeckFlow(layoutFor(), "medium");
  for (let i = 0; i < 200; i++) flow.stepDeckFlow(state, { ...loud, beatHit: i % 15 === 0, beatStrength: .9 }, 1 / 30);
  flow.stillDeckFlow(state);
  assert.equal(state.fallers.length, 0);
  assert.ok(state.motes.every(mote => mote.gone < 0 && mote.fadeIn === 1));
  assert.ok(flow.deckFlowSettled(state));
  // A brand-new state (as after a resize while paused) shows its resident river stars at once.
  const fresh = flow.createDeckFlow(layoutFor(), "medium");
  flow.stillDeckFlow(fresh);
  const { context, log } = recorder();
  flow.drawDeckFlow(context, fresh, fakeSprites());
  const riverDots = log.images.filter(entry => entry.image.kind === "dot" && entry.y + entry.size / 2 > fresh.layout.riverY - 8);
  assert.ok(riverDots.length >= 3, `river dots ${riverDots.length}`);
  assert.ok(riverDots.every(entry => entry.alpha > .004));
});

test("on a narrow card the orbit stays on the canvas and every fall lands on the river", () => {
  // A tall scene in a narrow card: the designed 1.38 R orbit would leave the canvas.
  const tight = flow.createDeckFlow(layoutFor(186, 170), "high");
  assert.ok(tight.orbit.a < 1.38 * tight.layout.disc, "the orbit is narrowed");
  for (const width of [170, 178, 200, 220]) {
    const layout = layoutFor(width === 170 ? 186 : 166, width);
    const state = flow.createDeckFlow(layout, "high");
    for (let i = 0; i < 64; i++) {
      const p = flow.orbitPoint(state, i / 64 * Math.PI * 2);
      assert.ok(p.x >= 7 && p.x <= width - 7, `width ${width}: orbit x ${p.x.toFixed(1)}`);
    }
    for (let frame = 0; frame < 30 * 30; frame++) {
      const hit = frame % 15 === 0;
      flow.stepDeckFlow(state, { ...loud, beatHit: hit, beatStrength: hit ? .9 : 0 }, 1 / 30);
      for (const faller of state.fallers) {
        assert.ok(faller.to.x >= .05 * width && faller.to.x <= .95 * width, `width ${width}: lands at ${faller.to.x.toFixed(1)}`);
        assert.ok(faller.at.x >= 0 && faller.at.x <= width);
      }
    }
  }
  // The usual card keeps the designed orbit (1.38 R).
  const usual = flow.createDeckFlow(layoutFor(), "high");
  assert.ok(Math.abs(usual.orbit.a - 1.38 * usual.layout.disc) < 1e-9);
});

test("the decoration strength dims the river, full at the default and above", () => {
  assert.equal(flow.deckFlowGain(.3), 1);
  assert.equal(flow.deckFlowGain(1), 1);
  assert.ok(flow.deckFlowGain(.15) < 1 && flow.deckFlowGain(.15) > flow.deckFlowGain(.05));
  assert.equal(flow.deckFlowGain(0), .55);
  assert.equal(flow.deckFlowGain(Number.NaN), 1);
});

test("custom quality spends like the preset with the same GPU lighting", () => {
  const quality = load("src/utils/visualQuality.ts");
  assert.equal(quality.effectiveQualityPreset("eco", "eco"), null);
  assert.equal(quality.effectiveQualityPreset("medium", "eco"), "medium");
  // The low preset with the star river switched on reads as custom with ECO lighting.
  assert.equal(quality.effectiveQualityPreset("custom", "eco"), "low");
  assert.equal(quality.effectiveQualityPreset("custom", "cosmic"), "high");
  assert.equal(quality.effectiveQualityPreset("custom", "standard"), "medium");
  // The visualizer budget still reads the same.
  assert.equal(quality.visualizerBudgetOf("eco", "eco"), quality.VISUALIZER_BUDGETS.eco);
  assert.equal(quality.visualizerBudgetOf("custom", "eco"), quality.VISUALIZER_BUDGETS.low);
});

test("grey artwork borrows violet and cyan; coloured artwork keeps its colours", () => {
  const [a, b] = sprites.deckColors(["#808080", "rgb(110, 112, 118)"]);
  assert.notEqual(a.toLowerCase(), "#808080");
  assert.notEqual(b, "rgb(110, 112, 118)");
  assert.deepEqual(sprites.deckColors(["#ff6fa8", "#7c5cff"]), ["#ff6fa8", "#7c5cff"]);
  assert.equal(sprites.deckColors(["#ff6fa8"])[1], "#ff6fa8");
});

test("the backing store stays near 0.4 M device pixels and follows the quality's cap", () => {
  assert.equal(flow.deckFlowBackingScale(1, "high", 258, 186), 1);
  assert.ok(flow.deckFlowBackingScale(3, "high", 258, 186) * flow.deckFlowBackingScale(3, "high", 258, 186) * 258 * 186 <= flow.DECK_FLOW_MAX_PIXELS + 1);
  assert.equal(flow.deckFlowBackingScale(3, "medium", 258, 186), 2);
  assert.equal(flow.deckFlowBackingScale(3, "low", 258, 186), 1.5);
});
