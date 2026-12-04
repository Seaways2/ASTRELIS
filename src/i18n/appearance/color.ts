// Messages for the 2.18.40 appearance upgrades (color). Keep all three languages.
export const appearanceColorMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "appearance.accentSource": "主题色来源",
    "appearance.accentSourceHint": "手动：用下面选的主题色。跟随封面：取正在播放的封面主色，换歌时分几步柔和过渡；没有封面、封面是黑白的或读不到封面颜色时，用下面选的颜色。跟随 Windows：用系统的强调色，在 Windows 设置里改了会自动跟上。下面选的颜色一直保留，切回手动就恢复。文字和图标的主题色会自动调整明暗以保证看得清：浅色主题压暗过浅的颜色，深色主题提亮过深的颜色，色相不变。",
    "appearance.accentSource.manual": "手动",
    "appearance.accentSource.cover": "跟随封面",
    "appearance.accentSource.system": "跟随 Windows 强调色"
  },
  "en-US": {
    "appearance.accentSource": "Accent source",
    "appearance.accentSourceHint": "Manual: the accent chosen below. Follow cover art: the main colour of the playing cover, changing softly in a few steps between songs; without a cover, with a black-and-white one or when its colours cannot be read, the colour chosen below is used. Follow Windows: the system accent colour, updated when you change it in Windows settings. The colour chosen below is kept and comes back when you switch to Manual. Text and icons adjust the accent's lightness so it stays readable: the light theme darkens a pale colour, the dark theme lifts a deep one, keeping its hue.",
    "appearance.accentSource.manual": "Manual",
    "appearance.accentSource.cover": "Follow cover art",
    "appearance.accentSource.system": "Follow Windows accent"
  },
  "ja-JP": {
    "appearance.accentSource": "テーマカラーの取得元",
    "appearance.accentSourceHint": "手動：下で選んだテーマカラーを使います。カバーアートに合わせる：再生中のカバーの主な色を使い、曲が変わると数段階でやわらかく切り替わります。カバーがない、白黒、または色を読み取れないときは下で選んだ色を使います。Windows に合わせる：システムのアクセントカラーを使い、Windows の設定で変えると自動で追従します。下で選んだ色はそのまま残り、手動に戻すと元に戻ります。文字やアイコンでは読みやすさのためにテーマカラーの明るさを自動調整します（ライトテーマでは淡い色を暗く、ダークテーマでは濃い色を明るく。色相は変えません）。",
    "appearance.accentSource.manual": "手動",
    "appearance.accentSource.cover": "カバーアートに合わせる",
    "appearance.accentSource.system": "Windows のアクセントカラーに合わせる"
  }
};
