import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Disc3 } from "lucide-react";
import { audioEngine } from "../audio/AudioEngine";
import { usePlayerStore } from "../stores/playerStore";
import { useAtmosphereStore } from "../stores/atmosphereStore";
import { useDeckFlowStore } from "../stores/deckFlowStore";
import { ReflectionPulse } from "../utils/reflectionPulse";
import { STOP_DEBOUNCE_MS, spinRateAt } from "../utils/discSpin";
import { effectiveQualityPreset, visualQualityOf } from "../utils/visualQuality";
import { ScrollingTitle } from "./ScrollingTitle";
import { ARM_UNKNOWN_DEG, armAngleForProgress, armTip } from "./deck/armGeometry";
import { buildDeckSprites, deckColors, type DeckSprites } from "./deck/deckSprites";
import {
  DECK_FLOW_QUALITY, createDeckFlow, deckFlowBackingScale, deckFlowGain, deckFlowSettled, drawDeckFlow, restartDeckFlow, stepDeckFlow, stillDeckFlow,
  type DeckFlowInput, type DeckFlowQuality, type DeckFlowState
} from "./deck/deckFlow";

type PlaybackState = "playing" | "paused" | "stopped";
/**
 * Steps written to CSS and the gap between samples (the old 14 Hz cadence).
 * The glow is only an opacity on its own halo layer, so a write never
 * re-rasters the disc.
 */
const PULSE_STEPS = 40;
const SPARK_STEPS = 24;
const WRITE_MS = 66;
/** ECO keeps only the glow, refreshed slowly (its arm and star river are off). */
const ECO_INTERVAL_MS = 280;
/** Turn time at full speed; matches the old CSS cd-spin. */
const TURN_MS = 4200;
/** How often the laser arm follows the playback position. */
const ARM_INTERVAL_MS = 1000;

const step = (value: number, steps: number) => Math.round(value * steps) / steps;
const QUIET: Pick<DeckFlowInput, "level" | "beat" | "beatHit" | "beatStrength" | "high"> = { level: 0, beat: 0, beatHit: false, beatStrength: 0, high: 0 };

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
 * Whether the app shell carries the light theme (the stars are drawn differently
 * there). Read in a layout effect: the re-render it causes lands before the first
 * paint, so a light card never shows one frame of dark-theme stars.
 */
function useLightShell(ref: RefObject<HTMLElement | null>) {
  const [light, setLight] = useState(false);
  useLayoutEffect(() => {
    const shell = ref.current?.closest(".app-shell");
    if (!shell) return;
    const read = () => setLight(shell.classList.contains("theme-light"));
    read();
    const observer = new MutationObserver(read);
    observer.observe(shell, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [ref]);
  return light;
}

/**
 * The star river's quality: the "画面质量" level, or for "custom" the preset
 * with the same GPU lighting (as the visualizer budget does); none in ECO.
 */
function useDeckFlowQuality(): DeckFlowQuality | null {
  const atmosphere = useAtmosphereStore(store => store.settings);
  return usePlayerStore(store => effectiveQualityPreset(visualQualityOf(store.uiSettings, atmosphere), store.uiSettings.gpuQuality));
}

interface FlowControl {
  state: DeckFlowState;
  context: CanvasRenderingContext2D;
  frameMs: number;
  /** Reduced motion or animations off: one still frame, redrawn only when something changes. */
  still: boolean;
}

/**
 * The optical deck beside the visualizer. Nothing here re-renders while music
 * plays: the glow (--pulse) and the laser's spark are written straight to the
 * elements from one animation-frame loop, in steps and only every 66 ms, and
 * the same loop draws the star river ("落星成河", deck/deckFlow.ts) at about
 * 30 fps on one canvas. The glow and the river follow the song against its
 * own recent level plus its kicks (ReflectionPulse). The disc is a Web
 * Animation whose rate ramps up on play and coasts down on pause or stop,
 * keeping its angle; the river turns with it. The laser arm reads the disc
 * from the inner to the outer tracks as the song plays.
 */
export const CdDeck = memo(function CdDeck({ coverUrl, name, artist, playbackState, lowPerformance = false, visible = true, duration = 0, online = false }: {
  coverUrl?: string; name: string; artist?: string; playbackState: PlaybackState; lowPerformance?: boolean; visible?: boolean;
  /** Track length in seconds (0 when unknown) and whether the position comes from the online page. */
  duration?: number; online?: boolean;
}) {
  const deck = useRef<HTMLElement>(null);
  const disc = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const river = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const arm = useRef<HTMLDivElement>(null);
  const spark = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const light = useLightShell(deck);
  const animations = usePlayerStore(store => store.uiSettings.animations);
  const motion = animations && !lowPerformance && !reduced;
  const playing = playbackState === "playing";
  const quality = useDeckFlowQuality();
  const flowEnabled = useDeckFlowStore(store => store.enabled);
  const colors = useDeckFlowStore(store => store.colors);
  const accent = useDeckFlowStore(store => store.accent);
  const gain = useDeckFlowStore(store => deckFlowGain(store.strength));
  const flowOn = flowEnabled && !lowPerformance && quality !== null;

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

  // The laser arm follows the playback position once a second (CSS turns it
  // smoothly); paused or stopped, the CSS rest angle applies.
  const armAngle = useRef(ARM_UNKNOWN_DEG);
  useEffect(() => {
    const element = arm.current;
    if (!element || !playing || !visible) return;
    const follow = () => {
      const store = usePlayerStore.getState();
      const time = online ? store.onlineMedia?.currentTime ?? 0 : store.currentTime;
      const angle = armAngleForProgress(time, duration);
      armAngle.current = angle ?? ARM_UNKNOWN_DEG;
      if (angle === undefined) element.style.removeProperty("--arm-angle");
      else element.style.setProperty("--arm-angle", `${angle.toFixed(2)}deg`);
    };
    follow();
    const timer = window.setInterval(follow, ARM_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [playing, visible, duration, online]);

  // The star river. Its state belongs to a layout and a quality and is kept
  // while the window is hidden or the motion setting changes, so the stars
  // carry on from where they were. The sprites are kept apart from both: a
  // colour change never moves a star, and a rebuilt canvas still has them.
  const flow = useRef<FlowControl | null>(null);
  const kept = useRef<{ geometry: string; state: DeckFlowState } | null>(null);
  const sprites = useRef<DeckSprites | null>(null);
  // Draws the current state at once (a still frame, or a new size or colour while the loop rests).
  const drawNow = () => {
    const control = flow.current, look = sprites.current;
    if (!control || !look) return;
    if (control.still) stillDeckFlow(control.state);
    drawDeckFlow(control.context, control.state, look);
  };
  useEffect(() => {
    const element = canvas.current, host = stage.current, sceneBox = scene.current, discBox = disc.current, row = river.current;
    if (!flowOn) kept.current = null;
    if (!flowOn || !visible || !quality || !element || !host || !sceneBox || !discBox || !row) { flow.current = null; return; }
    const context = element.getContext("2d");
    if (!context) return;
    let previous = "";
    const build = () => {
      const width = host.clientWidth, sceneSize = sceneBox.offsetWidth, rowHeight = row.offsetHeight;
      const height = host.clientHeight + rowHeight;
      if (!width || !height || !sceneSize) return;
      const ratio = deckFlowBackingScale(window.devicePixelRatio, quality, width, height);
      const key = [width, height, sceneSize, ratio, quality].join("|");
      if (key === previous) return;
      previous = key;
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const layout = {
        width, height,
        cx: sceneBox.offsetLeft + sceneSize / 2,
        cy: sceneBox.offsetTop + sceneBox.offsetHeight / 2,
        scene: sceneSize,
        disc: discBox.offsetWidth / 2,
        riverY: host.clientHeight + rowHeight / 2
      };
      const geometry = [width, height, sceneSize, layout.cx, layout.cy, layout.disc, layout.riverY, quality].join("|");
      if (kept.current?.geometry !== geometry) kept.current = { geometry, state: createDeckFlow(layout, quality) };
      flow.current = { state: kept.current.state, context, frameMs: DECK_FLOW_QUALITY[quality].frameMs, still: !motion };
      drawNow();
    };
    build();
    const observer = new ResizeObserver(build);
    observer.observe(host);
    observer.observe(row);
    // The UI zoom ("界面大小") or another display changes the device pixel ratio
    // but not the card's CSS size: rebuild the backing store for it too.
    let media: MediaQueryList | undefined;
    const onRatio = () => { build(); watchRatio(); };
    const watchRatio = () => {
      media?.removeEventListener("change", onRatio);
      media = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`);
      media?.addEventListener("change", onRatio);
    };
    watchRatio();
    window.addEventListener("resize", build);
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", onRatio);
      window.removeEventListener("resize", build);
      flow.current = null;
    };
  }, [flowOn, visible, quality, motion]);
  useEffect(() => {
    if (!flowOn) { sprites.current = null; return; }
    const make = (size: number) => Object.assign(document.createElement("canvas"), { width: size, height: size });
    sprites.current = buildDeckSprites(make, deckColors(colors), accent, light);
    drawNow();
  }, [colors, accent, light, flowOn]);
  // A new track: the falling stars fade back in instead of bursting.
  useEffect(() => { if (kept.current) restartDeckFlow(kept.current.state); }, [name]);

  // Glow, spark and river.
  const pulseRef = useRef<ReflectionPulse | null>(null);
  useEffect(() => {
    const section = deck.current;
    if (!section || !visible) return;
    // Kept across play/pause, so a pause lets the glow settle instead of dropping.
    const pulse = pulseRef.current ??= new ReflectionPulse();
    const shown = { pulse: -1, spark: -1 };
    const writePulse = (value: number) => {
      const stepped = step(value, PULSE_STEPS);
      if (stepped === shown.pulse) return;
      shown.pulse = stepped;
      section.style.setProperty("--pulse", stepped.toFixed(3));
    };
    const writeSpark = (value: number) => {
      const stepped = step(value, SPARK_STEPS);
      if (stepped === shown.spark || !spark.current) return;
      shown.spark = stepped;
      spark.current.style.opacity = stepped.toFixed(3);
    };
    let frame = 0, timer = 0, last = performance.now(), writtenAt = -Infinity, drawnAt = performance.now();
    const sample = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const frequency = playing ? audioEngine.getFrequencyData() : null;
      return pulse.update(frequency, audioEngine.analysisSampleRate, now / 1000, dt);
    };
    if (lowPerformance) {
      // ECO: glow only, a few times a second; the arm and the river are off.
      const slow = () => {
        const value = sample(performance.now());
        writePulse(value);
        if (playing || value >= .002) timer = window.setTimeout(slow, ECO_INTERVAL_MS);
        else writePulse(0);
      };
      slow();
      return () => clearTimeout(timer);
    }
    // The music the river hears: the beat of a sample is kept until the next river frame.
    let heard: Omit<DeckFlowInput, "spin" | "playing" | "head"> = QUIET;
    let beatHit = false;
    const listen = () => {
      const music = pulse.music;
      heard = playing ? { level: music.level, beat: music.beat, beatHit: music.beatHit, beatStrength: music.beatStrength, high: music.high } : QUIET;
      beatHit ||= heard.beatHit;
    };
    const drawRiver = (now: number) => {
      const control = flow.current, look = sprites.current;
      if (!control || control.still || !look) return true;
      if (now - drawnAt < control.frameMs) return false;
      const dt = (now - drawnAt) / 1000;
      drawnAt = now;
      const sceneSize = control.state.layout.scene;
      const head = playing ? armTip(sceneSize, armAngle.current) : undefined;
      stepDeckFlow(control.state, { ...heard, beatHit, spin: spin.current.rate, playing, head }, dt);
      beatHit = false;
      drawDeckFlow(control.context, control.state, look);
      return deckFlowSettled(control.state);
    };
    // rAF (paused with the window): sampled every WRITE_MS, the river drawn every frameMs; other frames do nothing.
    const tick = (now: number) => {
      let value = pulse.pulse;
      if (now - writtenAt >= WRITE_MS) {
        writtenAt = now;
        value = sample(now);
        listen();
        writePulse(value);
        writeSpark(playing ? .45 + .45 * value : 0);
      }
      const riverSettled = drawRiver(now);
      if (!playing && value < .002 && riverSettled) { writePulse(0); writeSpark(0); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, lowPerformance, visible, flowOn, quality, motion]);

  const title = name || "NO MEDIA";
  return <section ref={deck} className={`cd-deck panel ${playbackState}${flowOn ? " flowing" : ""}`}>
    <div className="cd-deck-head"><span className="eyebrow">OPTICAL DECK</span><b>{playbackState === "playing" ? "SPINNING" : playbackState === "paused" ? "PAUSED" : "STOPPED"}</b></div>
    <div className="cd-stage" ref={stage}>
      <div className="cd-scene" ref={scene}>
      <div className="cd-ticks" />
      <div className="cd-disc" ref={disc}>
        <div className="cd-surface">
          {coverUrl ? <img src={coverUrl} alt="" /> : <div className="cover-fallback"><Disc3 /></div>}
          <span className="disc-ring ring-one" /><span className="disc-ring ring-two" /><span className="disc-hole" />
        </div>
      </div>
      <div className="laser-arm" ref={arm}><i /><b className="laser-spark" ref={spark} /></div>
      </div>
      {flowOn && <canvas className="cd-flow" ref={canvas} aria-hidden="true" style={{ "--flow-gain": gain.toFixed(2) } as CSSProperties} />}
    </div>
    <div className="cd-river" ref={river} aria-hidden="true" />
    <div className="cd-track-name">
      <ScrollingTitle text={title} className="cd-track-title" />
      {name && artist ? <small className="cd-track-artist" title={artist}>{artist}</small> : null}
    </div>
  </section>;
});
