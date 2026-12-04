import { memo, useEffect, useRef, useState } from "react";
import { Disc3 } from "lucide-react";
import { audioEngine } from "../audio/AudioEngine";
import { usePlayerStore } from "../stores/playerStore";
import { ReflectionPulse } from "../utils/reflectionPulse";
import { STOP_DEBOUNCE_MS, spinRateAt } from "../utils/discSpin";
import { ScrollingTitle } from "./ScrollingTitle";

type PlaybackState = "playing" | "paused" | "stopped";
const BAR_COUNT = 22;
const BAR_REST = .04;
/**
 * Steps written to CSS and the gap between samples (the old 14 Hz cadence; the
 * bars' 70 ms transform transition fills in between). The glow is only an
 * opacity on its own halo layer, so a write never re-rasters the disc.
 */
const PULSE_STEPS = 40;
const BAR_STEPS = 16;
const WRITE_MS = 66;
/** ECO keeps only the glow, refreshed slowly (its bars, radar and arm are hidden). */
const ECO_INTERVAL_MS = 280;
/** Turn time at full speed; matches the old CSS cd-spin. */
const TURN_MS = 4200;

const step = (value: number, steps: number) => Math.round(value * steps) / steps;
const follow = (value: number, target: number, attack: number, release: number) => {
  const next = value + (target - value) * (target > value ? attack : release);
  return Math.abs(next - target) < .0005 ? target : next;
};

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return reduced;
}

/**
 * The optical deck beside the visualizer. Nothing here re-renders while music
 * plays: the glow (--pulse*) and the 22 bars (--bar) are written straight to
 * the elements from one animation-frame loop, in steps and only every 66 ms.
 * The glow follows the song against its own recent level plus its kicks
 * (ReflectionPulse), so a loud master no longer keeps it lit. The disc is a
 * Web Animation whose rate ramps up on play and coasts down on pause or stop,
 * keeping its angle instead of jumping back to 0°.
 */
export const CdDeck = memo(function CdDeck({ coverUrl, name, artist, playbackState, lowPerformance = false, visible = true }: {
  coverUrl?: string; name: string; artist?: string; playbackState: PlaybackState; lowPerformance?: boolean; visible?: boolean;
}) {
  const deck = useRef<HTMLElement>(null);
  const disc = useRef<HTMLDivElement>(null);
  const spectrum = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const animations = usePlayerStore(store => store.uiSettings.animations);
  const motion = animations && !lowPerformance && !reduced;
  const playing = playbackState === "playing";

  // Spin: one infinite Web Animation; only its rate changes. The rAF below runs
  // only while the rate is ramping (about a second), never while it holds.
  const spin = useRef<{ animation?: Animation; rate: number }>({ rate: 0 });
  useEffect(() => {
    const element = disc.current;
    if (!element || typeof element.animate !== "function") return;
    const animation = element.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: TURN_MS, iterations: Infinity });
    animation.pause();
    spin.current = { animation, rate: 0 };
    return () => { animation.cancel(); spin.current = { rate: 0 }; };
  }, []);
  useEffect(() => {
    const state = spin.current;
    const animation = state.animation;
    if (!animation) return;
    const apply = (rate: number) => {
      state.rate = rate;
      if (rate <= 0) { animation.playbackRate = 0; animation.pause(); return; }
      animation.playbackRate = rate;
      if (animation.playState !== "running") animation.play();
    };
    // Hidden, ECO, reduced motion or animations off: hold the current angle at once.
    if (!motion || !visible) { apply(0); return; }
    const target = playing ? 1 : 0;
    if (state.rate === target) return;
    let frame = 0, delay = 0;
    const ramp = () => {
      const from = state.rate, started = performance.now();
      const tick = (now: number) => {
        const rate = spinRateAt(from, target, now - started);
        apply(rate);
        if (rate !== target) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    // A stop (not a pause) during a track change lasts a moment: wait before braking.
    if (playbackState === "stopped") delay = window.setTimeout(ramp, STOP_DEBOUNCE_MS);
    else ramp();
    return () => { clearTimeout(delay); cancelAnimationFrame(frame); };
  }, [motion, visible, playing, playbackState]);

  // Glow and bars.
  const pulseRef = useRef<ReflectionPulse | null>(null);
  const levelsRef = useRef<number[]>(Array.from({ length: BAR_COUNT }, () => BAR_REST));
  useEffect(() => {
    const section = deck.current;
    if (!section || !visible) return;
    const bars = [...(spectrum.current?.children || [])] as HTMLElement[];
    // Kept across play/pause, so a pause lets the glow and bars settle instead of dropping.
    const pulse = pulseRef.current ??= new ReflectionPulse();
    const levels = levelsRef.current;
    const shown = { pulse: -1, bars: bars.map(() => -1) };
    const writePulse = (value: number) => {
      const stepped = step(value, PULSE_STEPS);
      if (stepped === shown.pulse) return;
      shown.pulse = stepped;
      section.style.setProperty("--pulse", stepped.toFixed(3));
      section.style.setProperty("--pulse-scale", (1 + stepped * .06).toFixed(4));
    };
    const writeBars = () => bars.forEach((bar, index) => {
      const stepped = step(levels[index], BAR_STEPS);
      if (stepped === shown.bars[index]) return;
      shown.bars[index] = stepped;
      bar.style.setProperty("--bar", stepped.toFixed(4));
    });
    const advanceBars = (frequency: Uint8Array | null) => {
      for (let index = 0; index < levels.length; index++) {
        if (!frequency?.length) { levels[index] = follow(levels[index], BAR_REST, .25, .25); continue; }
        const normalized = index / Math.max(1, levels.length - 1);
        const source = Math.min(frequency.length - 1, Math.floor(Math.pow(normalized, 1.55) * frequency.length * .72));
        levels[index] = follow(levels[index], Math.max(BAR_REST, (frequency[source] || 0) / 255), .64, .2);
      }
    };
    const settled = () => pulse.pulse < .002 && levels.every(level => level === BAR_REST);
    let frame = 0, timer = 0, last = performance.now(), writtenAt = -Infinity;
    const sample = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const frequency = playing ? audioEngine.getFrequencyData() : null;
      const value = pulse.update(frequency, audioEngine.analysisSampleRate, now / 1000, dt);
      return { frequency, value };
    };
    if (lowPerformance) {
      // ECO: glow only, a few times a second; the bars are hidden there.
      const slow = () => {
        const { value } = sample(performance.now());
        writePulse(value);
        if (playing || value >= .002) timer = window.setTimeout(slow, ECO_INTERVAL_MS);
        else writePulse(0);
      };
      slow();
      return () => clearTimeout(timer);
    }
    // rAF (paused with the window) but sampled only every WRITE_MS; the skipped frames do nothing.
    const tick = (now: number) => {
      if (now - writtenAt < WRITE_MS) { frame = requestAnimationFrame(tick); return; }
      writtenAt = now;
      const { frequency, value } = sample(now);
      advanceBars(frequency);
      if (!playing && settled()) { writePulse(0); writeBars(); return; }
      writePulse(value);
      writeBars();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, lowPerformance, visible]);

  const title = name || "NO MEDIA";
  return <section ref={deck} className={`cd-deck panel ${playbackState}`}>
    <div className="cd-deck-head"><span className="eyebrow">OPTICAL DECK</span><b>{playbackState === "playing" ? "SPINNING" : playbackState === "paused" ? "PAUSED" : "STOPPED"}</b></div>
    <div className="cd-stage">
      <div className="cd-scene">
      <div className="cd-radar"><i /><i /><i /></div>
      <div className="cd-disc" ref={disc}>
        <div className="cd-surface">
          {coverUrl ? <img src={coverUrl} alt="" /> : <div className="cover-fallback"><Disc3 /></div>}
          <span className="disc-ring ring-one" /><span className="disc-ring ring-two" /><span className="disc-hole" />
        </div>
      </div>
      <div className="laser-arm"><i /></div>
      </div>
    </div>
    <div className="cd-track-name">
      <ScrollingTitle text={title} className="cd-track-title" />
      {name && artist ? <small className="cd-track-artist" title={artist}>{artist}</small> : null}
    </div>
    <div className="cd-spectrum" aria-hidden="true" ref={spectrum}>{Array.from({ length: BAR_COUNT }, (_, index) => <i key={index} />)}</div>
  </section>;
});
