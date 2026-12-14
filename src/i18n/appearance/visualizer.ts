// Messages for the 2.18.40 appearance upgrades (visualizer). Keep all three languages.
export const appearanceVisualizerMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "visual.more": "更多调节",
    "visual.resetPanel": "重置面板参数",
    "mode.studioVu": "录音室双表",
    "mode.particleBloom": "粒子星环",
    "mode.liquidAurora": "流体极光",
    "visual.auroraCurl": "卷曲强度",
    "visual.auroraSpan": "色彩跨度",
    "visual.glUnavailable": "需要 GPU（WebGL2）：在外观设置里打开「GPU 全局光效」，并且画面质量不是「全局低性能」时可用。",
    "visual.glFailed": "当前可视化没能在这台电脑上启动 WebGL2，暂时显示柱状频谱。",
    "visual.vuReference": "VU 参考电平",
    "visual.vuReferenceHint": "录音室双表把多少 dBFS 的 RMS 当作 0 VU。−18 是常见的数字录音约定；数值越低，表针越容易打进红区。这是模拟表，没有按仪表标准校准过。",
    "visual.linearSpectrum": "频谱用线性刻度",
    "visual.linearSpectrumHint": "柱状、镜像、环形频谱默认按对数频率排列（接近人耳：低音、中音、高音各占一段，整排都会跟着动）。打开后回到以前的线性刻度：低音只占左边几根，右边大半是高频。",
    "visual.calmNote": "柔和模式已开启（系统「减少动态效果」或外观里的动画开关已关）：节拍闪光更弱更慢，黑洞不发冲击波，银河没有密度波，转动和飞行减半。OBS 模式下只看应用自己的动画开关。"
  },
  "en-US": {
    "visual.more": "More controls",
    "visual.resetPanel": "Reset panel controls",
    "mode.studioVu": "Studio VU",
    "mode.particleBloom": "Particle Bloom",
    "mode.liquidAurora": "Liquid Aurora",
    "visual.auroraCurl": "Curl strength",
    "visual.auroraSpan": "Colour range",
    "visual.glUnavailable": "Needs the GPU (WebGL2): turn on GPU Global Lighting under Appearance, with a visual quality other than global low performance.",
    "visual.glFailed": "The visualizer could not start WebGL2 on this computer; showing the bar spectrum for now.",
    "visual.vuReference": "VU reference level",
    "visual.vuReferenceHint": "Which RMS level (dBFS) Studio VU reads as 0 VU. −18 is a common digital recording convention; a lower value sends the needles into the red sooner. This is a simulated meter, not calibrated to a meter standard.",
    "visual.linearSpectrum": "Linear frequency scale",
    "visual.linearSpectrumHint": "Bar, Mirror and Radial Spectrum spread their bars on a logarithmic frequency scale, close to how we hear: bass, mids and treble each get a share and the whole row moves. Turn this on for the old linear scale, where the bass is only the first few bars.",
    "visual.calmNote": "Calm visuals are on (the system's reduce-motion setting, or the animations switch under Appearance is off): softer, slower beat flashes, no black-hole shockwaves or galaxy density waves, half-speed motion. In OBS mode only the app's own animations switch counts."
  },
  "ja-JP": {
    "visual.more": "詳細調整",
    "visual.resetPanel": "パネルの設定をリセット",
    "mode.studioVu": "スタジオ VU",
    "mode.particleBloom": "パーティクルブルーム",
    "mode.liquidAurora": "リキッドオーロラ",
    "visual.auroraCurl": "渦の強さ",
    "visual.auroraSpan": "色の幅",
    "visual.glUnavailable": "GPU（WebGL2）が必要です。外観設定で「GPU グローバルライティング」をオンにし、画質を「全体低性能」以外にすると使えます。",
    "visual.glFailed": "このビジュアライザーはこのパソコンで WebGL2 を開始できませんでした。代わりにバースペクトラムを表示しています。",
    "visual.vuReference": "VU 基準レベル",
    "visual.vuReferenceHint": "スタジオ VU が何 dBFS の RMS を 0 VU とするか。−18 はデジタル録音でよく使われる値です。低くするほど針が赤い範囲に入りやすくなります。メーター規格に合わせて校正したものではありません。",
    "visual.linearSpectrum": "線形の周波数目盛り",
    "visual.linearSpectrumHint": "バー・ミラー・円形スペクトラムは、標準では対数の周波数目盛りでバーを並べます（耳の聞こえ方に近く、低音・中音・高音がそれぞれ場所を持ち、列全体が動きます）。オンにすると以前の線形目盛りに戻り、低音は左端の数本だけになります。",
    "visual.calmNote": "穏やかモードがオンです（システムの「視覚効果を減らす」、または外観のアニメーションがオフ）：ビートの光は弱くゆっくりになり、ブラックホールの衝撃波と銀河の密度波は出ず、動きは半分の速さです。OBS モードではアプリのアニメーション設定だけを見ます。"
  }
};
