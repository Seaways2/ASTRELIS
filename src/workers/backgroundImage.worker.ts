import { backgroundPrepareSize, blurPadding, preparedBlurRadius } from "../utils/backgroundDisplay";

/**
 * Prepares a custom background once per picture and blur, off the page's
 * thread: scaled to just cover the screen and, when asked, blurred with the
 * canvas filter (edge pixels repeated first so the borders keep their colour).
 * The window then shows a plain, already blurred image: no live CSS blur on a
 * 4K window, and the crossfade only animates opacity.
 */
export interface BackgroundImageRequest {
  id: number;
  blob: Blob;
  blur: number;
  /** An animated picture (GIF): shown as it is unless it is to be blurred. */
  animated: boolean;
  screenWidth: number;
  screenHeight: number;
  screenCssWidth: number;
  screenCssHeight: number;
}
/** Drops a request that has not started yet (the page no longer wants it). */
export interface BackgroundImageCancel { cancel: number }
export type BackgroundImageMessage = BackgroundImageRequest | BackgroundImageCancel;
export interface BackgroundImageResult {
  id: number;
  /** The prepared picture, or null when the original can be shown as it is. */
  blob: Blob | null;
  /** The original's size (the prepared one has the same shape). */
  width: number;
  height: number;
  /** A small unblurred copy for face detection. */
  face?: ImageBitmap;
  error?: string;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<BackgroundImageMessage>) => void) | null;
  postMessage(message: BackgroundImageResult, transfer?: Transferable[]): void;
}
const scope = globalThis as unknown as WorkerScope;
const FACE_EDGE = 640;

async function prepare(request: BackgroundImageRequest): Promise<{ result: BackgroundImageResult; transfer: Transferable[] }> {
  const source = await createImageBitmap(request.blob);
  try {
    const { width, height } = source;
    const faceScale = Math.min(1, FACE_EDGE / Math.max(width, height));
    const face = await createImageBitmap(source, {
      resizeWidth: Math.max(1, Math.round(width * faceScale)), resizeHeight: Math.max(1, Math.round(height * faceScale)), resizeQuality: "medium"
    });
    const blurred = request.blur > 0;
    const size = backgroundPrepareSize(width, height, request.screenWidth, request.screenHeight, blurred);
    // Close enough to the screen already and nothing to blur: show the original file.
    if (!size || (!blurred && (request.animated || size.scale > .8))) return { result: { id: request.id, blob: null, width, height, face }, transfer: [face] };
    const radius = preparedBlurRadius(request.blur, size, request.screenCssWidth, request.screenCssHeight);
    const pad = blurPadding(radius);
    const scaled = await createImageBitmap(source, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
    try {
      const canvas = new OffscreenCanvas(size.width, size.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      if (pad > 0) {
        // Repeat the edge pixels around the picture, then blur it into the canvas.
        const padded = new OffscreenCanvas(size.width + pad * 2, size.height + pad * 2);
        const edges = padded.getContext("2d");
        if (!edges) throw new Error("no 2d context");
        const w = size.width, h = size.height;
        edges.drawImage(scaled, pad, pad);
        edges.drawImage(scaled, 0, 0, 1, h, 0, pad, pad, h);
        edges.drawImage(scaled, w - 1, 0, 1, h, pad + w, pad, pad, h);
        edges.drawImage(scaled, 0, 0, w, 1, pad, 0, w, pad);
        edges.drawImage(scaled, 0, h - 1, w, 1, pad, pad + h, w, pad);
        edges.drawImage(scaled, 0, 0, 1, 1, 0, 0, pad, pad);
        edges.drawImage(scaled, w - 1, 0, 1, 1, pad + w, 0, pad, pad);
        edges.drawImage(scaled, 0, h - 1, 1, 1, 0, pad + h, pad, pad);
        edges.drawImage(scaled, w - 1, h - 1, 1, 1, pad + w, pad + h, pad, pad);
        context.filter = `blur(${radius.toFixed(2)}px)`;
        context.drawImage(padded, -pad, -pad);
        context.filter = "none";
      } else context.drawImage(scaled, 0, 0);
      // WebP keeps transparency, decodes quickly and stays small.
      const blob = await canvas.convertToBlob({ type: "image/webp", quality: .9 });
      return { result: { id: request.id, blob, width, height, face }, transfer: [face] };
    } finally { scaled.close(); }
  } finally { source.close(); }
}

// One picture at a time: several full-size decodes and encodes at once (a blur
// slider paused a few times) would only slow each other down.
const queue: BackgroundImageRequest[] = [];
let busy = false;
function pump() {
  if (busy) return;
  const request = queue.shift();
  if (!request) return;
  busy = true;
  void prepare(request).then(
    ({ result, transfer }) => scope.postMessage(result, transfer),
    error => scope.postMessage({ id: request.id, blob: null, width: 0, height: 0, error: error instanceof Error ? error.message : String(error) })
  ).finally(() => {
    busy = false;
    pump();
  });
}

scope.onmessage = ({ data }) => {
  if ("cancel" in data) {
    const index = queue.findIndex(request => request.id === data.cancel);
    if (index >= 0) queue.splice(index, 1);
    return;
  }
  queue.push(data);
  pump();
};
