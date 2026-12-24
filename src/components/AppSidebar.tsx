import type { RefObject } from "react";
import { Film, Import } from "lucide-react";
import { nav, type ShellState } from "../app/appShell";
import { useI18n } from "../i18n";
import { usePlayerStore } from "../stores/playerStore";
import type { PageId } from "../types/audio";
import type { resolveSkin, Skin } from "../utils/skin";
import { isVideoTrack } from "../utils/videoTrack";
import { CafeSilhouette } from "./CafeSilhouette";
import { LambFigure } from "./LambFigure";

export function AppSidebar({ state, shell, skin, artReady, fileRef, importFiles, lastVideoId, closeQueue, setChannelStripOpen, setVideoLanding }: {
  state: ShellState; shell: ReturnType<typeof resolveSkin>; skin: Skin; artReady: boolean;
  fileRef: RefObject<HTMLInputElement>; importFiles(files: File[]): Promise<void>; lastVideoId?: string;
  closeQueue(): void; setChannelStripOpen(open: boolean): void; setVideoLanding(shown: boolean): void;
}) {
  const { t } = useI18n();
  return <aside className="sidebar">
    <nav>{nav.map(([Icon, id, key]) => <button className={state.activePage === id ? "active" : ""} onClick={() => {
      if (id === "plugins" && !state.requestNativeOutputForVst()) return;
      state.setActivePage(id as PageId);
    }} key={id} title={t(key)} aria-current={state.activePage === id ? "page" : undefined}><Icon /><span>{t(key)}</span></button>)}</nav>
    {shell && artReady && <div aria-hidden="true" className="skin-figure">
      {skin.themeFamily === "pawCafe" ? <><span className="cafe-crate" /><CafeSilhouette /></>
        : skin.themeFamily === "lamb" ? <LambFigure /> : <i />}
    </div>}
    <div className="sidebar-bottom">
      <button className="import-button resume-video-button" title={t("video.title")} onClick={() => {
        state.switchQueue("video");
        const tracks = usePlayerStore.getState().tracks;
        const previous = tracks.findIndex(track => track.id === lastVideoId && isVideoTrack(track));
        const index = previous >= 0 ? previous : tracks.findIndex(isVideoTrack);
        closeQueue(); setChannelStripOpen(false); state.setActivePage("nowPlaying");
        if (index >= 0) { setVideoLanding(false); void state.playTrack(index); }
        else { state.setPlaying(false); state.setCurrentIndex(-1); state.setTiming(0, 0); setVideoLanding(true); }
      }}><Film /> {t("video.title")}</button>
      <button className="import-button file-import-button" onClick={() => fileRef.current?.click()}><Import /> {t("common.importFiles")}</button>
      <input ref={fileRef} type="file" multiple accept="audio/*,video/*,.mp4,.mkv,.mov,.m4v,.webm,.avi,.ts,.m2ts,.mpg,.mpeg,.wmv,.asf,.flv,.ogv,.3gp,.3g2,.f4v,.vob,.mxf,.rm,.rmvb,.mts,.m2t,.m1v,.m2v,.divx,.mpe,.m2p,.qt,.tp,.trp,.vro,.mpv,.flac,.m4a,.ape,.dsf,.aiff,.aif,.opus,.wma,.dts,.ac3,.eac3,.wv,.tta" hidden onChange={(event) => { void importFiles(Array.from(event.target.files || [])); event.target.value = ""; }} />
    </div>
  </aside>;
}
