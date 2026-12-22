import { Lock } from "lucide-react";
import { useI18n } from "../i18n";
import { useSkin } from "../stores/skinStore";
import { families, goldFinishes, MIN_SKIN_BRIGHTNESS, palettes, resolveSkin, SKIN_BRIGHTNESS_STEP, skinBrightness, type Skin } from "../utils/skin";

const copy = {
  "zh-CN": ["界面主题","原版","黑金典藏","猫爪物语","瑞雪","圣诞夜","绵绵小羊","午后猫咖","樱花猫咖","海盐猫咖","显示猫耳","切回原版后恢复明暗、取色、背景和玻璃设置。「跟随主题」使用专属配色，手动色板不变。","装饰载入失败，重试","显示羊耳"],
  "en-US": ["Interface theme","Original","Black Gold","Paw Café","First Snow","Christmas Eve","Fluffy Lamb","Cream","Sakura","Aqua","Cat ears","Return to Original to restore colour, background and glass controls. Only visualizers set to follow the theme use its palette.","Artwork unavailable. Retry","Lamb ears"],
  "ja-JP": ["画面テーマ","オリジナル","ブラックゴールド","猫カフェ","初雪","聖夜","もこもこ羊","クリーム","桜","アクア","猫耳を表示","配色、背景、ガラス設定はオリジナルに戻すと復元されます。テーマに追従する表示だけに専用色が適用されます。","装飾の再読み込み","羊耳を表示"]
};

const finishCopy = {
  "zh-CN": { title:"背景材质", brushed:"经典拉丝", titanium:"微砂黑钛", ebony:"乌木钢琴漆", marble:"金脉墨石", nappa:"细纹纳帕皮" },
  "en-US": { title:"Background finish", brushed:"Brushed", titanium:"Satin titanium", ebony:"Piano ebony", marble:"Gold-vein marble", nappa:"Nappa leather" },
  "ja-JP": { title:"背景の質感", brushed:"ヘアライン", titanium:"マットチタン", ebony:"黒檀仕上げ", marble:"金脈大理石", nappa:"ナッパレザー" }
};

const brightnessCopy = {
  "zh-CN": { title:"主题亮度", hint:"整个窗口一起调暗，每个主题分别记住。双击滑块恢复 100%。" },
  "en-US": { title:"Theme brightness", hint:"Dims the whole window. Each theme keeps its own setting. Double-click the slider for 100%." },
  "ja-JP": { title:"テーマの明るさ", hint:"ウィンドウ全体を暗くします。テーマごとに記憶されます。スライダーをダブルクリックで 100%。" }
};

const lockCopy = {
  "zh-CN": "灰色的选项由当前界面主题决定，切回「原版」后可调整",
  "en-US": "Greyed-out settings are set by the interface theme. Return to Original to change them.",
  "ja-JP": "グレーの項目は画面テーマで固定中。「オリジナル」に戻すと変更できます"
};

/** Heads a settings card whose controls a theme has locked (they stay inert). */
export function SkinLockNote() {
  const {resolvedLanguage}=useI18n();
  return <p className="skin-lock-note"><Lock aria-hidden="true" />{lockCopy[resolvedLanguage]}</p>;
}

// The titlebar eyebrow stays an English small-caps label in every theme and
// language, like the Original theme's "NOW PLAYING".
export function skinCaption(family: Skin["themeFamily"]) {
  return copy["en-US"][families.indexOf(family) + 1].toUpperCase();
}

export function SkinChooser() {
  const {resolvedLanguage}=useI18n();
  const labels=copy[resolvedLanguage];
  const finishes=finishCopy[resolvedLanguage];
  // A choice is remembered at once, like every other appearance setting.
  const {active,choose:remember,pending,failed}=useSkin();
  const current=pending ?? active;
  const choose=(patch:Partial<Skin>)=>void remember({...current,...patch});
  const dim=brightnessCopy[resolvedLanguage];
  const brightness=skinBrightness(current);
  const setBrightness=(value:number)=>{
    const next={...current.brightness};
    if (value >= 1) delete next[current.themeFamily]; else next[current.themeFamily]=value;
    choose({brightness:next});
  };
  return <section className="theme-chooser panel" aria-label={labels[0]} aria-busy={!!pending}>
    <div className="skin-bar">
      <strong>{labels[0]}</strong>
      <span />
      {failed && <button onClick={()=>void remember(failed)}>{labels[12]}</button>}
    </div>
    <div className="skin-options">
      {families.map((themeFamily,i)=>{
        const item=resolveSkin({...current,themeFamily});
        return <button key={themeFamily} data-skin-choice={themeFamily} aria-pressed={current.themeFamily===themeFamily}
          onClick={()=>choose({themeFamily})}>
          <i aria-hidden="true" style={{background:item && `linear-gradient(115deg,${item.base},${item.panel} 56%,${item.accent} 57%,${item.button})` || undefined}}/>
          {labels[i+1]}</button>;
      })}
    </div>
    {current.themeFamily==="reference" && <div className="gold-finishes" role="group" aria-label={finishes.title}>
      <span>{finishes.title}</span>
      <div className="skin-options">
        {goldFinishes.map(goldFinish=><button key={goldFinish} data-gold-finish={goldFinish}
          aria-pressed={current.goldFinish===goldFinish} onClick={()=>choose({goldFinish})}>
          <i aria-hidden="true"/>{finishes[goldFinish]}
        </button>)}
      </div>
    </div>}
    {current.themeFamily==="pawCafe" && <div className="skin-colours">
      {palettes.map((pawPalette,i)=><button key={pawPalette} data-paw-choice={pawPalette}
        aria-pressed={current.pawPalette===pawPalette} onClick={()=>choose({pawPalette})}>{labels[i+7]}</button>)}
      <label><input type="checkbox" checked={current.pawEars} onChange={e=>choose({pawEars:e.target.checked})}/>{labels[10]}</label>
    </div>}
    {current.themeFamily==="lamb" && <div className="skin-colours">
      <label><input type="checkbox" checked={current.lambEars} onChange={e=>choose({lambEars:e.target.checked})}/>{labels[13]}</label>
    </div>}
    {current.themeFamily!=="classic" && <label className="skin-brightness" title={dim.hint}>
      <span>{dim.title}</span>
      <input type="range" aria-label={dim.title} min={MIN_SKIN_BRIGHTNESS} max={1} step={SKIN_BRIGHTNESS_STEP} value={brightness}
        onDoubleClick={()=>setBrightness(1)} onChange={e=>setBrightness(Number(e.target.value))}/>
      <output>{Math.round(brightness*100)}%</output>
    </label>}
    {active.themeFamily!=="classic" && <small>{labels[11]}</small>}
  </section>;
}
