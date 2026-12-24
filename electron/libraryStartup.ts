import { app } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { AUDIO_EXTENSIONS } from "./externalOpenPaths";
import { LibraryDerivedIndexCache } from "./library/derived/LibraryDerivedIndexCache";
import { LibraryService } from "./library/LibraryService";
import { cacheArtworkThumbnail } from "./library/media/ArtworkCache";
import type { MetadataReader } from "./library/media/metadataProtocol";
import { VideoLibraryProbe } from "./library/media/VideoLibraryProbe";
import { LibraryMigrator } from "./library/migration/LibraryMigrator";
import { JsonLibraryRepository } from "./library/repository/JsonLibraryRepository";
import { LibraryScanner } from "./library/scanner/LibraryScanner";
import { mediaUrl } from "./mediaUrls";
import { videoExtensions } from "./videoPlayer";

const execFileAsync = promisify(execFile);

function libraryIndexPath() {
  return path.join(app.getPath("userData"), "music-library.json");
}

/** The stored library: its files under userData, their migration from older versions, and the service over them. */
export function openLibrary(writeLog: (level: string, message: string) => void) {
  const libraryStorageDirectory = path.join(app.getPath("userData"), "library-v2");
  const libraryDerivedIndexCache = new LibraryDerivedIndexCache(libraryStorageDirectory);
  const libraryRepository = new JsonLibraryRepository({
    storageDirectory: libraryStorageDirectory,
    legacyPath: libraryIndexPath(),
    retentionCount: 5,
    failpoint(point) {
      if (process.env.AURALIS_LIBRARY_FAILPOINT === "AFTER_TMP_WRITE" && point === "after-temp-sync") {
        throw new Error("Simulated library migration interruption at AFTER_TMP_WRITE");
      }
    }
  });
  const libraryMigrator = new LibraryMigrator(libraryRepository, {
    storageDirectory: libraryStorageDirectory,
    legacyPath: libraryIndexPath()
  });
  const libraryService = new LibraryService(
    libraryRepository,
    event => writeLog("LIBRARY", JSON.stringify(event)),
    undefined,
    libraryMigrator
  );
  return { libraryDerivedIndexCache, libraryService };
}

export interface LibraryScannerDeps {
  findFfmpeg(): string;
  importMusicMetadata(): Promise<MetadataReader>;
}

/** Reads folders into library entries: tags, covers and durations, for sound and video. */
export function createLibraryScanner({ findFfmpeg, importMusicMetadata }: LibraryScannerDeps) {
  const videoLibraryProbe = new VideoLibraryProbe(findFfmpeg(), path.join(app.getPath("userData"), "artwork-cache"), mediaUrl);
  const libraryScanner = new LibraryScanner({
    videoExtensions: new Set(videoExtensions.map(ext => "." + ext)),
    probeVideo: (file, signal) => videoLibraryProbe.probe(file, false, signal),
    ensureCoverThumbnail: async coverUrl => {
      const parsed = (() => { try { return new URL(coverUrl); } catch { return undefined; } })();
      if (!parsed) return;
      if (parsed.protocol !== "auralis-media:" || parsed.hostname !== "local" || parsed.search || parsed.hash) return;
      const coverPath = decodeURIComponent(parsed.pathname.slice(1));
      if (path.isAbsolute(coverPath) && fs.existsSync(coverPath)) await cacheArtworkThumbnail(coverPath);
    },
    artworkDirectory: path.join(app.getPath("userData"), "artwork-cache"),
    mediaUrl,
    metadataLoader: importMusicMetadata,
    probeRawAudio: async sourcePath => {
      const { stderr } = await execFileAsync(findFfmpeg(), ["-hide_banner", "-nostdin", "-i", sourcePath,
        "-map", "0:a:0", "-c:a", "copy", "-frames:a", "1", "-f", "null", "-"],
      { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
      if (!/Stream #0:\d+.*Audio:\s*(dts|ac3|eac3)\b/i.test(stderr)) throw new Error("未识别到有效的 DTS/Dolby 音频流");
      const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
      return { duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : undefined };
    },
    audioExtensions: AUDIO_EXTENSIONS,
    directoryConcurrency: 8,
    metadataConcurrency: 8
  });
  return { videoLibraryProbe, libraryScanner };
}
