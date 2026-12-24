import { app } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { AUDIO_EXTENSIONS } from "./externalOpenPaths";
import { DecodedAudioCache } from "./library/media/DecodedAudioCache";
import { DirectAudioCache } from "./library/media/DirectAudioCache";
import { WavCodecProbe } from "./library/media/WavCodecProbe";
import { parseAbsolutePath } from "./library/validation/LibraryIpcValidator";
import type { LocalMediaAccessPolicy } from "./security/ElectronSecurity";

const execFileAsync = promisify(execFile);

export interface AudioSourcesDeps {
  findFfmpeg(): string;
  getLocalMediaAccess(): Pick<LocalMediaAccessPolicy, "isAllowedAsync"> | undefined;
  writeLog(level: string, message: string): void;
}

/** Turns a local file into one that can be played: as it is, decoded to a cached WAV, or prepared for direct (HDMI) output. */
export function createAudioSources({ findFfmpeg, getLocalMediaAccess, writeLog }: AudioSourcesDeps) {
  const decodedAudioCache = new DecodedAudioCache(path.join(app.getPath("userData"), "decoded-audio"),
    (sourcePath, outputPath) => execFileAsync(findFfmpeg(), ["-v", "error", "-nostdin", "-y", "-i", sourcePath,
      "-map", "0:a:0", "-threads", "1", "-c:a", "pcm_f32le", "-rf64", "auto", "-f", "wav", outputPath],
    { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 }));
  const audioStreamReport = async (sourcePath: string) => {
    const result = await execFileAsync(findFfmpeg(), ["-hide_banner", "-nostdin", "-i", sourcePath,
      "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
      { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 });
    return result.stderr;
  };
  const wavCodecProbe = new WavCodecProbe(audioStreamReport);
  // An .m4a holds AAC, which Chromium plays, or ALAC, which it cannot decode.
  const m4aCodecProbes = new Map<string, Promise<boolean>>();
  const m4aIsAlac = async (source: string) => {
    try {
      const stat = await fs.promises.stat(source);
      const key = `${source}|${stat.size}|${stat.mtimeMs}`;
      let probe = m4aCodecProbes.get(key);
      if (!probe) {
        probe = audioStreamReport(source).then(report => /Stream #0:\d+[^\r\n]*Audio:\s*alac\b/i.test(report));
        m4aCodecProbes.set(key, probe);
        if (m4aCodecProbes.size > 256) m4aCodecProbes.delete(m4aCodecProbes.keys().next().value!);
        probe.catch(() => { if (m4aCodecProbes.get(key) === probe) m4aCodecProbes.delete(key); });
      }
      return await probe;
    } catch { return false; /* Unprobeable: let Chromium try it, as before. */ }
  };
  // Formats Chromium's decoder cannot play are turned into a cached WAV by
  // ffmpeg. This is the web-playback list: AIFF is here although the native
  // host reads it itself (needsDecodedAudio is the native-host list).
  const ffmpegDecodedExtensions = [".ape", ".dsf", ".wma", ".dts", ".ac3", ".eac3", ".aiff", ".aif", ".wv", ".tta"];
  const directAudioCache = new DirectAudioCache(path.join(app.getPath("userData"), "direct-audio"), async args => {
    try {
      const result = await execFileAsync(findFfmpeg(), args, { windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
      return result.stderr;
    } catch (error) {
      const failure = error as Error & { code?: string | number; signal?: string; stderr?: string };
      const details = String(failure.stderr || failure.message || error).slice(-12000);
      writeLog("AUDIO", `HDMI_PREPARATION_FAILED ${JSON.stringify({ code: failure.code, signal: failure.signal, args, details })}`);
      throw new Error(`HDMI_PREPARATION_FAILED: 音频准备失败（${failure.code ?? failure.signal ?? "unknown"}），请查看 auralis.log 中的详细原因。`);
    }
  });
  const authorisedAudio = async (input: unknown) => {
    const source = parseAbsolutePath(input, "audio source");
    if (!AUDIO_EXTENSIONS.has(path.extname(source).toLowerCase()) || !(await getLocalMediaAccess()?.isAllowedAsync(source)))
      throw new Error("音源未授权 / Audio source is not authorised");
    return source;
  };
  const prepareLocalSource = async (source: string) => {
    const extension = path.extname(source).toLowerCase();
    const decode = ffmpegDecodedExtensions.includes(extension)
      || (extension === ".wav" && await wavCodecProbe.isDts(source))
      || (extension === ".m4a" && await m4aIsAlac(source));
    return decode ? decodedAudioCache.prepare(source) : source;
  };
  const prepareHdmiSource = async (source: string) => {
    const direct = await directAudioCache.prepare(source);
    const analysisPath = direct.codec.startsWith("pcm") ? undefined : await decodedAudioCache.cached(source);
    return { ...direct, analysisPath };
  };
  return { decodedAudioCache, authorisedAudio, prepareLocalSource, prepareHdmiSource };
}
