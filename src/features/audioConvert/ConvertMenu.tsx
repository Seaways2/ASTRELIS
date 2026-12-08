/**
 * The playlist's "Convert to" menu, for the right-clicked row or the selected
 * rows. Picking a format asks main for one output folder and queues every
 * track not already in that format (ConvertToast shows the progress). Styled
 * as the library's menu (folder-protection-menu).
 */
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FileAudio } from "lucide-react";
import { useI18n } from "../../i18n";
import { CONVERT_MENU_FORMATS, closeConvertMenu, convertPlan, startConversion, useConvertMenu, useConvertStore, type ConvertMenuAnchor, type ConvertibleTrack } from "./audioConvert";
import "./AudioConvert.css";

/** Keeps the menu (232 × at most about 400 px) inside the window. */
export const convertMenuAnchor = (x: number, y: number, tracks: ConvertibleTrack[], skipped = 0): ConvertMenuAnchor => ({
  tracks,
  skipped,
  x: Math.max(8, Math.min(x, window.innerWidth - 240)),
  y: Math.max(8, Math.min(y, window.innerHeight - (tracks.length > 1 || skipped ? 404 : 364)))
});

export function ConvertMenu() {
  const { t } = useI18n();
  const anchor = useConvertMenu(store => store.anchor);
  const starting = useConvertStore(store => Boolean(store.starting));
  useEffect(() => {
    if (!anchor) return;
    const onClose = () => closeConvertMenu();
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } };
    window.addEventListener("click", onClose);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("keydown", key, true);
    // The playlist scrolls inside .page-content; a moved row leaves the menu behind.
    document.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("scroll", onClose, true);
    };
  }, [anchor]);
  // A closed menu goes away with the page (and the playlist) it was opened on.
  useEffect(() => closeConvertMenu, []);
  if (!anchor) return null;
  const many = anchor.tracks.length > 1;
  const plans = CONVERT_MENU_FORMATS.map(format => ({ format, ...convertPlan(anchor.tracks, format) }));
  const first = plans.findIndex(plan => plan.convert.length > 0);
  return createPortal(<div className="folder-protection-menu convert-menu" role="menu" aria-label={t("convert.menuTitle")}
    style={{ left: anchor.x, top: anchor.y }} onContextMenu={event => event.preventDefault()}>
    <span className="convert-menu-title"><FileAudio />{many ? t("convert.menuTitleMany", { count: anchor.tracks.length }) : t("convert.menuTitle")}</span>
    {plans.map(({ format, convert, same }, index) => {
      const none = convert.length === 0;
      const note = none ? t("convert.sameFormat") : same ? t("convert.sameFormatSome", { count: same }) : undefined;
      return <button key={format} role="menuitem" autoFocus={index === first} disabled={none || starting} title={starting ? t("convert.startPending") : note}
        onClick={() => { closeConvertMenu(); void startConversion(anchor.tracks, format); }}>
        {t(`convert.format.${format}`)}{many && same > 0 && !none && <em className="convert-menu-skip" title={note}>−{same}</em>}
      </button>;
    })}
    {anchor.skipped > 0 && <small className="convert-menu-hint convert-menu-skipped">{t("convert.skippedTracks", { count: anchor.skipped })}</small>}
    <small className="convert-menu-hint">{t("convert.hint")}</small>
  </div>, document.querySelector(".app-shell") || document.body);
}
