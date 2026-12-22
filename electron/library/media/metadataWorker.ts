// Runs in its own process (see MetadataProcess): parses the tags of audio files,
// so a damaged or hostile file can only take this process down, not the app.
import { importEsm } from "../../online/esmImport";
import { METADATA_HEARTBEAT_MS, type AudioTags, type MetadataReply, type MetadataRequest } from "./metadataProtocol";

const port = process.parentPort;

async function read({ filePath, options }: MetadataRequest): Promise<AudioTags> {
  const { parseFile } = await importEsm<typeof import("music-metadata")>("music-metadata");
  const { common, format } = await parseFile(filePath, options);
  // A picture is a view into a larger buffer, and sending a view sends all of it.
  if (common.picture) common.picture = common.picture.map(picture => ({ ...picture, data: picture.data.slice() }));
  return { common, format };
}

// Goes on while a file is slow to arrive and stops when the parser is stuck in a
// loop, which is how the app tells the two apart.
setInterval(() => port.postMessage({ alive: true } satisfies MetadataReply), METADATA_HEARTBEAT_MS);

port.on("message", ({ data }: { data: MetadataRequest }) => {
  void read(data).then<MetadataReply, MetadataReply>(
    tags => ({ id: data.id, tags }),
    (error: unknown) => ({
      id: data.id,
      error: {
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
        code: (error as NodeJS.ErrnoException | undefined)?.code
      }
    })
  ).then(reply => port.postMessage(reply));
});
