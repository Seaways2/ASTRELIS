import { useEffect, useState } from "react";
import { audioEngine } from "../audio/AudioEngine";
import { LIVE_OUTPUT_DEFAULT_PORT } from "../live/liveConstants";

// The player's side of live output (LIVE-OUTPUT-PLAN.md 4.4): main's state,
// the scene for the OBS pages, and the analysis feed while a page is connected.

/** While playing, read and send the analysis this often: a timer, not rAF, so a minimized or tray window keeps feeding OBS. */
export const LIVE_FRAME_MS = 16;
/** Paused or stopped the scene eases to rest on its own; a slow feed is enough. */
export const LIVE_IDLE_FRAME_MS = 100;

const offline: LiveOutputState = { enabled: false, port: LIVE_OUTPUT_DEFAULT_PORT, listening: false, clients: 0 };

/** Whether main is serving the OBS pages and how many are connected (the switch is in the settings). */
export function useLiveOutputState(): LiveOutputState {
  const [state, setState] = useState<LiveOutputState>(offline);
  useEffect(() => {
    const api = window.desktop?.liveOutput;
    if (!api) return;
    let alive = true;
    let heard = false;
    const off = api.onState(next => { heard = true; setState(next); });
    void api.state().then(next => { if (alive && next && !heard) setState(next); }).catch(() => undefined);
    return () => { alive = false; off(); };
  }, []);
  return state;
}

/**
 * Sends the scene (encodeLiveScene text, "" for none) whenever it changes while
 * main listens, and the analysis frames while a page is connected. Nothing is
 * sent with live output off. Only new frames go out (the native host gives one
 * about every 50 ms, a web source up to one per 16 ms).
 */
export function useLiveOutputFeed(state: LiveOutputState, scene: string, tubes: boolean, playing: boolean) {
  useEffect(() => {
    if (state.listening && scene) window.desktop?.liveOutput?.pushScene(scene);
  }, [state.listening, scene]);

  const sending = state.listening && state.clients > 0;
  useEffect(() => {
    const api = window.desktop?.liveOutput;
    if (!sending || !api) return;
    let lastId = Number.NaN;
    const timer = window.setInterval(() => {
      // Read the bins first: AudioEngine analyses on demand, and that moves frameId on.
      const frequency = audioEngine.getFrequencyData();
      const frameId = audioEngine.frameId();
      if (frameId === lastId) return;
      lastId = frameId;
      api.pushFrame({ frequency: frequency.slice(), frameId, meters: audioEngine.meters(tubes) });
    }, playing ? LIVE_FRAME_MS : LIVE_IDLE_FRAME_MS);
    return () => window.clearInterval(timer);
  }, [sending, tubes, playing]);
}
