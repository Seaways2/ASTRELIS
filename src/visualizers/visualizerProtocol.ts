import type { MeterSnapshot } from "../types/audio";
import type { VisualizerLayout, VisualizerPointer, VisualizerSceneOptions } from "./visualizerScene";

/**
 * Page → visualizer worker. One worker serves every visualizer canvas (a mode
 * switch mounts a new canvas for its transition); `id` names the canvas.
 */
export type VisualizerWorkerRequest =
  | { type: "attach"; id: number; canvas: OffscreenCanvas }
  | { type: "configure"; id: number; previousStars?: number; options: VisualizerSceneOptions }
  | { type: "layout"; id: number; layout: VisualizerLayout }
  | { type: "lens"; id: number; image?: ImageBitmap }
  | { type: "lensFocus"; id: number; x: number; y: number }
  /** The ASTRELIS lockup mask for scenes that show it (Studio VU); the worker owns and closes it. */
  | { type: "logo"; id: number; image?: ImageBitmap; finishes?: ImageBitmap }
  /** Studio VU's painted panel and pivot cap; the worker owns and closes them. */
  | { type: "panelArt"; id: number; panel: ImageBitmap; cap?: ImageBitmap }
  | { type: "stop"; id: number }
  | { type: "pointer"; id: number; pointer: VisualizerPointer }
  | { type: "detach"; id: number }
  | { type: "audio"; frameId: number; frequency: Uint8Array; meters: MeterSnapshot };

/**
 * Visualizer worker → page. `rest` reports a scene coming to rest after a
 * pause (and waking again), so the page stops and restarts its frame loop.
 */
export type VisualizerWorkerEvent =
  | { type: "ready"; id: number }
  | { type: "fps"; id: number; fps: number }
  | { type: "rest"; id: number; resting: boolean }
  /** The scene cannot draw on this canvas (a GL scene without a usable context); the page shows another mode on a new one. */
  | { type: "failed"; id: number; reason: string }
  /** A rare scene event for the application log; the page writes it to its console as "[visualizer] …". */
  | { type: "note"; id: number; message: string };
