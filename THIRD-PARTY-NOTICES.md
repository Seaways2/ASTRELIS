# Third-party dependency record

## Corresponding source for bundled GPL executables

ASTRELIS installers published at https://github.com/Seaways2/ASTRELIS/releases ship two unmodified third-party GPL executables. Their corresponding source is available from these places, and will stay listed here for every published installer:

- **FFmpeg** `ffmpeg.exe`, build `2025-11-12-git-6cdd2cbe32-full_build-www.gyan.dev` (GPLv3, `--enable-gpl --enable-version3`).
  - FFmpeg source at that commit: https://github.com/FFmpeg/FFmpeg/tree/6cdd2cbe32
  - Build provider and its build notes / library list: https://www.gyan.dev/ffmpeg/builds/ and https://github.com/GyanD/codexffmpeg/releases
  - Licence: https://ffmpeg.org/legal.html
- **mpv** `mpv.exe`, `mpv v0.41.0-1087-ge470f8986` (GPLv2 or later), from https://github.com/shinchiro/mpv-winbuild-cmake/releases/tag/20260928
  - mpv source at that commit: https://github.com/mpv-player/mpv/tree/e470f8986e
  - Build recipe that fetches and builds every bundled library: https://github.com/shinchiro/mpv-winbuild-cmake/tree/20260928
  - Upstream copyright and GPL text are shipped next to the binary (`video-engine/LICENSE-Copyright`, `video-engine/LICENSE.GPL`).

If any of these links stop working, open an issue at https://github.com/Seaways2/ASTRELIS/issues and a copy of the source will be provided.

Status date: 2026-12-24  
Status: engineering inventory of what the published installers contain. The project licence and the way FFmpeg, mpv and JUCE are used are recorded in `LICENSE-STATUS.md`. Neither file is legal advice.

## JUCE

- Bundled version: 8.0.8.
- Source location: `native-host/third_party/JUCE` (not in the repository; `scripts/setup-juce.ps1` restores the pinned upstream commit `d6181bde38d858c283c3b7bf699ce6340c050b5d`).
- File count used for deterministic inventory: 4,244.
- Deterministic tree SHA-256: `732140FD8EE6F8039E28BFED39E746E238B802CC64449DFDEBDFE8358854C4C3`.
- Bundled licence text: `native-host/third_party/JUCE/LICENSE.md`.
- Official project: https://github.com/juce-framework/JUCE
- Official JUCE 8 licence: https://juce.com/legal/juce-8-licence/

JUCE 8.0.15 is the current stable JUCE 8 tag observed during Phase 0B. Auralis remains pinned to 8.0.8 for the 2.3.5 baseline because 8.0.8 is the version used by the verified 2.3.4 audio path. A point-version upgrade must be a separate, independently tested change and must not be mixed with the Native Output Engine transaction implementation.

## FFmpeg

- File: `ffmpeg/ffmpeg.exe`.
- Reported build: `2025-11-12-git-6cdd2cbe32-full_build-www.gyan.dev`.
- SHA-256: `A95427674D8E3C44E1BD3AC8C6D847E57B4DE5EAC79C79F44C03D6FF1C6D6A4E`.
- The executable reports `--enable-gpl`, `--enable-version3`, static build, libx264, libx265 and other optional libraries.
- Official FFmpeg legal guidance: https://ffmpeg.org/legal.html

The repository does not contain the FFmpeg source or its build scripts. Where to get them is listed at the top of this file, with an offer to provide a copy.

## Node / Electron dependencies

- Package manager lock: `pnpm-lock.yaml`.
- Lock SHA-256 at the 2.6.3 pre-review baseline: `B5C1ABB003F6A222228FC4D830A8CC0CB91BB1D3DA4E05572156AE1C0D1DE5CF`.
- CI audits the production dependencies on every push and pull request, and fails on high or critical advisories.
- Exact resolved package versions and integrity values are recorded in `pnpm-lock.yaml`.

Resolved production packages at the 2.6.3 pre-review baseline:

- `@neteasecloudmusicapienhanced/api` 4.36.2 — MIT.
- `fuse.js` 7.5.0 — Apache-2.0.
- `lucide-react` 0.468.0 — ISC.
- `music-metadata` 11.16.1 — MIT.
- `strtok3` 10.3.5 — MIT.
- `zustand` 5.0.14 — MIT.

Declared licences of the complete production graph on 2026-12-24 (`pnpm licenses list --prod`, 306 package versions):

| Declared licence | Package versions |
| --- | --- |
| MIT | 263 |
| ISC | 22 |
| BSD-2-Clause | 6 |
| BSD-3-Clause | 5 |
| Apache-2.0 | 1 |
| MIT AND Apache-2.0 (`opencc-js`) | 1 |
| Apache-2.0 AND BSD-3-Clause (`@bufbuild/protobuf`) | 1 |
| BSD-3-Clause OR GPL-2.0 (`node-forge`, used under BSD-3-Clause) | 1 |
| MIT AND Zlib (`pako`) | 1 |
| LGPL-3.0-only (`@unblockneteasemusic/server`) | 1 |
| BlueOak-1.0.0 (`sax`) | 1 |
| 0BSD (`tslib`) | 1 |
| Unlicense (`big-integer`) | 1 |
| None in its `package.json`, MIT in its readme (`only` 0.0.2, through `koa`) | 1 |

These are the licences the packages declare; the licence texts were not reviewed
one by one. In particular, `@unblockneteasemusic/server` 0.28.0 is a
transitive LGPL-3.0-only dependency. Its published package includes a public
test TLS certificate/private-key pair used by that dependency at runtime. It
is not an ASTRELIS user credential. The installer ships the package unmodified.

Run `pnpm licenses list --prod` again and update the table when the dependencies change.

## CMake build tool

- Bootstrap pin: CMake 3.31.6 Python wheel.
- Installed under ignored workspace directory `.tools/cmake` by `scripts/bootstrap-native-tools.ps1`.
- CMake is a development tool and is not copied into the Auralis installer by the current package configuration.

## ASIO

- `JUCE_ASIO` is disabled in the 2.3.5 baseline.
- No ASIO SDK or ASIO binary is intentionally included in the 2.3.5 public package path.
- ASIO remains a conditional later phase and is not a WASAPI release dependency.
# Video preview runtime (2.14.2)

The independent video process uses mpv v0.41.0-1087-ge470f8986 from the Windows builds linked at https://mpv.io/installation/.
Exact provenance and hashes: video-engine/runtime.json. Upstream copyright and GPL text: video-engine/LICENSE-Copyright and video-engine/LICENSE.GPL.
This binary also contains FFmpeg/libplacebo and other upstream dependencies. Its corresponding source is listed at the top of this file.


## OpenCC JavaScript (2.17.4 addition)

- opencc-js 1.4.2, MIT AND Apache-2.0.
- Used locally to compare simplified and traditional Chinese music metadata.
- Project: https://github.com/nk2028/opencc-js
- Full licence and data attribution texts are bundled in `resources/licenses/opencc-js`.

## Inter and JetBrains Mono fonts (2.18.40)

- Inter (Fontsource package @fontsource/inter 5.3.0) and JetBrains Mono (@fontsource/jetbrains-mono 5.3.0), both SIL Open Font License 1.1.
- The Latin and Latin Extended subsets of the weights the interface uses are bundled into the renderer instead of loading from Google Fonts.
- Projects: https://github.com/rsms/inter, https://github.com/JetBrains/JetBrainsMono, packaging https://fontsource.org. The installer carries both licence texts in `resources/licenses/fonts`.

## Spout2 SDK (Spout output, 2.20.50)

- Project: https://github.com/leadedge/Spout2 — BSD 2-Clause (Copyright (c) 2020, Lynn Jarvis). Source files of commit `2bd42d21cd1825b2fd61224d914c555e59545ab5`, unmodified, in `native-window/third_party/spout2`: the frame counter, sender names, shared memory and utilities only.
- Compiled into `native-window/spout_output.node`, the module behind the Spout2 switches in the settings (`native-window/spout_output.cpp` is ASTRELIS code). Added with the project owner's approval on 2026-12-22.
- The installer carries the licence text in `resources/licenses/spout2`.

## folia-major (YouTube Music stream source)

- Project: https://github.com/chthollyphile/folia-major — AGPL-3.0 (the same licence as ASTRELIS, see `LICENSE`).
- The "YouTube Music · Stream" source (`youtube-stream`) adapts folia-major's YouTube Music main-process code (`sources/ytm/main/*`): the format choice, the 10 MB ranged audio requests, the BotGuard / PoToken minting run in a hidden sandboxed page, the guest / player session split, the account-header guard (`redirect: "error"`, YouTube origins only) and the InnerTube library parsing.
- Every file with adapted code says so in its header: `electron/online/youtube/formats.ts`, `network.ts`, `catalog.ts`, `poToken.ts`, `sandbox.ts`, `electronHost.ts`, `electronNet.ts`, and `electron/online/providers/youtubeStream.ts`.
- Not adapted: folia's SABR (UMP) fallback, its signed-in ("member") playback route, its whole-track buffer and its lyrics. ASTRELIS plays only formats YouTube gives a direct address for; an answer that offers SABR alone is refused as unsupported, which keeps `googlevideo` out of the dependency graph.

Packages the stream source loads at run time (ESM, imported only when the source is first used):

- `youtubei.js` 18.1.0 — MIT — https://github.com/LuanRT/YouTube.js — InnerTube client (search, library, player data, signature deciphering).
- `bgutils-js` 4.0.3 — MIT — https://github.com/LuanRT/BgUtils — BotGuard challenge and integrity-token helpers.
- Their runtime dependencies, as resolved in `pnpm-lock.yaml` (2.18.23): `@bufbuild/protobuf` 2.17.0 — Apache-2.0 AND BSD-3-Clause; `meriyah` 7.4.4 — ISC (engines node >= 20); `fflate` 0.8.3 — MIT. `bgutils-js` 4.0.3 has no runtime dependencies. So the new runtime code is not MIT-only.
- The licence table under "Node / Electron dependencies" includes these packages.
- Installed with the project owner's approval on 2026-12-03 (`pnpm add --save-exact youtubei.js@18.1.0 bgutils-js@4.0.3`).

## KuGouMusicApi (Kugou Music stream source, 2.18.24)

- Project: https://github.com/MakcRe/KuGouMusicApi — MIT. Not published on npm; installed from the GitHub tarball of commit `43136d7efbdecf46db9f15669237f082a70e2e6d` (package version 1.6.3), whose integrity hash is pinned in `pnpm-lock.yaml`. Installed with the project owner's approval on 2026-12-03.
- An unofficial client for Kugou's private APIs. ASTRELIS loads its library entry (`main.js`) lazily in the main process, only when the switched-off-by-default Kugou source is first used; the package's Express server (`startService`) is never called and its `dotenv` is replaced by an inert module before loading (see `electron/online/kugou/loader.ts`).
- The source also adapts folia-major's Kugou code (AGPL-3.0, see above): the concept-client ("lite") session, the QR login states, the VIP token renewal and the order of audio-address fallbacks. Files with adapted code say so in their header: `electron/online/providers/kugou.ts`, `electron/online/kugou/normalize.ts`.
- Runtime dependencies new to the graph with it, as resolved in `pnpm-lock.yaml` (2.18.24): `big-integer` 1.6.52 — Unlicense; `node-forge` 1.4.4 — BSD-3-Clause OR GPL-2.0 (used under BSD-3-Clause); `pako` 2.2.0 — MIT AND Zlib; `punycode` 1.4.1 — MIT; `url` 0.11.4 — MIT. Its other dependencies (`axios`, `crypto-js`, `dotenv`, `express`, `form-data`, `qrcode`, `safe-decode-uri-component`) were already in the graph through `NeteaseCloudMusicApi`.

## @yakult-green-tea/qq-music-api (QQ Music stream source)

- Project: https://github.com/yakult-green-tea/qq-music-api — npm `@yakult-green-tea/qq-music-api` 3.3.9 — MIT (copyright Rain120, yakult-green-tea and contributors; the licence text is in the package's `LICENSE`). Pinned exactly in `package.json` and `pnpm-lock.yaml`. Installed with the project owner's approval on 2026-12-04.
- An unofficial client for QQ Music's private APIs. ASTRELIS loads only its serverless entry (`@yakult-green-tea/qq-music-api/serverless`, `dist/src/serverless/index.js`) lazily in the main process, when the switched-off-by-default QQ Music source is first used, and calls its `handleRequest(request, env)` in process. The package root (`dist/src/app.js`), which starts a Koa server as an import side effect, is never required; a test replaces `net.Server.prototype.listen` while the entry loads and checks that no Koa module is loaded (see `electron/online/qq/loader.ts`, `tests/electron/online-provider-qq.test.cjs`).
- Its session secret is passed per call in the `env` argument, never through `process.env`; the package's console logger is silenced except for warning event names.
- The source uses the package's knowledge of QQ's formats (route names, the sealed-session refresh window, QR states, file-name prefixes and cover addresses); files that rely on it say so in their header: `electron/online/providers/qq.ts`, `electron/online/qq/normalize.ts`.
- Its declared runtime dependencies (`axios`, `koa`, `koa-bodyparser`, `koa-router`, `koa-static`, `ws`, `zod`, with theirs) are installed with it as resolved in `pnpm-lock.yaml`; the serverless entry loads none of the Koa or `ws` modules. These seven are MIT; their own dependencies are counted in the licence table under "Node / Electron dependencies" but were not reviewed one by one.
