import type { IAudioMetadata, IOptions } from "music-metadata";

/** The parts of a parsed file that the app reads; only these cross the process boundary. */
export type AudioTags = Pick<IAudioMetadata, "common" | "format">;
export type AudioTagOptions = Pick<IOptions, "duration" | "skipCovers">;

export interface MetadataReader {
  parseFile(filePath: string, options?: AudioTagOptions): Promise<AudioTags>;
}

export interface MetadataRequest { id: number; filePath: string; options?: AudioTagOptions }
/** How often the reader says it is alive while the app waits for it. */
export const METADATA_HEARTBEAT_MS = 5_000;
export type MetadataReply =
  | { alive: true }
  | { id: number; tags: AudioTags }
  | { id: number; error: { name: string; message: string; code?: string } };
