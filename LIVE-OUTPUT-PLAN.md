# ASTRELIS 直播输出（Live Output）升级方案

> 状态：**LO-1 已在 2.20.46 源码中实现**（2026-12-22，`feat/webgl-starfield` 分支），**LO-2 已在 2.20.47 实现**，**LO-5（Spout2）已在 2.20.50 实现**（用户 2026-12-22 同意重写并引入 Spout2 SDK），三者在真实 OBS / TouchDesigner 里的验收都还没做；LO-3、LO-4、LO-6 尚未开发。本文写于 2026-12-21，对应 `main` 上的 2.20.45 源码。
> LO-1 与本文的差异：开关和端口单独存在 `userData/live-output.json`，没有放进 desktopPreferences（监听是异步的，可能失败，失败时不应回滚已保存的选择）；设置页只有开关、链接和复制按钮，端口暂时不能改（留给 LO-3）。
> LO-2 与本文的差异：三个页面共用 `live.html`，按路径（源码版按 `?page=`）加载各自的代码，数据流用 `?page=` 声明页面、只收自己用得到的事件；时间基准是播放器里的 `PlaybackClock`（`src/app/playbackClock.ts`），播放器自己的歌词也跟它走；歌曲信息页没有进度条（7.3 已推迟）；OBS 歌词不跟随播放器里的歌词开关；每个页面用自己的主机名（`live-<随机>.localhost`，连不上时退回 127.0.0.1）连数据流，因为浏览器对同一主机名最多开 6 条连接。
> LO-5 与本文的差异：见第 6 节末尾的「实现记录」。
> 读这份文档的 Claude：先通读本文，再对照下面列出的源码核实（行号会漂移，以符号名为准）。
> **未经用户确认，不进入正式开发、不做大规模重构、不改音频引擎、不引入新依赖。** 第 7 节列出了需要用户拍板的事项。

## 1. 目标

把 ASTRELIS 的音乐可视化、动态歌词、歌曲信息以**透明画面**送进直播软件：

- **OBS / 直播伴侣等**：通过「浏览器源」加载 ASTRELIS 在本机提供的网页链接。
- **TouchDesigner / Resolume / OBS Spout2 Capture**：通过 Spout2（见第 6 节）。
- **有输出端连上时，播放器里的本地可视化自动停止绘制**，断开后恢复；音频分析不停。

第一版只做三路：**可视化、歌词、歌曲信息**。不做音频输出（不建虚拟声卡、不改 WASAPI/ASIO/VST 路由）。

## 2. 现状（LO-0 读源码得出的结论）

| 事项 | 现状 | 源码 |
| --- | --- | --- |
| 技术栈 | Electron 33 + React 18 + Vite 6 + zustand；JUCE 原生音频宿主 `AuralisPluginHost.exe`；CMake 构建的 `.node` 模块 `native-window` | `package.json`、`native-host/`、`native-window/` |
| 可视化渲染 | 18 种模式，全部在**一个共享 Worker** 里画到 `OffscreenCanvas`；GL 类用 WebGL2（无第三方库），其余 Canvas 2D | `src/workers/visualizer.worker.ts`、`src/visualizers/visualizerHost.ts`、`visualizerScene.ts`、`scenes/*`、`physical/*` |
| 透明 | 所有 WebGL 上下文 `alpha: true, premultipliedAlpha: true`，清屏 `(0,0,0,0)`，光效用预乘加法混合（`blendFunc(ONE, ONE)` / `ONE, ONE_MINUS_SRC_ALPHA`）；2.20.24 专门恢复过背景透明 | `scenes/particleBloom.ts`、`fieldScene.ts`、`starfieldGL.ts`、`studioGL.ts`、`physical/scene.ts` |
| 已有 OBS 模式 | `obsMode`：主窗口透明、隐藏界面外壳；**但 OBS 模式下关掉了 Worker GL**（`workerGL = … && !state.obsMode`），录音室双表、液态极光会降级 | `src/App.tsx`（搜 `obsMode`、`workerGL`）、`src/stores/playerStore.ts` |
| 音频分析 | 本地网页播放：渲染进程 `AnalyserNode`；原生播放：宿主算 512 点 FFT 送回渲染进程。可视化只吃 **256 个频点 `Uint8Array` + `MeterSnapshot`** | `src/audio/AudioEngine.ts`、`src/types/audio.ts` |
| 分析何时运行 | `analysisNeeded = visualsVisible && playbackActive && (…)`，只在需要显示时跑 | `src/App.tsx` |
| 频谱怎么进 Worker | `VisualizerHost` 在页面 rAF 里 `audioEngine.getFrequencyData().slice()` 后 `postMessage({type:"audio"…})`；`VisualizerHost` **直接 import 了 `audioEngine` 单例** | `visualizerHost.ts`（顶部 import 与发送 audio 帧处） |
| Worker 协议 | `attach / configure / layout / stop / detach / audio …`；`stop` 让该画布停画 | `src/visualizers/visualizerProtocol.ts` |
| 后台运行 | 已加 `disable-renderer-backgrounding`、`disable-background-timer-throttling`、`disable-backgrounding-occluded-windows`、禁用 `CalculateNativeWinOcclusion`；托盘隐藏不用 `hide()` 而是透明 + 鼠标穿透 | `electron/main.ts` |
| 歌词 | `NowPlayingLyrics` 组件 + `utils/lrc.ts`；目前明确「歌词不进 OBS」 | `src/components/NowPlayingLyrics.tsx`、`src/utils/lrc.ts` |
| 许可证 | 项目 AGPL-3.0-only；第三方声明在 `THIRD-PARTY-NOTICES.md` | |

## 3. 方案总览

```
AudioEngine（现有 FFT，不改）
   │ IPC，约 60 次/秒，每帧几百字节：256 频点 + 电平 + frameId
   │ 另有事件：换歌、暂停/播放、拖进度（带时间戳）、歌词、封面、主题色
   ▼
主进程 LiveOutputServer（只监听 127.0.0.1）
   ├─ GET /live/visualizer   可视化页
   ├─ GET /live/lyrics       歌词页
   ├─ GET /live/nowplaying   歌曲信息页
   ├─ GET /live/assets/...   页面需要的图片等素材
   └─ GET /live/stream       Server-Sent Events 推数据（Node 自带 http，不装 ws 包）
   ▼
OBS 浏览器源（CEF，原生支持透明）      Spout2 发送端（第 6 节）
```

要点：

- 推送的是**分析结果，不是画面**。输出页不再做 FFT，不建第二套解码。
- 画面由**连上来的客户端自己渲染**（OBS 进程里的浏览器）。输出时本地可视化停画，ASTRELIS 自己的 GPU 占用反而下降。
- 透明由 OBS 浏览器源处理（页面背景透明即可），不用自己处理预乘/直通 Alpha 转换。
- 不新增 npm 依赖：HTTP 和 SSE 都用 Node 内置 `http`。

## 4. 详细设计

### 4.1 输出页（新 Vite 入口）

- 新增 `live.html` + `src/live/LiveApp.tsx`，在 `vite.config.ts` 里加为第二个入口；打包后由 LiveOutputServer 从 `dist/` 提供。
- 按路径决定显示什么：`/live/visualizer`、`/live/lyrics`、`/live/nowplaying`。参数写在链接里，例如 `?mode=particleBloom&w=1920&h=1080&fps=60`；不带参数就跟随播放器当前设置。
- `html, body` 背景透明，不显示任何按钮、悬停效果、提示或鼠标交互（`pointerInteraction` 关掉）。
- 可视化复用 `VisualizerHost` + 共享 Worker + 现有场景，**不复制场景代码**。
- 歌词复用 `lrc.ts` 的解析和 `NowPlayingLyrics` 的显示逻辑；需要时把组件里依赖播放器 store 的部分抽成 props。
- 时间基准：服务端事件带 `{positionMs, at: 发送时刻, playing}`，页面本地用 `performance.now()` 往前推，歌词和进度不用每帧推。
- 暂停：沿用场景现有的「暂停后自然收静」逻辑；歌曲信息保留。

### 4.2 `VisualizerHost` 的数据源改为可注入（唯一必须动的可视化代码）

- 现在 `visualizerHost.ts` 直接 import `audioEngine`。改成构造时传入一个 `VisualizerAudioSource`（接口已在 `visualizerScene.ts` 里定义：`frameId() / getFrequencyData() / meters()`），默认值仍是 `audioEngine`，播放器内行为不变。
- 输出页传入一个「从 SSE 收到的最新一帧」实现的数据源。

### 4.3 主进程 `LiveOutputServer`

- 新文件：`electron/liveOutput/LiveOutputServer.ts`（HTTP + SSE + 客户端计数）、`electron/liveOutput/liveOutputIpc.ts`。
- 只绑定 `127.0.0.1`，端口默认固定值（例如 `41800`），可在设置里改；端口被占用时报错并提示，不自动换端口（否则 OBS 里保存的链接会失效）。
- `/live/stream`：每个连接是一个 SSE 客户端；连上时先发一次完整状态（歌曲、歌词、位置、主题色、当前模式），之后推增量和音频帧。每 2 秒发一次心跳，便于发现死连接。
- 音频帧：渲染进程通过 IPC 发给主进程，主进程原样广播给所有 SSE 客户端（256 字节频点可 base64 编码）。没有客户端时不广播。
- 默认关闭。关闭时不监听端口、不发 IPC 帧、没有任何额外开销。
- 完全退出播放器时关闭服务器和所有连接。
- 安全：只监听本机。后续如需防止本机其他程序读取，可在链接里加随机口令（第一版可不做，写进设置页说明）。

### 4.4 检测到输出时停止本地可视化（用户明确要求）

- `LiveOutputServer` 维护连接着 `/live/stream` 的客户端数，连接断开（请求 `close`）即减一。数量变化时通过 IPC 发给主窗口：`live-output:clients { count }`。
- 主窗口（`App.tsx`）：
  - `count > 0`：对当前 `VisualizerHost` 发 `stop`（Worker 不再画该画布），原位置显示一行提示「正在输出到 OBS」；**`analysisNeeded` 条件加上 `|| liveClients > 0`**，保证 FFT 和推送继续。
  - `count` 回到 0：重新 `configure`，本地可视化恢复。
- 主窗口最小化 / 进托盘时，分析和推送不能停。现在频谱帧挂在页面 rAF 上，最小化后 rAF 可能停；**开启直播输出且有客户端时，改用定时器（约 16 ms）推帧**，不依赖 rAF。LO-1 必须实测。
- 已知行为（写进设置页说明）：OBS 浏览器源默认在场景切走后仍保持连接，所以只要 OBS 开着这个源，本地就一直不画。想切走场景就恢复本地，需要在 OBS 浏览器源里勾选「不可见时关闭源」。Spout2 发送端连上同样算一个客户端。

### 4.5 设置页「直播输出」

- 新组件 `src/components/LiveOutputSettings.tsx`，挂在现有设置里；文案放新文件 `src/i18n/liveOutput.ts`（中 / 日 / 英，和现有 i18n 结构一致）。
- 内容：总开关（默认关）、端口、三条「复制链接」按钮（可视化 / 歌词 / 歌曲信息）、当前连接数、各路推荐的 OBS 浏览器源尺寸、上面 4.4 的说明。
- 设置持久化沿用现有 desktop preferences 机制（`electron/desktopPreferences.ts`）。

### 4.6 透明化需要单独处理的可视化

- 大多数模式已经是透明底 + 预乘混合，可直接输出：银河旋涡、星空、黑洞、星云风暴、脉冲星、柱状 / 镜像 / 环形频谱、粒子绽放、极光山脉、光之花、粒子隧道。
- 需要检查 / 修改：
  - `obsMode` 下关掉了 Worker GL：输出页不沿用这个限制，要查清当初关掉的原因。
  - 录音室双表（`studioVu`）：面板本身有 `#050506` 底色，属于机身，可接受。
  - 浅色主题的「墨迹」反相：输出页固定用深色版本。
  - 液态极光经典配色：着色器里画了藏青底，需要透明版本或输出时换配色。
  - 实物类（磁流体、共振沙盘、机械频谱、八音盒）：逐个检查玻璃、倒影、阴影的 Alpha。
- 要求：不能为了透明输出改坏播放器内的画面。每改一个模式，都要在黑、白、棋盘格三种背景下截图对比。

## 5. 预计涉及的文件

- 新增：`live.html`、`src/live/LiveApp.tsx`（及其子组件）、`src/live/liveStream.ts`（SSE 客户端 + 数据源）、`electron/liveOutput/LiveOutputServer.ts`、`electron/liveOutput/liveOutputIpc.ts`、`src/components/LiveOutputSettings.tsx`、`src/i18n/liveOutput.ts`、对应测试
- 修改：`vite.config.ts`（多入口）、`electron/main.ts`（启动 / 关闭服务、IPC）、`electron/preload.ts`、`src/types/global.d.ts`、`src/visualizers/visualizerHost.ts`（数据源可注入）、`src/audio/AudioEngine.ts`（只加转发出口，不改 FFT）、`src/App.tsx`（`analysisNeeded`、停止本地可视化、提示）、设置页挂载处、`package.json` 的 `build.files`（确保 `live.html` 打进包）
- 不动：`native-host/` 音频引擎、VST 链、输出设备路由

## 6. Spout2 这一路（已按选项 2 实现，2.20.50）

用户以前在另一台电脑上让 Claude 写过一个「网页转 Spout2」的脚本，原计划直接打包进来；那个脚本**不在这台电脑上，也不在 GitHub 上**。两个选项：

1. **把旧脚本拷过来**：先看它的实现。如果它先把画面截到 CPU 内存再发 Spout，歌词和歌曲信息够用；可视化在 1080p30 以上会有明显开销。
2. **重写（推荐）**：内置为可选的「Spout2 输出」。主进程开一个隐藏的离屏窗口（`webPreferences.offscreen.useSharedTexture: true`，Electron 33 新增，需先验证），打开同一个 `/live/...` 链接；`paint` 事件拿到 D3D11 共享纹理句柄，交给新原生模块 `native-output.node`（照 `native-window/CMakeLists.txt` 的写法），用 SpoutDX 发送。全程在 GPU 上，可视化 1080p60 可行。
   - 拿到纹理后必须立刻 `texture.release()`；原生模块的 D3D 设备要和 Chromium GPU 进程在同一块显卡上（注意双显卡笔记本）。
   - Chromium 输出的是预乘 Alpha，接收端要设成预乘模式（OBS Spout2 Capture 的对应选项需实测）。
   - 这个离屏窗口也算一个 SSE 客户端，4.4 的自动停止同样生效。
   - 新依赖：Spout2 SDK（BSD 2-Clause，兼容 AGPL-3.0，需在 `THIRD-PARTY-NOTICES.md` 补声明）。**需用户确认后才能引入。**
   - 发送端名称固定：`ASTRELIS - Visualizer` / `ASTRELIS - Lyrics` / `ASTRELIS - Now Playing`，方便 OBS 场景自动重连。

实现记录（2.20.50）：

- 代码：`electron/liveOutput/SpoutOutputs.ts`（三个发送端的状态机，不依赖 Electron）、`spoutPage.ts`（离屏窗口）、`native-window/spout_output.cpp`（原生模块 `spout_output.node`，是 `native-window` CMake 工程的第二个目标，`pnpm build:window` 一起编）。没有用 SpoutDX，只用了 SDK 的共享内存 / 发送端列表 / 帧计数，DirectX 11 部分自己写。
- Spout 的离屏页面用单独的 `LiveOutputServer`（随机端口），OBS 的固定端口、连接数和错误状态不受影响。播放器按 `state.feed.pages`（两边页面的总和）决定推不推帧，按 `state.feed.visualizerShown`（有 OBS 页面连着，或 Spout 真的在发送）决定停不停自己的可视化。
- 发送端名字进不了共享列表时（别的程序以管理员身份先建了列表、列表忙或已满）算发送失败（`LIST`），每一帧重试；SDK 的 `CreateSender` 在这种情况下仍返回成功，所以建完要用 `FindSenderName` 再查一次。发送端自己的共享内存被拒时 SDK 会多解一次锁、之后谁也登记不了，所以先用一个临时的 `SpoutSharedMemory` 试建，不行就不调用 `CreateSender`。
- 没有显卡加速（`NO_GPU`）时关掉隐藏窗口，30 秒后再试；其他失败窗口留着，每帧重试。
- 窗口大小按显示缩放换算、页面缩放取倒数，输出始终是一比一的 1920×1080 / 1280×360 / 800×200。Windows 会把窗口放大几个像素，多出的部分裁掉；尺寸差太多时向页面问真实缩放再排一次。
- `webContents.invalidate()` 在共享纹理模式下给的是没有纹理的位图帧，要重画只能 `stopPainting()` + `startPainting()`。
- 接收端只在帧计数前进时才取画面，所以画面静止时每 250 毫秒重新通知最后一帧，否则后打开的接收端是空的。
- 预乘 Alpha 已在接收到的像素上确认；OBS Spout2 Capture 里的选项名还没实测。双显卡：原生模块逐块显卡尝试打开 Chromium 的纹理，在能打开的那块上建发送端；没有双显卡电脑可测。

## 7. 需要用户确认的事项

1. ~~Spout2 选第 6 节的哪个选项~~（2026-12-22 用户选了重写，已实现）。
2. 默认端口号。
3. 「组合画面」「封面」「黑胶」「进度条」「透明窗口模式」都不在第一版内，是否同意延后。

## 8. 分阶段计划与验收

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| LO-1 | `LiveOutputServer` + 可视化输出页 + `VisualizerHost` 数据源可注入 + 自动停止本地可视化 | OBS 浏览器源显示透明可视化、无黑边；连上后本地停画，断开后恢复；主窗口最小化、进托盘时 OBS 画面不停；关闭功能时端口不监听、无额外 CPU 占用 |
| LO-2 | 歌词页、歌曲信息页、时间基准 | 换歌、暂停、拖进度后歌词和信息同步，误差 ≤ 1 帧（按 60 FPS 算） |
| LO-3 | 设置页、i18n、持久化 | 复制链接可直接粘进 OBS；开关 100 次无端口残留、无内存增长 |
| LO-4 | 可视化逐个透明化适配（4.6） | 每个模式黑 / 白 / 棋盘格截图对比，播放器内画面不变 |
| LO-5（已实现，2.20.50，实机未验收） | Spout2（按第 6 节的决定） | OBS Spout2 Capture、TouchDesigner 能收到并随时重连；接收端关闭不影响播放 |

**每一阶段单独验收，验收通过再进入下一阶段。**

## 9. 性能测试

- 参考机：RTX 3060 12 GB、32 GB 内存。
- 对比四种情况：功能关闭；开启但无客户端；OBS 浏览器源 1 路（1080p60）；三路同时。每种情况跑 30 分钟，记录 ASTRELIS 和 OBS 两个进程的 CPU、GPU、显存、内存和实际帧率。
- 实际直播环境：ASTRELIS + OBS + VTube Studio + ASTRELIS-Studio（或 Studio One）+ 第三方 VST，同时跑 4 小时，用原生宿主现有的 PCM 诊断统计欠载次数，要求不比关闭时多。
- 反复开关 100 次、重启 OBS 10 次，检查有没有泄漏、能不能重连。

## 10. 不做的事

- 不改音频引擎、FFT、设备路由、VST 链。
- 不建虚拟声卡，不通过 Spout 传音频。
- 不截取主窗口画面作为输出。
- 不在 ASTRELIS 里同时画两份可视化：有客户端时本地已停画，所以输出页通过 `mode=` 用别的模式不会增加 ASTRELIS 的负载（画面由客户端渲染）。
