import { Hint } from "../components/Hint";
import { useI18n } from "../i18n";

interface VisualStyleSelectProps {
  enhanced: boolean;
  effectName: string;
  onChange: (enhanced: boolean) => void;
}

export function VisualStyleSelect({ enhanced, effectName, onChange }: VisualStyleSelectProps) {
  const { t } = useI18n();
  return <label className="visual-settings-select">
    <span>{t("visual.style")}<Hint>{t("visual.enhanced")} · {effectName}</Hint></span>
    <select aria-label={t("visual.style")} value={enhanced ? "enhanced" : "classic"}
      onChange={event => onChange(event.target.value === "enhanced")}>
      <option value="classic">{t("visual.classic")}</option>
      <option value="enhanced">{t("visual.enhanced")} · WebGL2</option>
    </select>
  </label>;
}
