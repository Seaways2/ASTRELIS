import { Blocks, Copy, Minus, PictureInPicture2, Square, X } from "lucide-react";
import { TITLEBAR_CONTROLS } from "../app/appShell";
import { useI18n } from "../i18n";
import type { resolveSkin, Skin } from "../utils/skin";
import type { VstControlState } from "../utils/vstControl";
import { ScrollingTitle } from "./ScrollingTitle";
import { skinCaption } from "./SkinChooser";

export function AppTitlebar({ shell, skin, ears, band, maximized, compactMode, setCompactMode, displayName, vstControl, titlebarGrace, releaseTitlebar, toggleMaximize }: {
  shell: ReturnType<typeof resolveSkin>; skin: Skin; ears: boolean; band: number; maximized: boolean;
  compactMode: boolean; setCompactMode(enabled: boolean): void; displayName?: string; vstControl: VstControlState;
  titlebarGrace: boolean; releaseTitlebar(): void; toggleMaximize(): void;
}) {
  const { t } = useI18n();
  const { vstControlLocked, vstControlPending, vstControlNativeRequired, vstControlActive, vstControlLabel, vstControlDetail } = vstControl;
  return <header className="titlebar"
    onDoubleClick={event => { if (titlebarGrace && !(event.target as Element).closest(TITLEBAR_CONTROLS)) { releaseTitlebar(); toggleMaximize(); } }}>
    <div className="brand">
      <div className="brand-lockup" role="img" aria-label="ASTRELIS" />
    </div>
    <div className="now-status"><i /><div className="now-status-copy"><span>{shell ? skinCaption(skin.themeFamily) : "NOW PLAYING"}</span>{compactMode ? <ScrollingTitle text={displayName || t("common.waitingAudio")} /> : <b>{displayName || t("common.waitingAudio")}</b>}</div>
      {ears && !band && !maximized && <div className="skin-ears" aria-hidden="true"><i/><i/></div>}
    </div>
    <div
      className={`titlebar-vst-mode ${vstControlActive ? "active" : ""} ${vstControlPending ? "pending" : ""} ${vstControlLocked ? "locked" : ""} ${vstControlNativeRequired ? "native-required" : ""}`}
      title={vstControlDetail}
      role="status"
      aria-live="polite"
      aria-label={vstControlDetail}
    ><Blocks /><span>{vstControlLabel}</span><i /></div>
    <div className="window-actions">
      <button className={`compact-toggle ${compactMode ? "active" : ""}`} title={t(compactMode ? "common.exitCompactMode" : "common.compactMode")} onDoubleClick={(e) => e.stopPropagation()} onClick={() => {
        const enabled = !compactMode;
        setCompactMode(enabled);
        window.desktop?.setCompact(enabled);
      }}><PictureInPicture2 /></button>
      <button className="window-minimize" title={t("common.minimize")} onDoubleClick={(e) => e.stopPropagation()} onClick={() => window.desktop?.minimize()}><Minus /></button>
      <button className="window-maximize" title={t(maximized ? "common.restore" : "common.maximize")} onDoubleClick={(e) => e.stopPropagation()} onClick={toggleMaximize}>{maximized ? <Copy /> : <Square />}</button>
      <button title={t("common.close")} className="close" onDoubleClick={(e) => e.stopPropagation()} onClick={() => window.desktop?.close()}><X /></button>
    </div>
  </header>;
}
