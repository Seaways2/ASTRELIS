import type { StereoBandLevels } from "../../types/audio";

export const TUBE_BANDS = [0,1,2,2,1,0] as const;
export class TubeDrive {
  readonly levels = new Float32Array(6);
  private envelope = new Float32Array(6);
  private average = new Float32Array(6);
  private warmth = 0;
  resetSource() { this.average.fill(0); }
  advance(bands: StereoBandLevels | undefined, playing: boolean, stopped: boolean, dt: number, sensitivity=1, smoothing=.76) {
    dt = Math.min(.1, Math.max(0,dt));
    this.warmth += ((stopped?0:1)-this.warmth)*(1-Math.exp(-dt/(stopped?1.15:.8)));
    for(let i=0;i<6;i++) {
      const v=bands?.[i<3?"left":"right"][TUBE_BANDS[i]] ?? 0;
      const rms=Number.isFinite(v)?Math.max(0,Math.min(2,v)):0;
      const active=playing && !stopped && rms>.0005;
      const old=this.average[i];
      this.average[i]+=(rms-old)*(1-Math.exp(-dt/1.8));
      const transient=old>.001?Math.min(1,Math.max(0,(rms-old)/(old+.03))):0;
      // Bounded gain leaves a continuous chorus below saturation. No auto-gain
      // can lift silence or an individual channel's background noise.
      const gain=Math.min(1.7,Math.max(.65,.07/(old+.035)));
      const target=active?Math.min(.88,Math.sqrt(rms*gain*sensitivity)*1.1+transient*.23):0;
      const band=TUBE_BANDS[i], release=[.38,.22,.11][band];
      const time=(target>this.envelope[i]?[.035,.05,.022][band]:release)*(.43+.75*smoothing);
      this.envelope[i]+=(target-this.envelope[i])*(1-Math.exp(-dt/time));
      this.levels[i]=this.warmth*(.025+this.envelope[i]*.975);
    }
    return this.levels;
  }
}
