// Messages for the 2.18.40 appearance upgrades (nowplaying). Keep all three languages.
export const appearanceNowplayingMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "nowplaying.bars.playing": "正在播放",
    "nowplaying.bars.paused": "已暂停",
    "nowplaying.lyrics.show": "显示歌词",
    "nowplaying.lyrics.hide": "隐藏歌词",
    "nowplaying.lyrics.none": "这首歌没有找到同步歌词"
  },
  "en-US": {
    "nowplaying.bars.playing": "Now playing",
    "nowplaying.bars.paused": "Paused",
    "nowplaying.lyrics.show": "Show lyrics",
    "nowplaying.lyrics.hide": "Hide lyrics",
    "nowplaying.lyrics.none": "No synced lyrics found for this track"
  },
  "ja-JP": {
    "nowplaying.bars.playing": "再生中",
    "nowplaying.bars.paused": "一時停止中",
    "nowplaying.lyrics.show": "歌詞を表示",
    "nowplaying.lyrics.hide": "歌詞を隠す",
    "nowplaying.lyrics.none": "この曲の同期歌詞は見つかりませんでした"
  }
};
