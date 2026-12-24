# Video runtime

Pinned Windows x64 mpv build from https://github.com/shinchiro/mpv-winbuild-cmake, one of the builds https://mpv.io/installation/ links to.
See runtime.json for the exact release and SHA256 (also compared against the GitHub asset digest).
mpv.exe is about 115 MiB uncompressed.
That project deletes older builds, so the `url` in runtime.json no longer answers. The setup script then takes the same files, checked by SHA-256, from the published ASTRELIS 2.20.50 installer (about 205 MB, needs 7-Zip). Keep that release online until the pinned build changes.
This is an independent process, controlled through a random local named pipe.
No system installation, registry changes, user mpv configuration, downloaded scripts or updater is used.

Restore binaries with `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-video-engine.ps1`.
Only the executable and its D3D compiler dependency are needed at runtime; mpv.com is a development CLI shim.
Upstream copyright and GPL text are included. The corresponding source is listed in THIRD-PARTY-NOTICES.md.
Full mpv manual: https://mpv.io/manual/stable/.
