import type { IAudioMetadata, IOptions } from "music-metadata";

/** The parts of a parsed file that the app reads; only these cross the process boundary. */
export type AudioTags = Pick<IAudioMetadata, "common" | "format">;
export type AudioTagOptions = Pick<IOptions, "duration" | "skipCovers">;

export interface MetadataReader {
  /** Aborting the signal rejects at once with METADATA_CANCELLED. */
  parseFile(filePath: string, options?: AudioTagOptions, signal?: AbortSignal): Promise<AudioTags>;
}

export interface MetadataRequest { id: number; filePath: string; options?: AudioTagOptions }
/** How often the reader says it is alive while the app waits for it. */
export const METADATA_HEARTBEAT_MS = 5_000;
export type MetadataReply =
  /** `progressed`: the files that delivered data since the last heartbeat. */
  | { alive: true; progressed?: number[] }
  | { id: number; tags: AudioTags }
  | { id: number; error: { name: string; message: string; code?: string } };

/** Files read at the same time, and files given up on that may still hold a thread. */
export const METADATA_MAX_RUNNING = 12;
export const METADATA_MAX_ABANDONED = 4;
/**
 * The reader's environment. A read that never returns keeps its thread, and
 * with Node's usual four threads a few such files would stop all the others.
 */
export const metadataEnvironment = () =>
  ({ ...process.env, UV_THREADPOOL_SIZE: String(METADATA_MAX_RUNNING + METADATA_MAX_ABANDONED) });
