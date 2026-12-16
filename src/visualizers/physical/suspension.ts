import type { PhysicalMotion } from "./motion";
import type { VisualizerSceneOptions } from "../visualizerScene";

const unit = (v: number) => Math.min(1, Math.max(0, v));

// Damped motion in chamber radii. Substeps keep the same response on the
// 30 Hz quality tier and when the playback speed control is turned up.
class Spring {
  value = 0;
  velocity = 0;
  move(target: number, dt: number, frequency: number, damping: number) {
    const steps = Math.ceil(dt * 180);
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      this.velocity += h * frequency * (frequency * (target - this.value) - 2 * damping * this.velocity);
      this.value += h * this.velocity;
    }
    return this.value;
  }
}

// Two poles, a central mass, two connecting lobes and a side lobe. Each
// vec4 stores a position in the glass and a radius, reused between frames.
export class Suspension {
  readonly lobes = new Float32Array(6 * 4);
  private readonly stretch = new Spring();
  private readonly bend = new Spring();
  private readonly side = new Spring();
  private readonly spin = new Spring();
  private readonly lift = new Spring();
  private readonly drift = new Spring();
  private readonly split = new Spring();
  private phase = 0;
  ripple = 0;
  private angle = -.7;
  private direction = 1;
  private lastSplit = -3;
  private lastTurn = -1;
  private clock = 0;

  advance(m: PhysicalMotion, options: VisualizerSceneOptions) {
    const { dt, bass, mid, high, kick, energy } = m;
    const audioDt = m.audioDt ?? dt;
    this.clock += audioDt;
    const time = this.clock;
    const viscosity = options.settings.floatViscosity ?? 1;
    const strength = options.settings.floatStretch ?? 1;
    const drag = Math.sqrt(viscosity);
    const h = dt / drag;
    const calm = options.calm ? .55 : 1;
    const activity = (1 - Math.exp(-2.45 * energy)) * calm;
    this.phase += h * (.5 + mid * 3.6 + bass * 1.7) * activity;
    const phase = this.phase;
    this.ripple = activity * (.22 + .6 * mid + .54 * high);
    if (m.impulse > .54 && time - this.lastTurn > .48) {
      this.lastTurn = time;
      this.direction = Math.sin(phase * 2.4 + high * 8) > 0 ? 1 : -1;
    }
    if (m.impulse > .87 && time - this.lastSplit > 2.5 && energy > .21 && strength > .72) {
      this.lastSplit = time;
    }
    const separate = unit(this.split.move(time - this.lastSplit < .22 * drag ? 1 : 0, h, 19, .84));
    const torque = .94 * Math.sin(phase * 1.37) + this.direction * (.52 + 3.1 * kick + 1.45 * mid);
    this.angle += this.spin.move(activity * torque, h, 12, .92) * h;
    const a = this.angle, c = Math.cos(a), s = Math.sin(a);
    // Sustained vowels pull the poles apart even without a bass transient.
    const pull = .15 * bass + .58 * mid + .285 * (m.phrase ?? 0)
      + .25 * (m.accent ?? kick) + .052 * Math.sin(phase * 2.1);
    const force = unit((.205 + pull + .125 * (m.syllable ?? 0)) * activity * strength + .68 * separate);
    const length = unit(this.stretch.move(force, audioDt / drag, 23, .76));
    const curve = this.bend.move(activity * (.074 * Math.sin(phase * 2.37) + .17 * (mid - bass) + .082 * (m.phrase ?? 0)), h, 12, .73);
    const fork = unit(this.side.move(activity * strength * (.65 * mid + 1.05 * high +
      .21 * Math.sin(phase * 2.82 - .9) + .3 * kick), h, 16, .74));
    const x = this.drift.move(activity * (.094 * Math.sin(phase) + m.balance * .1), h, 10, .84);
    const y = this.lift.move(-.22 + activity * (.17 + .2 * kick + .09 * Math.sin(phase * 1.56)), h, 11, .8);
    const distance = .015 + .456 * length;
    // Let the bridge empty into the poles. The centre and side lobe travel
    // with opposite ends so there are no leftover beads when it pinches off.
    const pinch = separate * separate;
    const bridge = 1 - .32 * length - .59 * pinch;
    const neckOffset = distance * (.48 + .46 * pinch);
    const skew = .045 * activity * Math.sin(phase * 1.8);
    const side = (.014 + .408 * fork) * (1 - pinch);
    const shrink = .038 * fork - .06 * pinch;
    const tilt = .054 * activity * Math.sin(phase * 1.9);
    this.place(0, x, y, c, s, distance, curve * .45, tilt, .318 - .096 * length + skew - shrink);
    this.place(1, x, y, c, s, -distance, curve * .55, -tilt, .294 - .087 * length - skew - shrink);
    this.place(2, x, y, c, s, distance * pinch, -curve * (1 - pinch), 0, (.300 - .249 * length) * (1 - .62 * pinch));
    this.place(3, x, y, c, s, neckOffset, -curve * .6, tilt * .6, (.234 - .085 * length) * bridge);
    this.place(4, x, y, c, s, -neckOffset, -curve * .4, -tilt * .5, (.227 - .076 * length) * bridge);
    this.place(5, x, y, c, s, skew * 2 - distance * pinch, side - curve * .45, .04, (.136 + .071 * fork) * bridge);
    this.attach(3, 0);
    this.attach(4, 1);
    this.attach(2, 3);
    this.attach(5, 4);
  }

  // Keep each secondary volume attached to its pole even on a sharp
  // change of direction. Only the two main masses can fully separate.
  private attach(child: number, parent: number) {
    const b = this.lobes, i = child * 4, j = parent * 4;
    const span = Math.hypot(b[i]-b[j], b[i+1]-b[j+1], b[i+2]-b[j+2]);
    const reach = b[i+3] + b[j+3] - .035;
    if (span > reach) {
      for (let k = 0; k < 3; k++) b[i+k] = b[j+k] + (b[i+k]-b[j+k]) * reach / span;
    }
  }

  private place(i: number, x: number, y: number, c: number, s: number, u: number, v: number, z: number, r: number) {
    const px = x + c * u - s * v, py = y + s * u + c * v;
    const limit = Math.min(1, (.91 - r) / Math.max(.001, Math.hypot(px, py)));
    this.lobes[4 * i] = px * limit;
    this.lobes[4 * i + 1] = py * limit;
    this.lobes[4 * i + 2] = z;
    this.lobes[4 * i + 3] = r;
  }
}
