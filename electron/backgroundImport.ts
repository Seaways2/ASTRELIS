import fs from "node:fs";
import path from "node:path";
import { nativeImage, screen } from "electron";

/**
 * Custom backgrounds are shown with background-size: cover, so a picture
 * larger than the biggest screen only costs decode time and video memory (an
 * 8K photo decodes to about 130 MB, and the background keeps two layers plus
 * the black-hole lens copy). On import, PNG and JPEG pictures are scaled down
 * to just cover the largest display; the user's original file is never
 * touched. Anything we cannot handle safely is copied unchanged: other
 * formats (WebP, BMP, GIF; the page downsizes those when it shows them), JPEGs
 * with an EXIF rotation (re-encoding drops the tag, the picture would turn),
 * animated PNGs and pictures too big to decode in the main process.
 */

export interface ImageHeader { width: number; height: number; orientation: number; animated: boolean }
export interface PixelSize { width: number; height: number }

/** Above this the decode alone would hold hundreds of MB in the main process. */
export const MAX_DECODE_PIXELS = 50_000_000;
/** Used when no display reports a size (should not happen once the app is ready). */
const FALLBACK_NEED: PixelSize = { width: 3840, height: 2160 };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngHeader(buffer: Buffer): ImageHeader | null {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.toString("latin1", 12, 16) !== "IHDR") return null;
  const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20);
  // An animation control chunk before the first image data marks an APNG.
  let animated = false;
  for (let offset = 8; offset + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") { animated = true; break; }
    if (type === "IDAT" || type === "IEND") break;
    offset += 12 + length;
  }
  return { width, height, orientation: 1, animated };
}

function exifOrientation(buffer: Buffer, start: number, end: number): number {
  // "Exif\0\0", then a TIFF header.
  if (end - start < 14 || buffer.toString("latin1", start, start + 6) !== "Exif\0\0") return 1;
  const tiff = start + 6;
  const order = buffer.toString("latin1", tiff, tiff + 2);
  if (order !== "II" && order !== "MM") return 1;
  const little = order === "II";
  const u16 = (at: number) => at + 2 <= end ? (little ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at)) : -1;
  const u32 = (at: number) => at + 4 <= end ? (little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at)) : -1;
  const ifd = tiff + u32(tiff + 4);
  const count = u16(ifd);
  if (ifd <= tiff || count < 0) return 1;
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > end) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function readJpegHeader(buffer: Buffer): ImageHeader | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let orientation = 1;
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    // Fill bytes and markers without a length.
    if (marker === 0xff) { offset++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (marker === 0xda || marker === 0xd9) return null; // image data before any frame header
    const length = buffer.readUInt16BE(offset + 2);
    const start = offset + 4, end = Math.min(buffer.length, offset + 2 + length);
    if (length < 2) return null;
    // Only the EXIF APP1 carries the orientation: an XMP APP1 after it (Photoshop,
    // Lightroom, many phones) must not reset what it found (2.19.0 review).
    if (marker === 0xe1 && buffer.toString("latin1", start, start + 6) === "Exif\0\0") orientation = exifOrientation(buffer, start, end);
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) {
      if (start + 5 > buffer.length) return null;
      return { width: buffer.readUInt16BE(start + 3), height: buffer.readUInt16BE(start + 1), orientation, animated: false };
    }
    offset += 2 + length;
  }
  return null;
}

/** Width, height and EXIF orientation from a PNG or JPEG header, without decoding the picture. */
export function readImageHeader(buffer: Buffer): ImageHeader | null {
  return readPngHeader(buffer) ?? readJpegHeader(buffer);
}

/** The physical pixels a cover-fitted background needs: the widest and the tallest display. */
export function displayNeed(displays: readonly { size: PixelSize; scaleFactor: number }[]): PixelSize {
  let width = 0, height = 0;
  for (const display of displays) {
    const scale = display.scaleFactor > 0 ? display.scaleFactor : 1;
    width = Math.max(width, Math.round(display.size.width * scale));
    height = Math.max(height, Math.round(display.size.height * scale));
  }
  return width > 0 && height > 0 ? { width, height } : FALLBACK_NEED;
}

/**
 * The size that still covers `need` on both axes, or null when the picture is
 * already about that size or smaller (under 10% to gain is not worth a re-encode).
 */
export function downscaleSize(width: number, height: number, need: PixelSize): PixelSize | null {
  if (!(width > 0) || !(height > 0)) return null;
  const factor = Math.max(need.width / width, need.height / height);
  if (!(factor > 0) || factor >= .9) return null;
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

/**
 * Lets the main process answer IPC, media requests and window moves between
 * the synchronous nativeImage steps. nativeImage is only available on the
 * main thread (not in a utility process or worker thread), so the work is
 * split into decode, resize and encode with a turn of the event loop between
 * them and between pictures: no single block lasts the whole picture.
 */
const yieldToEventLoop = () => new Promise<void>(resolve => setImmediate(resolve));

/** The downscaled file contents, or null when the picture should be copied unchanged. */
export async function resizeBackgroundImage(data: Buffer, extension: string, need: PixelSize): Promise<Buffer | null> {
  if (extension !== ".png" && extension !== ".jpg" && extension !== ".jpeg") return null;
  const header = readImageHeader(data);
  if (!header || header.animated || header.orientation !== 1) return null;
  if (header.width * header.height > MAX_DECODE_PIXELS) return null;
  const size = downscaleSize(header.width, header.height, need);
  if (!size) return null;
  await yieldToEventLoop();
  const image = nativeImage.createFromBuffer(data);
  if (image.isEmpty()) return null;
  // The decoder must agree with the header; anything else (a rotation applied
  // by the decoder, a multi-frame file) keeps the original.
  const decoded = image.getSize();
  if (decoded.width !== header.width || decoded.height !== header.height) return null;
  await yieldToEventLoop();
  // "better" is plenty for a reduction to no less than the screen, and
  // cheaper than the Lanczos "best" on a large photo.
  const resized = image.resize({ width: size.width, height: size.height, quality: "better" });
  await yieldToEventLoop();
  const encoded = extension === ".png" ? resized.toPNG() : resized.toJPEG(90);
  return encoded.length > 0 ? encoded : null;
}

/** Copies a background picture into the app's folder, downscaled to the screens when that is safe. */
export async function copyBackgroundImage(source: string, target: string): Promise<void> {
  const extension = path.extname(source).toLowerCase();
  if (extension === ".png" || extension === ".jpg" || extension === ".jpeg") {
    try {
      const data = await fs.promises.readFile(source);
      const resized = await resizeBackgroundImage(data, extension, displayNeed(screen.getAllDisplays()));
      if (resized) {
        await fs.promises.writeFile(target, resized);
        return;
      }
    } catch (error) {
      console.warn("[background] keeping the original size:", error instanceof Error ? error.message : error);
    }
  }
  await fs.promises.copyFile(source, target);
}
