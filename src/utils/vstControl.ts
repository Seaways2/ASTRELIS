type Translate = (key: string) => string;

/** What the titlebar and the channel strip say about the VST rack for the current source. */
export function vstControlState({ state, videoActive, videoRackEnabled, videoDirect, hdmiDirect, onlineDirectSource, lowPerformanceMode, nativeVstEnabled, t }: {
  state: { uiSettings: { nativeOutputEnabled: boolean } };
  videoActive: boolean; videoRackEnabled: boolean; videoDirect: boolean; hdmiDirect: boolean; onlineDirectSource: boolean;
  lowPerformanceMode: boolean; nativeVstEnabled: boolean; t: Translate;
}) {
  const vstControlLocked = videoActive || lowPerformanceMode || onlineDirectSource || hdmiDirect;
  const vstControlPending = false;
  const vstControlRequested = onlineDirectSource ? false : nativeVstEnabled;
  const vstControlNativeRequired = Boolean(!onlineDirectSource && vstControlRequested && !state.uiSettings.nativeOutputEnabled);
  const vstControlActive = Boolean((videoActive && videoRackEnabled && !videoDirect) || (!videoActive && !hdmiDirect && !onlineDirectSource && vstControlRequested && state.uiSettings.nativeOutputEnabled));
  const vstControlLabel = videoActive ? (videoRackEnabled && !videoDirect ? "VIDEO · VST" : "VIDEO · VST BYPASS") : hdmiDirect ? "HDMI · DIRECT" : onlineDirectSource
    ? "ONLINE · WEB DIRECT"
    : vstControlLocked
      ? "VST · ECO LOCKED"
    : vstControlNativeRequired
      ? "VST · NATIVE OFF"
      : `VST · LOCAL ${vstControlActive ? "ON" : "OFF"}`;
  const vstControlDetail = videoActive && videoRackEnabled && !videoDirect ? t("video.rackHint") : hdmiDirect ? t("device.hdmiHint") : onlineDirectSource
    ? t("vst.onlineWebDirect")
    : vstControlLocked
      ? t("vst.lowPerformanceNotice")
    : vstControlNativeRequired
      ? t("vst.nativeOutputRequiredChannelHint")
      : `${t("vst.localPlayback")} · ${t(vstControlActive ? "vst.processingOn" : "vst.processingOff")}`;
  return { vstControlLocked, vstControlPending, vstControlNativeRequired, vstControlActive, vstControlLabel, vstControlDetail };
}
export type VstControlState = ReturnType<typeof vstControlState>;
