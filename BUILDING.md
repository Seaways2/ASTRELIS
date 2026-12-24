# 从源码构建

开发环境、源码运行、构建测试和目录说明（中文）。

Building from source: environment, running from source, build and tests, and the repository layout (in Chinese).

## 环境

- Windows 10/11 x64
- Node.js 22.12 或更高版本
- pnpm
- Visual Studio 2022，安装“使用 C++ 的桌面开发”和 Windows SDK
- CMake；没有全局 CMake 时可运行 `scripts/bootstrap-native-tools.ps1`

JUCE 源码不在仓库里。编译原生宿主前先运行一次下面的脚本，它会从 JUCE 官方仓库取固定的 8.0.8 版（需要 Git），核对提交号后放到 `native-host/third_party/JUCE`：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/setup-juce.ps1
```

FFmpeg 和 mpv 的可执行文件不属于源码包。跑全部测试或制作安装包前运行下面两个脚本，它们把随安装包发布的同一版本放到 `ffmpeg/` 和 `video-engine/`，并核对 SHA-256：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/setup-ffmpeg.ps1
powershell -ExecutionPolicy Bypass -File scripts/setup-video-engine.ps1
```

这两个版本的原下载地址已经失效，脚本改从已发布的 2.20.50 安装包（约 205 MB）里取，需要先装 [7-Zip](https://www.7-zip.org/)。对应许可证信息见 `THIRD-PARTY-NOTICES.md`。

## 安装依赖与源码运行

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

## 构建与测试

```powershell
pnpm build
pnpm build:native
pnpm test
```

完整验证：

```powershell
pnpm verify
```

准备好 `ffmpeg/ffmpeg.exe` 后制作 Windows NSIS 安装包：

```powershell
pnpm release
```

`pnpm release`（`scripts/release.ps1`）在完整验证后打包，并自动处理两件事：找不到 pnpm 时依次尝试 corepack 和常见安装位置；源码路径含中文等非 ASCII 字符时临时用 `subst` 映射到空闲盘符再构建（CMake 在这类路径下会失败），结束后解除映射。已验证过、只想重新打包时加 `-SkipVerify`。等价的手动命令是 `pnpm dist:win`。

不想在本机搭环境时，可以在 GitHub 的 Actions 页手动运行「Test build」，选要试的分支。它生成一个免安装的文件夹，解压后双击 `start-test-build.cmd`（直接运行 `ASTRELIS.exe` 只会提示找不到用户数据目录）。设置和媒体库放在这个文件夹自己的 `Test data` 里，不碰已安装的版本；试之前先退出已安装的播放器，免得两边抢同一个声音输出。

可视化真实歌曲调参：

```powershell
pnpm tune:visualizer capture D:\Music\某张专辑   # 也可以直接给文件
pnpm tune:visualizer report                       # 生成 tuning/report.html 与 report.json
```

## 目录

- `src`：React 渲染层、播放器、可视化和状态管理
- `electron`：主进程、预加载脚本、在线播放器与本地服务
- `native-host`：JUCE Native/VST 音频宿主
- `native-window`：Windows 原生窗口轮廓模块
- `scripts`：构建、验证和源码打包工具
- `tests`：渲染层、Electron、原生宿主和兼容性测试
- `build`：应用图标等打包资源
- `docs`：官网页面；`docs/notes` 是各阶段的设计笔记，只记录当时的方案和验证

## Auralis 是旧名

ASTRELIS（星律）原名 Auralis，代码里还有一部分沿用旧名：应用标识 `com.auralis.player`、原生宿主 `AuralisPluginHost.exe`、`auralis-version.json`，以及一些类型名和协议名。它们指的都是同一个播放器。

不要改 `com.auralis.player`：Windows 靠它认出已安装的版本，改了会影响老用户的升级、数据和文件关联。新写的代码和文字用 ASTRELIS。

## 源码包范围

本包不包含 `node_modules`、`.tools`、构建目录、安装包、历史 review、旧版本交接记录、测试日志、TypeScript 增量缓存、用户数据或 FFmpeg 二进制文件。
