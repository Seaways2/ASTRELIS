import { useEffect, useMemo, useState } from "react";
import { VisualizerCanvas } from "../visualizers/VisualizerCanvas";
import { LiveAudioSource } from "./liveAudio";
import { decodeLiveScene, type LiveScene } from "./liveScene";
import { connectLiveStream, liveStreamUrl } from "./liveStream";

// The OBS visualizer page (/live/visualizer): only the visualizer, on a
// transparent page, with no buttons, hover or pointer effects. It draws the
// player's current mode and settings with the analysis the player streams;
// while it is connected the player stops drawing its own.

const audio = new LiveAudioSource();

export default function LiveVisualizer() {
  const [scene, setScene] = useState<LiveScene>();
  const [online, setOnline] = useState(false);
  // The player turns these off itself when they fail; here the page does it.
  const [enhancedFailed, setEnhancedFailed] = useState(false);
  const [liquidFailed, setLiquidFailed] = useState(false);

  useEffect(() => connectLiveStream(liveStreamUrl(window.location, "visualizer"), {
    events: {
      scene: data => {
        const next = decodeLiveScene(data);
        if (next) setScene(next);
      },
      audio: data => { audio.receive(data); }
    },
    connected: open => {
      if (!open) audio.silence();
      setOnline(open);
    }
  }), []);

  const aurora = useMemo(() => scene?.aurora && liquidFailed && scene.aurora.liquid ? { ...scene.aurora, liquid: false } : scene?.aurora,
    [scene?.aurora, liquidFailed]);
  if (!scene) return null;
  const enhanced = !enhancedFailed;
  return <VisualizerCanvas
    key={`${scene.mode}-${aurora?.liquid ? "liquid" : "standard"}`}
    mode={scene.mode}
    accent={scene.accent}
    sourceKey={scene.sourceKey}
    stopped={scene.stopped}
    studio={enhanced ? scene.studio : undefined}
    gpuStars={enhanced && scene.gpuStars}
    starDepth={enhanced && scene.gpuStars ? scene.starDepth : undefined}
    onBackendFailure={() => setEnhancedFailed(true)}
    aurora={aurora}
    onFallback={mode => { if (mode === "mirror") setLiquidFailed(true); }}
    settings={scene.settings}
    glowStrength={scene.glowStrength}
    // Without the player the scene eases to rest like a paused one.
    playbackActive={online && scene.playbackActive}
    playing={online && scene.playing}
    calm={scene.calm}
    budget={scene.budget}
    interactive={false}
    ink={false}
    audioSource={audio} />;
}
