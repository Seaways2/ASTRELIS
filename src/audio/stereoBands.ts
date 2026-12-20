import type { StereoBandLevels } from "../types/audio";

/** Three bands in linear RMS, before any display gain. Hann FFT avoids
 * turning window-edge discontinuities into treble flashes. */
export function channelBands(samples: ArrayLike<number>, sampleRate: number): [number, number, number] {
  let n = 1;
  while (n * 2 <= Math.min(samples.length, 4096)) n *= 2;
  if (n < 32 || !Number.isFinite(sampleRate) || sampleRate < 1000) return [0,0,0];
  const re = new Float64Array(n), im = new Float64Array(n);
  // Only very short, high-rate snapshots have no FFT bin below 250 Hz.
  let localMean = 0;
  if (sampleRate/n >= 250) {
    for (let i=samples.length-n;i<samples.length;i++) {
      const x=samples[i];
      if (Number.isFinite(x)) localMean+=Math.max(-4, Math.min(4,x))/n;
    }
  }
  let windowPower = 0;
  for (let i=0;i<n;i++) {
    const w = .5 - .5 * Math.cos(2*Math.PI*i/(n-1));
    const x = samples[samples.length-n+i];
    re[i] = ((Number.isFinite(x) ? Math.max(-4,Math.min(4,x)) : 0)-localMean)*w;
    windowPower += w*w;
  }
  for (let i=1,j=0;i<n;i++) {
    let bit=n>>1;
    for (;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j) [re[i],re[j]]=[re[j],re[i]];
  }
  for(let len=2;len<=n;len*=2) {
    const angle=-2*Math.PI/len, cr=Math.cos(angle),ci=Math.sin(angle);
    for(let start=0;start<n;start+=len) {
      let wr=1,wi=0;
      for(let j=0;j<len/2;j++) {
        const a=start+j,b=a+len/2;
        const tr=re[b]*wr-im[b]*wi,ti=re[b]*wi+im[b]*wr;
        re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
        const next=wr*cr-wi*ci;wi=wr*ci+wi*cr;wr=next;
      }
    }
  }
  const powers=[localMean*localMean,0,0];
  for(let i=1;i<n/2;i++) {
    const hz=i*sampleRate/n;
    if(hz<20||hz>=Math.min(16000,sampleRate/2)) continue;
    const band=hz<250?0:hz<4000?1:2;
    powers[band]+=(re[i]*re[i]+im[i]*im[i])*2/(n*windowPower);
  }
  return powers.map(v=>Math.sqrt(Math.max(0,v))) as [number,number,number];
}
export function stereoBands(left: ArrayLike<number>, right: ArrayLike<number>, sampleRate: number): StereoBandLevels {
  return {left:channelBands(left,sampleRate),right:channelBands(right,sampleRate)};
}
export function readNativeBands(left: unknown, right: unknown): StereoBandLevels | undefined {
  const valid=(v:unknown):v is number[]=>Array.isArray(v)&&v.length===3&&v.every(x=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=4);
  return valid(left)&&valid(right)?{left:[...left] as [number,number,number],right:[...right] as [number,number,number]}:undefined;
}
