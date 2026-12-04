// Messages for the 2.18.40 appearance upgrades (chrome). Keep all three languages.
export const appearanceChromeMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "appearance.uiScale": "界面大小",
    "appearance.uiScaleHint": "在电视或远距离观看时放大整个界面（文字、按钮和面板一起变大），不影响其他程序。放大后窗口能放下的内容变少，会更早切换到紧凑布局、收起右侧仪表，这是正常的。紧凑小窗保持原来的大小。",
    "appearance.uiScaleDefault": "默认"
  },
  "en-US": {
    "appearance.uiScale": "Interface size",
    "appearance.uiScaleHint": "Enlarges the whole interface (text, buttons and panels) for a TV or viewing from a distance, without affecting other apps. A larger size fits less into the window, so the compact layout and the folded meters start earlier; that is expected. The compact window keeps its size.",
    "appearance.uiScaleDefault": "default"
  },
  "ja-JP": {
    "appearance.uiScale": "画面の大きさ",
    "appearance.uiScaleHint": "テレビや離れた場所から見るときに、文字・ボタン・パネルをまとめて拡大します。ほかのアプリには影響しません。拡大するとウィンドウに収まる量が減るため、コンパクト表示への切り替えや右側メーターの折りたたみが早めに起こりますが、正常な動作です。コンパクトウィンドウの大きさは変わりません。",
    "appearance.uiScaleDefault": "標準"
  }
};
