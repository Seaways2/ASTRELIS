import { useEffect, useRef } from "react";
import type { ShellState } from "../app/appShell";
import { audioEngine } from "../audio/AudioEngine";
import { usePlayerStore } from "../stores/playerStore";

/** The online page starting or stopping: it takes the sound, the analysis and the audio route from the local source. */
export function useOnlineRoute({ state, stopLocalSourceForOnline, setDeviceError }: {
  state: ShellState; stopLocalSourceForOnline(): Promise<void>; setDeviceError(message: string): void;
}) {
  const previousOnlinePlaying = useRef(Boolean(state.onlineMedia?.playing));
  const webDirectRouteGeneration = useRef(0);
  const webDirectRouteSession = useRef("");
  useEffect(() => {
    const onlinePlayingNow = Boolean(state.onlineMedia?.playing);
    if (onlinePlayingNow && !previousOnlinePlaying.current) {
      // YouTube owns playback as soon as it starts. Stop both possible local
      // backends; pausing only the HTMLAudioElement leaves the JUCE/VST path live.
      void stopLocalSourceForOnline().catch(error => {
        setDeviceError(error instanceof Error ? error.message : "本地声源停止失败");
      });
  
      audioEngine.useOnlineAnalysis();
    } else if (!onlinePlayingNow && previousOnlinePlaying.current && state.playing) {
      audioEngine.useLocalAnalysis();
    } else if (!onlinePlayingNow && previousOnlinePlaying.current) {
      audioEngine.clearOnlineAnalysis();
    }
    previousOnlinePlaying.current = onlinePlayingNow;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list names the changes that should re-run this; it reads the latest store state when it runs, and depending on the whole store would re-run it on every update
  }, [state.onlineMedia?.playing, stopLocalSourceForOnline]);

  useEffect(() => {
    const shouldOwnDirectRoute = Boolean(state.onlineMedia?.playing);
    if (shouldOwnDirectRoute && !webDirectRouteSession.current) {
      const generation = ++webDirectRouteGeneration.current;
      const sessionId = `web-direct:${generation}`;
      void stopLocalSourceForOnline().then(() => {
        if (generation !== webDirectRouteGeneration.current
          || !usePlayerStore.getState().onlineMedia?.playing) return;
        webDirectRouteSession.current = sessionId;
        void window.desktop?.audioRoute.claim("web-direct", sessionId);
      }).catch(error => setDeviceError(error instanceof Error ? error.message : "Web Direct 路由切换失败"));
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a generation counter, not a DOM node: cleanup must bump its latest value
      return () => { webDirectRouteGeneration.current++; };
    }
    if (!shouldOwnDirectRoute && webDirectRouteSession.current) {
      const sessionId = webDirectRouteSession.current;
      webDirectRouteSession.current = "";
      void window.desktop?.audioRoute.release("web-direct", sessionId);
    }
  }, [state.onlineMedia?.playing, stopLocalSourceForOnline, setDeviceError]);
}
