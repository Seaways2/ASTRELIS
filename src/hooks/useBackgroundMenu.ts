import { useCallback, useEffect, useState } from "react";
import type { ShellState } from "../app/appShell";
import { usePlayerStore } from "../stores/playerStore";
import { nextBackgroundIndex } from "../utils/backgroundDisplay";

/** The custom background's rotation: the timer, and the "next background" menu with its position. */
export function useBackgroundMenu(state: ShellState, wallpaperShown: boolean) {
  const [backgroundMenu,setBackgroundMenu]=useState<{x:number;y:number}|null>(null);
  const nextBackground=useCallback(()=>{
    const s=usePlayerStore.getState(), images=s.uiSettings.backgroundImages;
    if(images.length<2) return;
    const index=images.findIndex(image=>image.url===s.uiSettings.customBackgroundUrl);
    const image=images[nextBackgroundIndex(images.length,index,s.uiSettings.backgroundOrder)];
    s.setUiSetting("customBackgroundPath",image.path);
    s.setUiSetting("customBackgroundUrl",image.url);
    setBackgroundMenu(null);
  },[]);
  useEffect(()=>{
    if(!wallpaperShown || state.uiSettings.backgroundImages.length<2 || !state.uiSettings.backgroundInterval) return;
    const timer=window.setInterval(nextBackground,state.uiSettings.backgroundInterval*1000);
    return ()=>clearInterval(timer);
  },[wallpaperShown,state.uiSettings.backgroundImages,state.uiSettings.backgroundInterval,state.uiSettings.customBackgroundUrl,nextBackground]);
  return { backgroundMenu, setBackgroundMenu, nextBackground };
}
