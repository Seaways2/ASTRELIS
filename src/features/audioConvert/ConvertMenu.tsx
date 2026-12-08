/**
 * The playlist row's right-click menu: "Convert to" and the formats. Picking
 * one asks main for the output folder and queues the file (ConvertToast shows
 * the progress). Styled as the library's menu (folder-protection-menu).
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FileAudio } from "lucide-react";
import { useI18n } from "../../i18n";
import type { Track } from "../../types/audio";
import { CONVERT_MENU_FORMATS, sameFormat, startConversion } from "./audioConvert";
import "./AudioConvert.css";

export interface ConvertMenuAnchor { x: number; y: number; track: Track & { sourcePath: string } }

/** Keeps the menu (232 × about 350 px) inside the window. */
export const convertMenuAnchor = (x: number, y: number, track: Track & { sourcePath: string }): ConvertMenuAnchor => ({
  track,
  x: Math.max(8, Math.min(x, window.innerWidth - 240)),
  y: Math.max(8, Math.min(y, window.innerHeight - 364))
});

export function ConvertMenu({ anchor, onClose }: { anchor: ConvertMenuAnchor; onClose: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("click", onClose);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("keydown", key);
    // The playlist scrolls inside .page-content; a moved row leaves the menu behind.
    document.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("keydown", key);
      document.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);
  return createPortal(<div className="folder-protection-menu convert-menu" role="menu" aria-label={t("convert.menuTitle")}
    style={{ left: anchor.x, top: anchor.y }} onContextMenu={event => event.preventDefault()}>
    <span className="convert-menu-title"><FileAudio />{t("convert.menuTitle")}</span>
    {CONVERT_MENU_FORMATS.map((format, index) => {
      const same = sameFormat(anchor.track, format);
      return <button key={format} role="menuitem" autoFocus={index === 0 && !same} disabled={same} title={same ? t("convert.sameFormat") : undefined}
        onClick={() => { onClose(); void startConversion(anchor.track, format); }}>{t(`convert.format.${format}`)}</button>;
    })}
    <small className="convert-menu-hint">{t("convert.hint")}</small>
  </div>, document.querySelector(".app-shell") || document.body);
}
