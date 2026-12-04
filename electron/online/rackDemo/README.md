# 实验：在线音乐进机架（Demo）

这是一个**可以随时整块删掉**的 demo 模块：把网易云、酷狗、QQ 音乐、YouTube 直连的在线歌曲送进原生 VST 机架。

## 它怎么做

- **默认关闭**。在「设置 → 播放」里打开「实验：在线音乐进机架（Demo）」，并且「原生输出」开着（HDMI 直通时不生效）才起作用。
- 播放一首在线歌曲之前（`playerStore.playTrack`，和本地 APE/DSF 等需要先解码的文件同一个位置），渲染端调用 `window.desktop.onlineRackDemo.prepare(provider, id, 请求号)`，等它完成：
  1. 主进程把**整首歌下载**到 `userData\online-rack-demo\downloads\`（最多 400 MB，180 秒超时，下载完就删）。下载**复用**在线播放已有的取流逻辑，没有另写一份：
     - YouTube 直连这类自己开流的音源：先 `prepareStream`，再 `openStream(id, { GET, 不带 Range })`；
     - 其他音源：`streamProtocol.ts` 里抽出来的 `createOnlineUpstreamFetch`（`auralis-online://` 协议也用它）：签名地址缓存、本机/局域网拒绝、CDN 白名单或「只记日志」策略、提供方要求的请求头、2.18.32 的 https→http 备用地址、403/404/410 重新解析一次。
  2. 用自带的 ffmpeg 解码成 32 位浮点 WAV（大文件自动 RF64），解码参数和本地文件的 `DecodedAudioCache` 一样，另外加了三条只对在线下载生效的限制：
     - `-format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,flac,ogg,aac,wav,asf`、`-protocol_whitelist file`（放在 `-i` 前面）：CDN 发来的字节只能按这些音频容器解析。没有它时，一个伪装成歌曲的 DASH 清单（`<BaseURL>file:…`）能让 ffmpeg 去读本机别的媒体文件，已用自带 ffmpeg 实测过，加上后被拒绝；
     - `-fs 4294967296`（4 GB，约 6 小时 48 kHz 立体声浮点）：几百 KB 的「静音炸弹」也写不满系统盘。ffmpeg 遇到 `-fs` 会正常收尾、退出码 0，所以缓存还会检查大小，**达到上限的 WAV 一律拒绝**，不会把截断的歌当完整的缓存起来；
     - 先写临时文件、`completeFloatWav` 校验、再改名。
  3. 结果放在 `userData\decoded-audio\<40 位 sha1>.wav`（key 是 `online-rack|provider|id`），所以现有的「解码音频缓存」统计和清理会算上它、清掉它，它也已经在允许访问的程序目录里。
  4. 同一首歌同时请求只下载、解码一次。demo 自己在 `userData\online-rack-demo\index.json` 里最多记 12 首、合计最多 16 GB，超出时删最旧的，**正在被播放器固定（`AudioCacheMaintenance.protect`）的文件永远不删**；index 里只认 40 位十六进制名字。完整歌曲的 WAV 下次直接复用；试听片段每次重新下载（登录后可能能拿到整首）。
- **放弃的准备会停下来**：换了别的歌、暂停、取消播放请求时，渲染端调用 `onlineRackDemo.cancel(请求号)`（通道 `online-rack-demo:cancel`）。主进程按「哪个窗口的哪个请求」记着等待者，一首歌没人等了就中止：下载立刻停（读流取消），ffmpeg 进程被杀掉并等它退出后再删临时文件，不写缓存、不触发淘汰。同一首歌再次请求会加入同一个任务，不会取消重来。
- **VST 提示里的入口**（2.18.34）：放在线歌曲时点 VST 按键（或机架、VST 权限入口），提示「在线音乐固定使用 Web Direct」下面多一行和一个按钮（`OnlineRackDemoOffer`，判断在 `onlineRackDemoOffer`）：
  - demo 或原生输出没开：「开启并送进机架」。打开 demo；原生输出没开时和 VST 按键一样跳到输出页并显示引导（不偷偷打开）；
  - demo 已开但这首没进机架（回退过，或开关打开后还没播过）：「送进机架」，先清掉这首的「已回退」记录；
  - 正在准备：只说明正在下载解码；
  - 内嵌 YouTube 网页、HDMI 直通、本地文件、已经在机架里：不显示。
  点了之后：正在播放就马上准备（`prepareCurrentEntry`），好了从当前位置切进机架；暂停时等按播放。这条提示有按钮，显示 12 秒（其他 VST 提示仍是 6.5 秒）。
  另外 `App.tsx` 有一个只看 `onlineRackDemo` / `nativeOutputEnabled` / `hdmiDirectEnabled` 的 effect：在设置页或输出页打开它们时，正在网页直出的在线歌曲也会马上准备。
- **进度提示**：准备期间右上角有一个单独的提示（`OnlineRackDemoToast`，转圈 + 歌名 + 取消按钮），不会 4.5 秒自动消失，也不是「操作失败」样式；准备好、改回网页直出或被放弃时消失。
- 成功后这条队列项的 `nativePath` 和 `onlineRackPath` 都是这个 WAV，`url` 仍是原来的 `auralis-online://` 地址。`App.tsx` 里 `streamOnlineSource` 对它为 false，于是它像本地文件一样走原生播放：VST、淡入淡出、原生电平表都可用。同一首歌再次加入队列（「+」按钮、「全部加入」）时，`onlineRackPath` 和试听标记跟着 `nativePath` 一起保留。
- **不经过 `playTrack` 就成为当前曲目的在线歌**（加入空队列、切换队列、删掉当前行后顺延、打开开关时正放着在线歌）：`App.tsx` 不会直接网页直出，而是在按播放时（以及加载链里正在播放时）先走 `prepareCurrentEntry` 准备，和本地需要解码的文件同一个办法。
- **渲染端从不推送音频**：没有 `online-start` / `stream-start` / PCM 包，原生宿主自己读文件、只有一个时钟，所以不会出现以前「窗口在后台或被遮挡就爆音」的问题。
- 失败（未登录、下载失败、解码失败、IPC 不可用）就去掉 WAV、照旧网页直出播放，每首歌每次运行只提示一次，并记下这首歌「已回退」，之后按播放不会反复重试（在原位准备失败时会让 App 从同一位置重新加载网页直出）；**手动再点这首歌会重新准备**。原生宿主加载这个 WAV 失败（比如刚被删掉）时，同样记为已回退并改回网页直出。
- 关掉开关或关掉原生输出：正在放的在线歌曲立刻改回网页直出；下次播放时会把留下的 `nativePath` 清掉（在线歌曲本来没有自己的 `nativePath`，所以连丢了标记的残留路径也会清掉）。
- 在线歌曲本来就不会被保存到播放队列文件（只保存有 `sourcePath` 的本地项），所以重启后不会留下指向缓存的死路径。

## 改动点清单

除了 `electron/online/streamProtocol.ts` 的抽取（见表格最后几行，**没有标记，删 demo 时保留**），下面每一处都带 `ONLINE-RACK-DEMO` 注释。

新文件（删掉整个文件 / 文件夹即可）：

- `electron/online/rackDemo/`（本文件夹）：`index.ts`（main 里一次调用的接线、ffmpeg 参数）、`onlineRackDemoCache.ts`、`onlineRackDemoDownload.ts`、`onlineRackDemoIpc.ts`、`README.md`
- `src/features/onlineRackDemo/`：`onlineRackDemo.ts`、`OnlineRackDemoToast.tsx`、`OnlineRackDemoToast.css`（也有提示里按钮的样式）、`OnlineRackDemoOffer.tsx`
- `tests/electron/online-rack-demo.test.cjs`
- `tests/renderer/online-rack-demo.test.cjs`

改到的已有文件：

| 文件 | 改了什么 | 删除时 |
|---|---|---|
| `electron/main.ts` | 一行 import `registerOnlineRackDemo`；`registerOnlineSourceIpc(...)` 后面一次 `registerOnlineRackDemo({...})` 调用 | 删掉这两处 |
| `electron/preload.ts` | 顶层 `onlineRackDemo: { prepare, cancel }` | 删掉这个对象 |
| `electron/audioCacheMaintenance.ts` | 公开的 `isProtected(file)` | 删掉这个方法 |
| `src/types/global.d.ts` | `onlineRackDemo?` 类型 | 删掉 |
| `src/types/audio.ts` | `Track.onlineRackPath?` | 删掉 |
| `src/stores/playerStore.ts` | import；`UiSettings.onlineRackDemo`、默认值 `false`、读取 `stored.onlineRackDemo === true`；`PlayerState.onlineRackDemoPreparing` 和初始值 `null`；`cancelPendingPlay` 和 `playTrack` 开头各一行 `abandonOnlineRackDemo(...)`；`addQueueTracks` 的 `refresh` 外面包了 `keepOnlineRackDemo(queued, …)`；`playTrack` 里 `if (isOnlineStreamTrack(track)) { …prepareOnlineRackDemo… }` 一段 | 删掉这几处（`refresh` 改回 `{ ...added, url: queued.url, nativePath: queued.nativePath }`，`playTrack` 那段整块删） |
| `src/App.tsx` | 三行 import（`onlineRackDemo`、`OnlineRackDemoToast`、`OnlineRackDemoOffer`）；`prepareCurrentEntry` 后面一个看开关的 `useEffect`；VST 提示里的 `<OnlineRackDemoOffer … />`；VST 提示计时改成 `vstNotice === t("vst.onlineWebDirect") ? 12000 : 6500`（依赖多了 `t`）；`streamOnlineSource` 加了 `&& !onlineRackDemoReady(current, state.uiSettings)`；`onlineTransition` 改成 `streamOnlineSource \|\| (isOnlineStreamTrack(previousBackend) && !previousBackend.native)`；原生加载失败时的 demo 回退一段（含 `markOnlineRackDemoFallback`）；加载链里 `if (onlineRackDemoNeedsPrepare(...)) { …prepareCurrentEntry… }` 一行；播放控制里 `if (onlineRackDemoNeedsPrepare(...)) void prepareCurrentEntry();` 一行（下一行的 `else if (awaitsDecodedSource…` 改回 `if`）；`<OnlineRackDemoToast />` | `streamOnlineSource` 改回 `isOnlineStreamTrack(current);`，`onlineTransition` 改回 `isOnlineStreamTrack(current) \|\| isOnlineStreamTrack(previousBackend);`，VST 提示计时改回 `6500`（依赖去掉 `t`），其余删掉 |
| `src/components/SystemSettings.tsx` | 「播放」一节里的开关 `SettingRow` | 删掉 |
| `src/i18n/index.ts` | 三种语言各一组 `settings.onlineRackDemo*`、`onlineRackDemo.*` | 删掉这三组 |
| `tests/renderer/helpers/player-store-harness.cjs` | 给 playerStore 的新 import 提供模块，并作为 `exports.onlineRackDemo` 交给测试 | 删掉那几行和 `requireModule` 里那一个分支 |
| `tests/renderer/audio-baseline.test.cjs`、`tests/renderer/online-track.test.cjs` | `streamOnlineSource` / `onlineTransition` 的正则改成接受 demo 写法 | 改回 `isOnlineStreamTrack\(current\);` 和 `isOnlineStreamTrack\(current\) \|\| isOnlineStreamTrack\(previousBackend\);` |
| `electron/online/streamProtocol.ts`（**无标记，保留**） | 把协议处理器里私有的取流逻辑抽成导出的 `createOnlineUpstreamFetch`，处理器自己也用它（行为不变，原有测试不变） | **保留**：它不依赖 demo；故意不加标记，免得按标记搜索时被误删 |

`ONLINE_SOURCE_CHANNELS`（固定 12 个）没有动：demo 用自己的两个通道 `online-rack-demo:prepare`、`online-rack-demo:cancel`。

## 删除步骤

1. 删除 `electron/online/rackDemo/`、`src/features/onlineRackDemo/`、`tests/electron/online-rack-demo.test.cjs`、`tests/renderer/online-rack-demo.test.cjs`。
2. 在 `electron/`、`src/`、`tests/` 里搜 `ONLINE-RACK-DEMO`，按上表把每一处删掉或改回（`streamProtocol.ts` 不在搜索结果里，保留）。
3. 跑 `pnpm exec tsc -p electron/tsconfig.json`、`pnpm exec tsc --noEmit -p tsconfig.json`、`pnpm lint`、`pnpm test:renderer`、`pnpm test:electron`。

## 删不掉 / 不需要删的

- 已经解码出来的 WAV 在 `userData\decoded-audio\` 里，「缓存清理」会和其他解码缓存一起清掉（正在播放的除外）。
- `userData\online-rack-demo\`（index.json 和可能残留的下载临时文件）可以手动删掉，不影响别的功能。
- 用户设置里存的 `onlineRackDemo: true` 删掉代码后会被忽略。
