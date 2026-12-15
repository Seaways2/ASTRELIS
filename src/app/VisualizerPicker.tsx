import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AudioLines, Check, ChevronDown, Orbit, Sparkles, Waves } from "lucide-react";
import { useI18n } from "../i18n";
import type { VisualizerMode } from "../types/audio";
import { visualizerGroups } from "../utils/visualizerMode";
import { GL_VISUALIZER_MODES } from "../visualizers/visualizerScene";
import "./VisualizerPicker.css";

const icons = { space: Orbit, analysis: AudioLines, light: Sparkles, physical: Waves };

interface PickerProps {
  mode: VisualizerMode;
  glAvailable: boolean;
  onSelect: (mode: VisualizerMode) => void;
}

export function VisualizerPicker({ mode, glAvailable, onSelect }: PickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const group = visualizerGroups.find(g => g.modes.some(item => item === mode))!;
  const Icon = icons[group.id];
  const label = t(`mode.${mode}`);
  const category = t(`mode.${group.id}`);

  useEffect(() => {
    if (!open) return;
    const selected = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]:enabled')
      ?? menu.current?.querySelector<HTMLButtonElement>("button:enabled");
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: "nearest" });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      dismiss();
      return;
    }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = items.findIndex(item => item === event.target);
    if (index < 0) return;
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "ArrowUp": next = items[(index + items.length - 1) % items.length]; break;
      case "ArrowDown": next = items[(index + 1) % items.length]; break;
      case "Home": next = items[0]; break;
      case "End": next = items.at(-1); break;
      case "ArrowLeft":
      case "ArrowRight": {
        const current = items[index].getBoundingClientRect();
        const sign = event.key === "ArrowLeft" ? -1 : 1;
        let distance = Infinity;
        for (const item of items) {
          const rect = item.getBoundingClientRect();
          const delta = Math.abs(rect.top - current.top);
          if (sign * (rect.left - current.left) > 4 && delta < distance) {
            next = item;
            distance = delta;
          }
        }
        break;
      }
      default: return;
    }
    event.preventDefault();
    next?.focus();
  };

  return <div className="visualizer-picker" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <div className="mode-tabs">
      <button ref={trigger} type="button" className={open ? "picker-toggle active" : "picker-toggle"}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-label={`${t("visual.choose")} · ${category} · ${label}`} title={`${category} · ${label}`}
        onClick={() => setOpen(!open)}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        <Icon size={16} aria-hidden />
        <span className="picker-category">{category}</span>
        <span className="picker-name">{label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
    </div>
    {open && <div ref={menu} id={id} className="visualizer-menu" role="menu"
      onMouseDown={event => { if (!(event.target as Element).closest("button:enabled")) event.preventDefault(); }}
      aria-label={t("visual.choose")} onKeyDown={navigate}>
      {visualizerGroups.map(section => {
        const Mark = icons[section.id];
        const title = t(`mode.${section.id}`);
        return <div role="group" aria-label={title} className="picker-group" key={section.id}>
          <div className="picker-heading" aria-hidden><Mark size={15} />{title}</div>
          {section.modes.map(id => {
            const glOff = !glAvailable && GL_VISUALIZER_MODES.includes(id);
            return <button key={id} type="button" role="menuitemradio" tabIndex={-1}
              className="picker-item" value={id} aria-checked={mode === id} disabled={glOff}
              title={glOff ? t("visual.glUnavailable") : undefined}
              onClick={() => { dismiss(); onSelect(id); }}>
              {t(`mode.${id}`)}{mode === id && <Check size={15} aria-hidden />}
            </button>;
          })}
        </div>;
      })}
    </div>}
  </div>;
}
