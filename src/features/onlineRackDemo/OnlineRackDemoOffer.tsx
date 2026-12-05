/**
 * ONLINE-RACK-DEMO (online music in the rack; see electron/online/rackDemo/README.md).
 *
 * Shown inside the VST notice ("online music uses web direct") when the
 * current online entry could go into the rack: a line saying so and one
 * button. "Enable" switches the demo on (and asks for native output when it
 * is off, which opens the output page like the VST button does); "Send to
 * rack" retries an entry that fell back. While playing, the entry is
 * prepared at once and switches to the rack from where it is; while paused,
 * Play prepares it.
 */
import { useI18n } from "../../i18n";
import { usePlayerStore } from "../../stores/playerStore";
import { onlineRackDemoOffer, retryOnlineRackDemo } from "./onlineRackDemo";

export function OnlineRackDemoOffer({ onPrepare, onDone }: {
  /** Prepares the current entry now (App's prepareCurrentEntry). */
  onPrepare: () => void;
  /** Replaces the notice: "" closes it. */
  onDone: (notice: string) => void;
}) {
  const { t } = useI18n();
  const track = usePlayerStore(state => state.tracks[state.currentIndex]);
  const settings = usePlayerStore(state => state.uiSettings);
  const preparingTrackId = usePlayerStore(state => state.onlineRackDemoPreparing?.trackId);
  const offer = onlineRackDemoOffer(track, settings, preparingTrackId);
  if (!offer) return null;
  if (offer === "preparing") return <em className="online-rack-demo-offer">{t("onlineRackDemo.offerPreparing")}</em>;
  const run = () => {
    const state = usePlayerStore.getState();
    const live = state.tracks[state.currentIndex];
    if (!live || live.id !== track?.id) { onDone(""); return; }
    retryOnlineRackDemo(live.id);
    if (!state.uiSettings.onlineRackDemo) state.setUiSetting("onlineRackDemo", true);
    // Native output off: the output page opens with its guide; once it is on,
    // App prepares the playing entry (its effect on these settings).
    if (!state.requestNativeOutputForVst()) { onDone(t("onlineRackDemo.offerNeedsNative")); return; }
    if (state.playing) { onPrepare(); onDone(""); }
    else onDone(t("onlineRackDemo.offerArmed"));
  };
  return <em className="online-rack-demo-offer">
    {t(offer === "enable" ? "onlineRackDemo.offerText" : "onlineRackDemo.retryText")}
    <button type="button" className="online-rack-demo-offer-button" onClick={run}>
      {t(offer === "enable" ? "onlineRackDemo.enable" : "onlineRackDemo.retry")}
    </button>
  </em>;
}
