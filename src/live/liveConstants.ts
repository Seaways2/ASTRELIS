/** electron/liveOutput/liveOutputProtocol.ts LIVE_OUTPUT_DEFAULT_PORT: the link saved in OBS. */
export const LIVE_OUTPUT_DEFAULT_PORT = 41800;
/** The OBS browser source link for the visualizer. */
export const liveVisualizerUrl = (port: number) => `http://127.0.0.1:${port}/live/visualizer`;
