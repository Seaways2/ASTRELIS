/**
 * ONLINE-RACK-DEMO (online music in the rack; see electron/online/rackDemo/README.md).
 *
 * Progress while an online entry is downloaded and decoded for the rack. It
 * stays as long as that takes (no auto-dismiss, no "operation failed" title)
 * and goes when the entry is ready, falls back or is given up. "Cancel" gives
 * the preparation up: main stops the download and the decode.
 */
import { LoaderCircle, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { usePlayerStore } from "../../stores/playerStore";
import { ONLINE_RACK_DEMO_PREPARING } from "./onlineRackDemo";
import "./OnlineRackDemoToast.css";

export function OnlineRackDemoToast() {
  const { t } = useI18n();
  const preparing = usePlayerStore(state => state.onlineRackDemoPreparing);
  if (!preparing) return null;
  const cancel = () => {
    const state = usePlayerStore.getState();
    // Play on the current entry is waiting for it: stop that Play. Otherwise
    // the song that is still audible keeps playing and only the choice goes.
    if (state.tracks[state.currentIndex]?.id === preparing.trackId) state.setPlaying(false);
    else state.cancelPendingPlay();
    usePlayerStore.setState(live => live.onlineRackDemoPreparing?.request === preparing.request ? { onlineRackDemoPreparing: null } : {});
  };
  return <div className="online-rack-demo-toast" role="status" aria-live="polite">
    <LoaderCircle className="spinning" />
    <div><b>{t(ONLINE_RACK_DEMO_PREPARING)}</b><span>{preparing.name}</span></div>
    <button title={t("onlineRackDemo.cancel")} onClick={cancel}><X /></button>
  </div>;
}
