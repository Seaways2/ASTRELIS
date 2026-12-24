// The new-version check: the row in Settings -> General and the notice.
export const updateCheckMessages: Record<"zh-CN" | "en-US" | "ja-JP", Record<string, string>> = {
  "zh-CN": {
    "update.title": "检查更新",
    "update.hint": "启动后向 GitHub 查询最新版本号，不发送使用数据，也不会自动下载或安装。当前版本 {version}",
    "update.check": "立即检查",
    "update.checking": "正在检查…",
    "update.current": "已是最新",
    "update.failed": "检查失败，重试",
    "update.download": "下载 {version}",
    "update.noticeTitle": "有新版本 {version}",
    "update.noticeText": "当前是 {current}，可到发布页下载安装包。",
    "update.open": "打开下载页"
  },
  "en-US": {
    "update.title": "Check for updates",
    "update.hint": "Asks GitHub for the newest version number after startup. It sends no usage data and never downloads or installs by itself. This is version {version}",
    "update.check": "Check now",
    "update.checking": "Checking…",
    "update.current": "Up to date",
    "update.failed": "Failed, try again",
    "update.download": "Get {version}",
    "update.noticeTitle": "Version {version} is available",
    "update.noticeText": "You have {current}. The installer is on the release page.",
    "update.open": "Open download page"
  },
  "ja-JP": {
    "update.title": "更新を確認",
    "update.hint": "起動後に GitHub へ最新のバージョン番号を問い合わせます。利用データは送信せず、自動でダウンロードやインストールもしません。現在のバージョンは {version}",
    "update.check": "今すぐ確認",
    "update.checking": "確認中…",
    "update.current": "最新版です",
    "update.failed": "失敗、再試行",
    "update.download": "{version} を入手",
    "update.noticeTitle": "新しいバージョン {version} があります",
    "update.noticeText": "現在は {current} です。リリースページからインストーラーを入手できます。",
    "update.open": "ダウンロードページを開く"
  }
};
