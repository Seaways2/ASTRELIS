// ASTRELIS site: language switch, starfield, release info read from GitHub, film and screenshot viewers.
// No cookies and no analytics; the chosen language is kept in localStorage.
(() => {
  "use strict";

  const REPO = "Seaways2/ASTRELIS";
  const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
  const API = `https://api.github.com/repos/${REPO}/releases?per_page=6`;
  const CACHE_KEY = "astrelis.site.releases";
  const CACHE_MS = 10 * 60 * 1000;
  const LANG_KEY = "astrelis.site.lang";
  const LANGS = ["zh-CN", "ja", "en"];

  const ISSUE = `https://github.com/${REPO}/issues/new/choose`;
  const LICENSE = `https://github.com/${REPO}/blob/main/LICENSE`;
  const NOTICES = `https://github.com/${REPO}/blob/main/THIRD-PARTY-NOTICES.md`;
  const HOME = `https://github.com/${REPO}`;
  const link = (href, text) => `<a href="${href}" rel="noopener">${text}</a>`;

  const MESSAGES = {
    "zh-CN": {
      "doc.title": "ASTRELIS · Windows 音乐与视频播放器 · 实时可视化 · VST3 插件机架",
      skip: "跳到正文",
      "nav.films": "宣传片",
      "films.info": "每支 30 秒 · 英文字幕",
      "films.landscape": "播放横屏版", "films.portrait": "播放竖屏版",
      "films.loading": "正在载入影片", "films.retry": "重试",
      "films.error": "影片暂时无法播放。", "films.download": "下载 MP4",
      "nav.features": "功能", "nav.screens": "截图", "nav.changes": "更新日志", "nav.faq": "常见问题",
      "hero.eyebrow": "Windows 本地音乐与视频播放器",
      "hero.title": "让音乐被看见",
      "hero.lead": "实时音频可视化、VST3 插件机架、媒体中心和视频播放，放进一个安静好看的播放器里。免费，开源。",
      "hero.download": "下载 Windows 版",
      "hero.source": "查看源码",
      "meta.system": "Windows 10 / 11 · x64",
      "features.title": "功能",
      "f.vis.title": "实时可视化",
      "f.vis.body": "银河旋涡、星空律动、黑洞脉冲，柱状、镜像、环形频谱，跟着节拍和响度柔和起伏。可以全屏，也有给直播用的 OBS 透明模式。",
      "f.vst.title": "VST3 插件机架",
      "f.vst.body": "独立的原生音频宿主（JUCE）加载 VST3 插件。本地音乐、视频，连在线歌曲都能走插件链。",
      "f.lib.title": "媒体中心",
      "f.lib.body": "按文件夹、艺术家、专辑浏览本地音乐和视频。3D 封面流、拼图视图，在线匹配封面和元数据。",
      "f.video.title": "视频播放",
      "f.video.body": "基于 mpv：多音轨、外挂字幕和字幕同步、视频音效、HDMI 直通。",
      "f.online.title": "在线音乐",
      "f.online.body": "网易云音乐、YouTube Music、酷狗、QQ 音乐。YouTube 直连、酷狗和 QQ 音乐默认关闭，需要时再打开。在线歌单同样有 3D 封面流和拼图。",
      "f.look.title": "外观随你",
      "f.look.body": "主题色可以跟随封面或 Windows，深浅主题、自定义背景、同步歌词、界面缩放和画面质量档位。",
      "screens.title": "截图",
      "shot.1": "银河旋涡", "shot.1.alt": "ASTRELIS 正在播放页面：银河旋涡可视化",
      "shot.2": "媒体中心 · 3D 封面流", "shot.3": "视频播放和 VST 机架", "shot.4": "VST3 插件", "shot.5": "外观设置",
      "shot.6": "环形频谱 · 沉浸式", "shot.7": "黑洞脉冲", "shot.8": "媒体中心 · 拼图", "shot.9": "镜像频谱 · 沉浸式", "shot.10": "插件管理",
      "changes.title": "更新日志",
      "changes.loading": "正在读取 GitHub 上的版本……",
      "changes.error": "暂时读不到 GitHub 上的版本信息，请直接到 Releases 页面查看。",
      "changes.more": "完整发布说明",
      "changes.latest": "最新",
      "changes.all": "在 GitHub 上查看所有版本 →",
      "faq.title": "常见问题",
      "faq.q1": "需要什么系统？",
      "faq.a1": "Windows 10 或 Windows 11，64 位。VST3 插件需要 64 位版本。",
      "faq.q2": "安装时 Windows 提示「Windows 已保护你的电脑」怎么办？",
      "faq.a2": "安装包没有购买代码签名证书，所以 SmartScreen 会提示。点「更多信息」，再点「仍要运行」即可。每个版本的发布说明里都写了安装包的 SHA-256，可以核对文件是否完整。",
      "faq.q3": "收费吗？",
      "faq.a3": "免费。ASTRELIS 以 GNU AGPL v3 开源，全部源码都在 GitHub 上。",
      "faq.q4": "在线音乐是怎么接入的？",
      "faq.a4": "YouTube Music 网页版就是官方网页；网易云音乐、YouTube 直连、酷狗、QQ 音乐通过非官方接口接入。网易云和 YouTube 网页版默认开启，其余默认关闭，打开前会提示风险。请使用你自己的账号，并遵守各平台的条款。",
      "faq.q5": "遇到问题去哪里反馈？",
      "faq.a5": `在 GitHub 上${link(ISSUE, "提一个 Issue")}，写上版本号和复现步骤，有截图更好。`,
      "footer.license": `ASTRELIS 以 ${link(LICENSE, "GNU AGPL v3")} 开源 · ${link(NOTICES, "第三方组件")} · ${link(HOME, "GitHub")}`,
      "footer.privacy": "本页不使用 cookie，也没有统计脚本；版本信息直接从 GitHub 读取。",
      close: "关闭"
    },
    ja: {
      "doc.title": "ASTRELIS · Windows 向け音楽・動画プレーヤー · リアルタイムビジュアライザー · VST3 プラグインラック",
      skip: "本文へ移動",
      "nav.films": "紹介映像",
      "films.info": "各30秒 · 英語字幕",
      "films.landscape": "横向きで再生", "films.portrait": "縦向きで再生",
      "films.loading": "動画を読み込み中", "films.retry": "再試行",
      "films.error": "動画を再生できませんでした。", "films.download": "MP4 をダウンロード",
      "nav.features": "機能", "nav.screens": "スクリーンショット", "nav.changes": "更新履歴", "nav.faq": "よくある質問",
      "hero.eyebrow": "Windows 向けローカル音楽・動画プレーヤー",
      "hero.title": "音楽を、目で聴く。",
      "hero.lead": "リアルタイムのオーディオビジュアライザー、VST3 プラグインラック、メディアセンター、動画再生を、静かで美しいひとつのプレーヤーに。無料のオープンソースです。",
      "hero.download": "Windows 版をダウンロード",
      "hero.source": "ソースコードを見る",
      "meta.system": "Windows 10 / 11 · x64",
      "features.title": "機能",
      "f.vis.title": "リアルタイムビジュアライザー",
      "f.vis.body": "銀河スパイラル、星空リズム、ブラックホールパルス、バー / ミラー / 円形スペクトラム。ビートと音量に合わせてやわらかく動きます。全画面表示や、配信向けの OBS 透過モードもあります。",
      "f.vst.title": "VST3 プラグインラック",
      "f.vst.body": "独立したネイティブオーディオホスト（JUCE）で VST3 プラグインを読み込みます。ローカルの音楽や動画はもちろん、オンラインの曲もプラグインチェーンに通せます。",
      "f.lib.title": "メディアセンター",
      "f.lib.body": "ローカルの音楽と動画をフォルダー・アーティスト・アルバム別に表示。3D カバーフローやタイル表示、カバー画像とメタデータのオンラインマッチ。",
      "f.video.title": "動画再生",
      "f.video.body": "mpv ベース。複数の音声トラック、外部字幕と字幕の同期調整、動画用エフェクト、HDMI パススルー。",
      "f.online.title": "オンライン音楽",
      "f.online.body": "NetEase Cloud Music、YouTube Music、KuGou、QQ 音楽に対応。YouTube の直接再生、KuGou、QQ 音楽は既定でオフで、必要なときだけ有効にできます。オンラインのプレイリストも 3D カバーフローとタイルで表示します。",
      "f.look.title": "自由な外観",
      "f.look.body": "テーマカラーをカバーや Windows に合わせて変更。ライト / ダークテーマ、カスタム背景、同期歌詞、UI の拡大率、画質プリセット。",
      "screens.title": "スクリーンショット",
      "shot.1": "銀河スパイラル", "shot.1.alt": "ASTRELIS の再生画面：銀河スパイラル",
      "shot.2": "メディアセンター · 3D カバーフロー", "shot.3": "動画再生と VST ラック", "shot.4": "VST3 プラグイン", "shot.5": "外観設定",
      "shot.6": "円形スペクトラム（没入モード）", "shot.7": "ブラックホールパルス", "shot.8": "メディアセンター · タイル表示", "shot.9": "ミラースペクトラム（没入モード）", "shot.10": "プラグイン管理",
      "changes.title": "更新履歴",
      "changes.loading": "GitHub からバージョン情報を読み込んでいます……",
      "changes.error": "GitHub からバージョン情報を取得できませんでした。Releases ページを直接ご覧ください。",
      "changes.more": "リリースノート全文",
      "changes.latest": "最新",
      "changes.all": "GitHub ですべてのバージョンを見る →",
      "faq.title": "よくある質問",
      "faq.q1": "動作環境は？",
      "faq.a1": "Windows 10 または Windows 11（64 ビット）。VST3 プラグインも 64 ビット版が必要です。",
      "faq.q2": "インストール時に「Windows によって PC が保護されました」と表示されます。",
      "faq.a2": "インストーラーにコード署名証明書がないため、SmartScreen の警告が表示されます。「詳細情報」→「実行」を選んでください。各バージョンのリリースノートにインストーラーの SHA-256 を載せているので、ファイルが正しいか確認できます。",
      "faq.q3": "無料ですか？",
      "faq.a3": "無料です。ASTRELIS は GNU AGPL v3 のオープンソースで、ソースコードはすべて GitHub にあります。",
      "faq.q4": "オンライン音楽はどのように接続していますか？",
      "faq.a4": "YouTube Music の Web 版は公式サイトをそのまま表示します。NetEase Cloud Music、YouTube の直接再生、KuGou、QQ 音楽は非公式 API を使っています。NetEase と YouTube の Web 版は既定でオン、それ以外は既定でオフで、有効にする前に注意が表示されます。ご自身のアカウントで、各サービスの規約を守ってご利用ください。",
      "faq.q5": "不具合はどこに報告すればいいですか？",
      "faq.a5": `GitHub で${link(ISSUE, "Issue を作成")}してください。バージョン番号と再現手順、できればスクリーンショットも添えてください。`,
      "footer.license": `ASTRELIS は ${link(LICENSE, "GNU AGPL v3")} のオープンソースです · ${link(NOTICES, "サードパーティー")} · ${link(HOME, "GitHub")}`,
      "footer.privacy": "このページは Cookie もアクセス解析も使っていません。バージョン情報は GitHub から直接読み込みます。",
      close: "閉じる"
    },
    en: {
      "doc.title": "ASTRELIS · Music and video player for Windows · Real-time visualizers · VST3 plugin rack",
      skip: "Skip to content",
      "nav.films": "Films",
      "films.info": "30 seconds each · English captions",
      "films.landscape": "Play landscape", "films.portrait": "Play portrait",
      "films.loading": "Loading film", "films.retry": "Try again",
      "films.error": "This film couldn’t play.", "films.download": "Download MP4",
      "nav.features": "Features", "nav.screens": "Screenshots", "nav.changes": "Changelog", "nav.faq": "FAQ",
      "hero.eyebrow": "Local music & video player for Windows",
      "hero.title": "See your music.",
      "hero.lead": "Real-time audio visualizers, a VST3 plugin rack, a media center and video playback in one calm, good-looking player. Free and open source.",
      "hero.download": "Download for Windows",
      "hero.source": "View source",
      "meta.system": "Windows 10 / 11 · x64",
      "features.title": "Features",
      "f.vis.title": "Real-time visualizers",
      "f.vis.body": "Galaxy Spiral, Starfield Motion, Black Hole Pulse, and Bar, Mirror and Radial spectrums that rise and fall softly with the beat and loudness. Full screen, plus a transparent OBS mode for streaming.",
      "f.vst.title": "VST3 plugin rack",
      "f.vst.body": "A separate native audio host (JUCE) loads VST3 plugins. Local music, videos and even online songs can run through the plugin chain.",
      "f.lib.title": "Media center",
      "f.lib.body": "Browse local music and videos by folder, artist or album, with a 3D cover flow, a mosaic view and online matching of covers and metadata.",
      "f.video.title": "Video playback",
      "f.video.body": "Built on mpv, with multiple audio tracks, external subtitles and subtitle sync, video audio effects and HDMI passthrough.",
      "f.online.title": "Online music",
      "f.online.body": "NetEase Cloud Music, YouTube Music, KuGou and QQ Music. YouTube direct streaming, KuGou and QQ Music stay off until you turn them on. Online playlists get the 3D cover flow and mosaic too.",
      "f.look.title": "Make it yours",
      "f.look.body": "A theme colour that can follow the cover or Windows, light and dark themes, custom backgrounds, synced lyrics, UI scaling and visual quality presets.",
      "screens.title": "Screenshots",
      "shot.1": "Galaxy Spiral", "shot.1.alt": "ASTRELIS now playing view with the Galaxy Spiral visualizer",
      "shot.2": "Media center · 3D cover flow", "shot.3": "Video with the VST rack", "shot.4": "VST3 plugins", "shot.5": "Appearance settings",
      "shot.6": "Radial Spectrum, immersive", "shot.7": "Black Hole Pulse", "shot.8": "Media center · mosaic", "shot.9": "Mirror Spectrum, immersive", "shot.10": "Plugin manager",
      "changes.title": "Changelog",
      "changes.loading": "Loading versions from GitHub…",
      "changes.error": "Couldn't load versions from GitHub. Please see the Releases page.",
      "changes.more": "Full release notes",
      "changes.latest": "Latest",
      "changes.all": "See all versions on GitHub →",
      "faq.title": "FAQ",
      "faq.q1": "What do I need to run it?",
      "faq.a1": "Windows 10 or Windows 11, 64-bit. VST3 plugins need to be 64-bit too.",
      "faq.q2": "Windows says \"Windows protected your PC\" when I install it.",
      "faq.a2": "The installer isn't code-signed, so SmartScreen warns about it. Click \"More info\", then \"Run anyway\". Every release lists the installer's SHA-256 so you can check the file.",
      "faq.q3": "Is it free?",
      "faq.a3": "Yes. ASTRELIS is open source under the GNU AGPL v3, and all of its source code is on GitHub.",
      "faq.q4": "How does online music work?",
      "faq.a4": "The YouTube Music web player is the official site shown inside the app. NetEase Cloud Music, YouTube direct streaming, KuGou and QQ Music use unofficial APIs. NetEase and the YouTube web player are on by default; the others are off, and you get a notice before turning one on. Use your own account and follow each service's terms.",
      "faq.q5": "Where do I report a problem?",
      "faq.a5": `${link(ISSUE, "Open an issue")} on GitHub with the version number and the steps to reproduce it. A screenshot helps.`,
      "footer.license": `ASTRELIS is open source under the ${link(LICENSE, "GNU AGPL v3")} · ${link(NOTICES, "Third-party notices")} · ${link(HOME, "GitHub")}`,
      "footer.privacy": "This page uses no cookies and no analytics; version details are read straight from GitHub.",
      close: "Close"
    }
  };

  // Section and heading names used in the trilingual release notes.
  const NOTES = {
    "zh-CN": { section: "中文", changes: ["本版改动"] },
    ja: { section: "日本語", changes: ["このバージョンの変更点"] },
    en: { section: "English", changes: ["What's new", "What’s new"] }
  };

  let lang = "zh-CN";
  let releases = null;
  let releaseError = false;

  const t = key => MESSAGES[lang][key] ?? MESSAGES["zh-CN"][key] ?? key;

  function pickLanguage() {
    const fromUrl = new URLSearchParams(location.search).get("lang");
    const stored = (() => { try { return localStorage.getItem(LANG_KEY); } catch { return null; } })();
    for (const wanted of [fromUrl, stored, ...(navigator.languages || [navigator.language])]) {
      if (!wanted) continue;
      const lower = wanted.toLowerCase();
      if (lower.startsWith("zh")) return "zh-CN";
      if (lower.startsWith("ja")) return "ja";
      if (lower.startsWith("en")) return "en";
    }
    return "en";
  }

  function applyLanguage(next, remember) {
    lang = LANGS.includes(next) ? next : "zh-CN";
    if (remember) { try { localStorage.setItem(LANG_KEY, lang); } catch { /* private mode */ } }
    document.documentElement.lang = lang;
    document.title = t("doc.title");
    for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
    for (const node of document.querySelectorAll("[data-i18n-html]")) node.innerHTML = t(node.dataset.i18nHtml);
    for (const node of document.querySelectorAll("[data-i18n-alt]")) node.alt = t(node.dataset.i18nAlt);
    for (const node of document.querySelectorAll("[data-i18n-label]")) node.setAttribute("aria-label", t(node.dataset.i18nLabel));
    for (const button of document.querySelectorAll("[data-lang]")) button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
    renderReleases();
  }

  // ---- Releases -------------------------------------------------------------

  const escapeHtml = text => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);

  function inline(text) {
    return escapeHtml(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
  }

  const linesOf = body => String(body || "").replace(/\r/g, "").split("\n");
  const CJK = /[⺀-鿿豈-﫿＀-￯\u{20000}-\u{3134f}]/u;
  // Lines that start their own block on GitHub instead of continuing a list item:
  // nested bullets, ordered lists from 1, headings, quotes, fences, HTML, tables, images and rules.
  const OWN_BLOCK = /^(?:[-*+]\s|1[.)]\s|#{1,6}\s|>|```|~~~|<|\||!\[|(?:[-*_]\s*){3,}$)/;

  // The visible character at the start or end of a line, skipping emphasis and code marks.
  const edgeChar = (text, atEnd) => {
    const chars = Array.from(text.replace(atEnd ? /[*_`~]+$/ : /^[*_`~]+/, ""));
    return (atEnd ? chars[chars.length - 1] : chars[0]) || "";
  };

  // Adds one list line: a top-level bullet starts an item, and a wrapped line (indented, or
  // right after the item) joins it; nested lists, other blocks and text after a blank line are left out.
  function addListLine(items, line, state) {
    if (/^[-*]\s*$/.test(line)) { state.open = false; state.blank = false; return; }
    const bullet = /^[-*]\s+(\S.*)$/.exec(line);
    if (bullet) { items.push(bullet[1].trim()); state.open = true; state.blank = false; return; }
    if (!line.trim()) { state.blank = true; return; }
    const next = line.trim();
    if (state.open && items.length && !OWN_BLOCK.test(next) && (/^\s/.test(line) || !state.blank)) {
      const last = items[items.length - 1].replace(/\\$/, "");
      const glue = CJK.test(edgeChar(last, true)) && CJK.test(edgeChar(next, false)) ? "" : " ";
      items[items.length - 1] = last + glue + next;
    } else {
      state.open = false;
    }
    state.blank = false;
  }

  const startsWithAny = (text, names) => names.some(name => text.toLowerCase().startsWith(name.toLowerCase()));

  // Top-level bullets under "### <what's new>" inside "## <language>" (the trilingual notes up to 2.19.0).
  function sectionChanges(body, notes) {
    let inSection = false;
    let inChanges = false;
    const items = [];
    const state = {};
    for (const line of linesOf(body)) {
      const h2 = /^##\s+(.+?)\s*$/.exec(line);
      if (h2) { inSection = h2[1] === notes.section; inChanges = false; state.open = false; continue; }
      if (!inSection) continue;
      if (/^---\s*$/.test(line)) { inSection = false; state.open = false; continue; }
      const h3 = /^###\s+(.+?)\s*$/.exec(line);
      if (h3) { inChanges = startsWithAny(h3[1], notes.changes); state.open = false; continue; }
      if (/^#{4,6}\s/.test(line)) { state.open = false; continue; }
      if (inChanges) addListLine(items, line, state);
    }
    return items;
  }

  // Top-level bullets under a "## What's new" (or ###) heading anywhere: the English-only notes used after 2.19.0.
  function plainChanges(body) {
    let level = 0;
    const items = [];
    const state = {};
    for (const line of linesOf(body)) {
      const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
      if (heading) {
        const depth = heading[1].length;
        state.open = false;
        if (startsWithAny(heading[2], NOTES.en.changes)) { level = depth; continue; }
        if (level && depth <= level) level = 0;
        continue;
      }
      if (!level) continue;
      if (/^---\s*$/.test(line)) { level = 0; state.open = false; continue; }
      addListLine(items, line, state);
    }
    return items;
  }

  // This language's changes; notes without that language fall back to English.
  function changesFor(body, language) {
    for (const items of [() => sectionChanges(body, NOTES[language]), () => sectionChanges(body, NOTES.en), () => plainChanges(body)]) {
      const found = items();
      if (found.length) return found;
    }
    return [];
  }

  const formatSize = bytes => `${(bytes / 1048576).toFixed(1)} MB`;
  const versionOf = release => String(release.tag_name || release.name || "").replace(/^v/i, "");

  function renderDownload() {
    const meta = document.getElementById("release-meta");
    const button = document.getElementById("download");
    const latest = releases && releases[0];
    const asset = latest && latest.assets.find(file => /setup-x64\.exe$/i.test(file.name));
    if (!latest || !asset) { meta.textContent = t("meta.system"); button.href = `${RELEASES_PAGE}/latest`; return; }
    button.href = asset.browser_download_url;
    meta.textContent = `v${versionOf(latest)} · ${formatSize(asset.size)} · ${t("meta.system")}`;
  }

  function renderReleases() {
    renderDownload();
    const list = document.getElementById("release-list");
    if (!releases) {
      list.innerHTML = `<p class="muted">${escapeHtml(t(releaseError ? "changes.error" : "changes.loading"))}</p>`;
      return;
    }
    const date = new Intl.DateTimeFormat(lang, { year: "numeric", month: "long", day: "numeric" });
    list.innerHTML = releases.slice(0, 3).map((release, index) => {
      const items = changesFor(release.body, lang).slice(0, 10);
      const published = release.published_at ? `<time datetime="${escapeHtml(release.published_at)}">${escapeHtml(date.format(new Date(release.published_at)))}</time>` : "";
      return `<article class="release">
        <header><h3>${escapeHtml(release.name || release.tag_name)}</h3>${index === 0 ? `<span class="tag">${escapeHtml(t("changes.latest"))}</span>` : ""}${published}</header>
        ${items.length ? `<ul>${items.map(item => `<li>${inline(item)}</li>`).join("")}</ul>` : ""}
        <a class="text-link" href="${escapeHtml(release.html_url)}" rel="noopener">${escapeHtml(t("changes.more"))} →</a>
      </article>`;
    }).join("");
  }

  async function loadReleases() {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null");
      if (cached && Date.now() - cached.at < CACHE_MS && Array.isArray(cached.data)) { releases = cached.data; renderReleases(); return; }
    } catch { /* no cache */ }
    try {
      const response = await fetch(API, { headers: { Accept: "application/vnd.github+json" } });
      if (!response.ok) throw new Error(`GitHub ${response.status}`);
      const data = await response.json();
      releases = data
        .filter(release => !release.draft && !release.prerelease)
        .map(release => ({
          name: release.name, tag_name: release.tag_name, html_url: release.html_url,
          published_at: release.published_at, body: release.body,
          assets: (release.assets || []).map(file => ({ name: file.name, size: file.size, browser_download_url: file.browser_download_url }))
        }));
      if (!releases.length) throw new Error("no releases");
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data: releases })); } catch { /* storage full or blocked */ }
    } catch {
      releases = null;
      releaseError = true;
    }
    renderReleases();
  }

  // ---- Starfield ------------------------------------------------------------

  function starfield(canvas) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const tints = ["255,255,255", "200,228,255", "170,220,255", "205,190,255"];
    let stars = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let visible = true;
    let last = 0;

    function seed() {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width; height = rect.height;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.min(420, Math.round(width * height / 4200));
      stars = Array.from({ length: count }, () => {
        const cross = Math.random() < .07;
        return {
          x: Math.random() * width, y: Math.random() * height,
          r: cross ? 1 + Math.random() * .8 : .3 + Math.random() * .9,
          base: .25 + Math.random() * .55,
          speed: .15 + Math.random() * .45,
          phase: Math.random() * Math.PI * 2,
          tint: tints[Math.floor(Math.random() * tints.length)],
          cross, spike: 5 + Math.random() * 7
        };
      });
    }

    function draw(time) {
      context.clearRect(0, 0, width, height);
      const seconds = time / 1000;
      for (const star of stars) {
        // A slow, soft sine: stars breathe instead of flicker.
        const alpha = star.base * (.65 + .35 * Math.sin(seconds * star.speed * Math.PI * 2 + star.phase));
        context.fillStyle = `rgba(${star.tint},${alpha.toFixed(3)})`;
        context.beginPath();
        context.arc(star.x, star.y, star.r, 0, Math.PI * 2);
        context.fill();
        if (star.cross) {
          const length = star.spike * (.8 + .2 * alpha);
          for (const [dx, dy] of [[1, 0], [0, 1]]) {
            const gradient = context.createLinearGradient(star.x - dx * length, star.y - dy * length, star.x + dx * length, star.y + dy * length);
            gradient.addColorStop(0, `rgba(${star.tint},0)`);
            gradient.addColorStop(.5, `rgba(${star.tint},${(alpha * .9).toFixed(3)})`);
            gradient.addColorStop(1, `rgba(${star.tint},0)`);
            context.strokeStyle = gradient;
            context.lineWidth = .8;
            context.beginPath();
            context.moveTo(star.x - dx * length, star.y - dy * length);
            context.lineTo(star.x + dx * length, star.y + dy * length);
            context.stroke();
          }
        }
      }
    }

    function tick(time) {
      frame = 0;
      if (!visible || still.matches || document.hidden) return;
      if (time - last >= 33) { last = time; draw(time); }
      frame = requestAnimationFrame(tick);
    }

    function start() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      draw(performance.now());
      if (visible && !still.matches && !document.hidden) frame = requestAnimationFrame(tick);
    }

    seed();
    start();
    new ResizeObserver(() => { seed(); start(); }).observe(canvas);
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; start(); }).observe(canvas);
    document.addEventListener("visibilitychange", start);
    still.addEventListener("change", start);
  }

  // ---- Films ------------------------------------------------------------------

  function filmViewer() {
    const dialog = document.getElementById("film-dialog");
    if (!dialog || typeof dialog.showModal !== "function") return;
    const video = dialog.querySelector("video");
    const error = dialog.querySelector(".film-error");
    const title = dialog.querySelector("#film-title");
    const save = dialog.querySelector(".film-save");
    const loading = dialog.querySelector(".film-loading");
    const progress = loading.querySelector("progress");
    const links = Array.from(document.querySelectorAll(".film-link"));
    let active, request, objectUrl;

    // Each film is one fast-start MP4 stored in 32 ordered parts. Only the
    // requested film is loaded. Limit parallel requests and cancel on close.
    async function readFilm(id, signal) {
      const parts = new Array(progress.max);
      let next = 0;
      async function worker() {
        while (next < parts.length) {
          const i = next++;
          const url = "films/" + id + "/" + String(i).padStart(2, "0") + ".part";
          const response = await fetch(url, { signal });
          if (!response.ok) throw new Error("Film unavailable");
          parts[i] = await response.arrayBuffer();
          if (signal.aborted) return;
          progress.value++;
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker));
      return new Blob(parts, { type: "video/mp4" });
    }

    function release() {
      if (request) request.abort();
      video.pause();
      video.removeAttribute("src");
      video.load();
      save.hidden = true;
      save.removeAttribute("href");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }

    async function openFilm(link, play) {
      release();
      active = link;
      request = new AbortController();
      const { signal } = request;
      const portrait = link.dataset.format === "portrait";
      const name = link.closest(".film").querySelector("h3").textContent;
      const id = link.dataset.film;
      title.textContent = name + (portrait ? " · 9:16" : " · 16:9");
      dialog.classList.toggle("portrait", portrait);
      error.hidden = true;
      loading.hidden = false;
      progress.value = 0;
      if (!dialog.open) dialog.showModal();
      try {
        const file = await readFilm(id, signal);
        if (signal.aborted) return;
        if (file.size !== Number(link.dataset.bytes)) throw new Error("Incomplete film");
        objectUrl = URL.createObjectURL(file);
        save.href = objectUrl;
        save.download = "ASTRELIS-" + id + "-EN.mp4";
        save.hidden = false;
        // WebKit may fail to decode a second seek on a blob URL. Give the
        // player a contiguous data URL and keep the original blob for saving.
        const reader = new FileReader();
        await new Promise((resolve, reject) => {
          reader.onload = resolve;
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        if (signal.aborted) return;
        loading.hidden = true;
        video.src = reader.result;
        if (play) video.play().catch(() => { /* Keep the native play button available. */ });
      } catch {
        if (signal.aborted) return;
        request.abort();
        loading.hidden = true;
        error.hidden = false;
      }
    }

    for (const link of links) {
      link.addEventListener("click", event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openFilm(link, true);
      });
    }
    video.addEventListener("error", () => {
      if (dialog.open && objectUrl) error.hidden = false;
    });
    error.querySelector("button").addEventListener("click", () => openFilm(active, true));
    dialog.querySelector(".film-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      release();
      const url = new URL(location.href);
      if (url.searchParams.has("film")) {
        url.searchParams.delete("film");
        history.replaceState(null, "", url);
        active.focus({ preventScroll: true });
      }
    });
    const selected = new URLSearchParams(location.search).get("film");
    const linked = links.find(link => link.dataset.film === selected);
    if (linked) openFilm(linked, false);
  }

  // ---- Screenshot viewer ------------------------------------------------------

  function viewer() {
    const dialog = document.getElementById("lightbox");
    if (!dialog || typeof dialog.showModal !== "function") return;
    const image = dialog.querySelector("img");
    for (const button of document.querySelectorAll(".shot")) {
      button.addEventListener("click", () => {
        image.src = button.dataset.full;
        image.alt = button.querySelector("img").alt;
        dialog.setAttribute("aria-label", image.alt);
        dialog.showModal();
      });
    }
    dialog.querySelector(".lightbox-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => { if (event.target === dialog || event.target === image) dialog.close(); });
  }

  for (const button of document.querySelectorAll("[data-lang]")) {
    button.addEventListener("click", () => {
      applyLanguage(button.dataset.lang, true);
      // Keep the address in step, so a reload or a shared link shows the language on screen.
      try {
        const url = new URL(location.href);
        url.searchParams.set("lang", lang);
        history.replaceState(null, "", url);
      } catch { /* file:// or an old browser */ }
    });
  }
  applyLanguage(pickLanguage(), false);
  filmViewer();
  viewer();
  loadReleases();
  // Decoration last: if the starfield fails, the page still works.
  const sky = document.querySelector(".sky");
  try { if (sky) starfield(sky); } catch { /* no canvas or observers */ }
})();
