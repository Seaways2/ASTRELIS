// Messages for the 2.18.40 appearance upgrades (library). Keep all three languages.
export const appearanceLibraryMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "appearanceLibrary.onlineLoading": "正在读取…",
    "appearanceLibrary.playlistsEmpty": "还没有歌单",
    "appearanceLibrary.playlistsEmptyHint": "这个{name}账号里没有可以显示的歌单。在{name}里创建或收藏歌单后，点「我的歌单」刷新。"
  },
  "en-US": {
    "appearanceLibrary.onlineLoading": "Loading…",
    "appearanceLibrary.playlistsEmpty": "No playlists yet",
    "appearanceLibrary.playlistsEmptyHint": "This {name} account has no playlists to show. Create or save one in {name}, then press My playlists to refresh."
  },
  "ja-JP": {
    "appearanceLibrary.onlineLoading": "読み込み中…",
    "appearanceLibrary.playlistsEmpty": "プレイリストはまだありません",
    "appearanceLibrary.playlistsEmptyHint": "この{name}アカウントには表示できるプレイリストがありません。{name}で作成または保存してから「マイプレイリスト」を押して更新してください。"
  }
};
