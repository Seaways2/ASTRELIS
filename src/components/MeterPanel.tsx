import { useEffect, useRef, useState, type CSSProperties } from "react";
import { audioEngine } from "../audio/AudioEngine";
import type { MeterSnapshot } from "../types/audio";
import { useI18n } from "../i18n";
import { amplitudeToMeterPosition, dbToMeterPosition, formatFaderScaleTick, METER_DB_TICKS } from "../utils/meterScale";
import { CdDeck } from "./CdDeck";
import { usePlayerStore } from "../stores/playerStore";
import { useOutputFormat } from "../stores/outputFormatStore";
import { clipLit, PEAK_HOLD_EMPTY, peakHoldActive, stepPeakHold, type PeakHold } from "../utils/meterPeakHold";

const empty: MeterSnapshot = { left: 0, right: 0, peak: 0, rms: 0, low: 0, mid: 0, high: 0, sampleRate: 0 };
const db = (value: number) => value > 0 ? `${(20 * Math.log10(value)).toFixed(1)} dB` : "−∞ dB";

export function MeterPanel({ format, device, coverUrl, name, artist, playbackState, lowPerformance = false, visible = true, duration = 0, online = false }: { format: string; device: string; coverUrl?: string; name: string; artist?: string; playbackState: "playing" | "paused" | "stopped"; lowPerformance?: boolean; visible?: boolean; duration?: number; online?: boolean }) {
  const { t } = useI18n();
  const [meter, setMeter] = useState(empty);
  const displayed = useRef(empty);
  // Peak hold marks are written straight to the meter tracks (CSS variables), so
  // they add no React render to the 50 ms meter tick.
  const tracks = useRef<Record<"left" | "right", HTMLDivElement | null>>({ left: null, right: null });
  const holds = useRef<Record<"left" | "right", PeakHold>>({ left: PEAK_HOLD_EMPTY, right: PEAK_HOLD_EMPTY });
  const outputFormat = useOutputFormat(store => store.format);
  useEffect(() => {
    const detach = audioEngine.on("analysisratechange", () => {
      const sampleRate = audioEngine.analysisSampleRate;
      if (displayed.current.sampleRate === sampleRate) return;
      displayed.current = { ...displayed.current, sampleRate };
      setMeter(displayed.current);
    });
    return () => { detach(); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    let timer = 0;
    const tick = () => {
      const previous = displayed.current;
      const snapshot = audioEngine.meters();
      const target = playbackState === "playing" ? snapshot : { ...empty, sampleRate: snapshot.sampleRate };
      const follow = (key: keyof Pick<MeterSnapshot, "left" | "right" | "peak" | "rms" | "low" | "mid" | "high">) => {
        const speed = target[key] >= previous[key] ? .82 : .22;
        const value = previous[key] + (target[key] - previous[key]) * speed;
        return value < .0005 ? 0 : value;
      };
      const next = {
        left: follow("left"), right: follow("right"), peak: follow("peak"), rms: follow("rms"),
        low: follow("low"), mid: follow("mid"), high: follow("high"), sampleRate: target.sampleRate
      };
      if ((Object.keys(next) as Array<keyof typeof next>).some(key => next[key] !== previous[key])) {
        displayed.current = next;
        setMeter(next);
      }
      const now = performance.now();
      const holdMs = usePlayerStore.getState().visualSettings.peakHoldMs;
      let holding = false;
      for (const side of ["left", "right"] as const) {
        const hold = stepPeakHold(holds.current[side], amplitudeToMeterPosition(next[side]), now, holdMs);
        holds.current[side] = hold;
        holding ||= peakHoldActive(hold, now);
        const track = tracks.current[side];
        if (!track) continue;
        const position = `${hold.position.toFixed(2)}%`;
        if (track.style.getPropertyValue("--meter-hold") !== position) track.style.setProperty("--meter-hold", position);
        const clip = String(clipLit(hold, now));
        if (track.dataset.clip !== clip) track.dataset.clip = clip;
      }
      if (holding || playbackState === "playing" || next.peak > 0 || next.rms > 0 || next.left > 0 || next.right > 0 || next.low > 0 || next.mid > 0 || next.high > 0)
        timer = window.setTimeout(tick, lowPerformance ? 240 : 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, [lowPerformance, playbackState, visible]);

  return <aside className="meters">
    <CdDeck coverUrl={coverUrl} name={name} artist={artist} playbackState={playbackState} lowPerformance={lowPerformance} visible={visible} duration={duration} online={online} />
    <section className="panel meter-card">
      <div className="eyebrow">{t("meter.channelMonitor")}</div>
      {(["left", "right"] as const).map((side) => <div className="channel" key={side}>
        <span>{side === "left" ? "L" : "R"}</span>
        <div className="meter-track" ref={node => { tracks.current[side] = node; }} style={{ "--meter-level": `${amplitudeToMeterPosition(meter[side])}%` } as CSSProperties}><i /><span className="meter-hold" aria-hidden="true" /></div>
        <b>{db(meter[side])}</b>
      </div>)}
      <div className="scale">{[...METER_DB_TICKS].reverse().map(tick => <span key={tick} style={{ "--at": dbToMeterPosition(tick) / 100 } as CSSProperties}>{formatFaderScaleTick(tick)}</span>)}</div>
    </section>
    <section className="panel energy-panel">
      <div className="panel-head"><span className="eyebrow">{t("meter.signalEnergy")}</span><span>{t("meter.live")}</span></div>
      <div className="energy-grid">
        {[[t("meter.low"), meter.low], [t("meter.mid"), meter.mid], [t("meter.high"), meter.high]].map(([label, value]) =>
          <div className="energy" key={label as string}><div className="energy-ring" style={{ "--level": `${(value as number) * 360}deg` } as React.CSSProperties}><span>{Math.round((value as number) * 100)}</span></div><small>{label as string}</small></div>
        )}
      </div>
    </section>
    <section className="panel readouts">
      <div><span>{t("meter.peak")}</span><b>{db(meter.peak)}</b></div>
      <div><span>{t("meter.rms")}</span><b>{db(meter.rms)}</b></div>
    </section>
    <section className="panel data-panel">
      <div className="eyebrow">{t("meter.streamData")}</div>
      <dl>
        <div><dt>{t("meter.format")}</dt><dd>{format || "—"}</dd></div>
        {/* With native output the panel shows what the device plays (marked "output"); the
            web backend has no fixed bit depth (it decodes to float), so that row is hidden. */}
        {outputFormat?.sampleRate
          ? <div className="data-output"><dt>{t("meter.sampleRate")} <em>{t("meter.outputTag")}</em></dt><dd>{`${outputFormat.sampleRate / 1000} kHz`}</dd></div>
          : <div><dt>{t("meter.sampleRate")}</dt><dd>{meter.sampleRate ? `${meter.sampleRate / 1000} kHz` : "—"}</dd></div>}
        {outputFormat?.bitDepth ? <div className="data-output"><dt>{t("meter.bitDepth")} <em>{t("meter.outputTag")}</em></dt><dd>{`${outputFormat.bitDepth}-bit`}</dd></div> : null}
        <div><dt>{t("meter.output")}</dt><dd title={device}>{device}</dd></div>
      </dl>
    </section>
  </aside>;
}
