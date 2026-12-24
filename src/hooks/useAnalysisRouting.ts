import { useEffect } from "react";
import type { ShellState } from "../app/appShell";
import { ANALYSIS_FFT_SIZE, LOW_PERFORMANCE_FFT_SIZE, audioEngine } from "../audio/AudioEngine";

/** Fade length and analysis settings for every source, and the online page's analysis frames. */
export function useAnalysisRouting({ state, lowPerformanceMode, streamOnlineSource, nativePlayback, analysisNeeded }: {
  state: ShellState; lowPerformanceMode: boolean; streamOnlineSource: boolean; nativePlayback: boolean; analysisNeeded: boolean;
}) {
  useEffect(() => {
    const fadeMs = lowPerformanceMode || streamOnlineSource ? 0 : state.fadeMs;
    audioEngine.setFade(fadeMs);
    if (nativePlayback)
      void window.desktop?.nativeAudio.command({ type: "fade", durationMs: fadeMs });
  }, [lowPerformanceMode, state.fadeMs, streamOnlineSource, nativePlayback]);
  useEffect(() => {
    audioEngine.setAnalysisDemand(analysisNeeded);
    const fftSize = lowPerformanceMode ? LOW_PERFORMANCE_FFT_SIZE : ANALYSIS_FFT_SIZE;
    audioEngine.setAnalysisConfig(fftSize, lowPerformanceMode ? .58 : state.visualSettings.smoothing);
    window.desktop?.browser.setAnalysisConfig({
      enabled: analysisNeeded,
      fftSize,
      sampleRate: audioEngine.analysisSampleRate
    });
  }, [analysisNeeded, lowPerformanceMode, state.visualSettings.smoothing]);

  useEffect(() => {
    const removeFrame = window.desktop?.browser.onAnalysis(frame => audioEngine.setOnlineAnalysis(frame));
    const removeReset = window.desktop?.browser.onAnalysisReset(() => audioEngine.clearOnlineAnalysis());
    return () => { removeFrame?.(); removeReset?.(); };
  }, []);
}
