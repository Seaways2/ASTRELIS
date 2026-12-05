// Custom background import (electron/backgroundImport.ts): pictures bigger than
// the largest display are scaled down on import; anything unsafe to re-encode
// is copied unchanged. The nativeImage step needs Electron, so these tests stop
// at the decisions taken before it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readImageHeader, displayNeed, downscaleSize, resizeBackgroundImage, MAX_DECODE_PIXELS } = require("../../dist-electron/backgroundImport.js");

const chunk = (type, data = Buffer.alloc(0)) => {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
};
const png = (width, height, extra = []) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", Buffer.alloc(4)), chunk("IEND")]);
};
const segment = (marker, data) => {
  const head = Buffer.from([0xff, marker, 0, 0]); head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
};
const exif = (orientation, little = true) => {
  const tiff = Buffer.alloc(26);
  tiff.write(little ? "II" : "MM", 0, "latin1");
  const u16 = (value, at) => little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at);
  const u32 = (value, at) => little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at);
  u16(42, 2); u32(8, 4); u16(1, 8);
  u16(0x0112, 10); u16(3, 12); u32(1, 14); u16(orientation, 18);
  return segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]));
};
const jpeg = (width, height, extra = []) => {
  const sof = Buffer.alloc(6); sof[0] = 8; sof.writeUInt16BE(height, 1); sof.writeUInt16BE(width, 3); sof[5] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from("JFIF\0", "latin1")), ...extra, segment(0xc0, sof), Buffer.from([0xff, 0xda])]);
};

test("PNG and JPEG headers give the size without decoding", () => {
  assert.deepEqual(readImageHeader(png(7680, 4320)), { width: 7680, height: 4320, orientation: 1, animated: false });
  assert.equal(readImageHeader(png(800, 600, [chunk("acTL", Buffer.alloc(8))])).animated, true, "an APNG keeps its frames");
  assert.deepEqual(readImageHeader(jpeg(6000, 4000)), { width: 6000, height: 4000, orientation: 1, animated: false });
  assert.equal(readImageHeader(jpeg(6000, 4000, [exif(6)])).orientation, 6);
  assert.equal(readImageHeader(jpeg(6000, 4000, [exif(8, false)])).orientation, 8, "big-endian EXIF");
  // 2.19.0 review: an XMP APP1 after the EXIF one (Photoshop, Lightroom, phones) kept resetting it to 1.
  const xmp = segment(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1"));
  assert.equal(readImageHeader(jpeg(6000, 4000, [exif(6), xmp])).orientation, 6, "EXIF then XMP");
  assert.equal(readImageHeader(jpeg(6000, 4000, [xmp, exif(3)])).orientation, 3, "XMP then EXIF");
  assert.equal(readImageHeader(Buffer.from("RIFF....WEBPVP8 ", "latin1")), null);
  assert.equal(readImageHeader(Buffer.alloc(0)), null);
});

test("the target just covers the widest and the tallest display", () => {
  const need = displayNeed([{ size: { width: 1707, height: 960 }, scaleFactor: 2.25 }, { size: { width: 1080, height: 1920 }, scaleFactor: 1 }]);
  assert.deepEqual(need, { width: 3841, height: 2160 });
  assert.deepEqual(displayNeed([]), { width: 3840, height: 2160 });
  assert.deepEqual(downscaleSize(7680, 4320, { width: 3840, height: 2160 }), { width: 3840, height: 2160 });
  // A tall picture still covers the width; a wide one the height.
  assert.deepEqual(downscaleSize(6000, 12000,{ width: 3840, height: 2160 }), { width: 3840, height: 7680 });
  assert.deepEqual(downscaleSize(12000, 3000, { width: 3840, height: 2160 }), { width: 8640, height: 2160 });
  assert.equal(downscaleSize(3840, 2160, { width: 3840, height: 2160 }), null, "already the screen size");
  assert.equal(downscaleSize(4096, 2304, { width: 3840, height: 2160 }), null, "under 10% to gain");
  assert.equal(downscaleSize(1920, 1080, { width: 3840, height: 2160 }), null, "never scaled up");
});

test("pictures unsafe to re-encode are copied unchanged", async () => {
  const need = { width: 1920, height: 1080 };
  assert.equal(await resizeBackgroundImage(jpeg(6000, 4000, [exif(6)]), ".jpg", need), null, "EXIF rotation would be lost");
  assert.equal(await resizeBackgroundImage(png(6000, 4000, [chunk("acTL", Buffer.alloc(8))]), ".png", need), null, "animated PNG");
  assert.equal(await resizeBackgroundImage(png(10000, 10000), ".png", need), null, `over ${MAX_DECODE_PIXELS} pixels`);
  assert.equal(await resizeBackgroundImage(png(1920, 1080), ".png", need), null, "small enough");
  assert.equal(await resizeBackgroundImage(png(6000, 4000), ".webp", need), null, "WebP, BMP and GIF are not re-encoded here");
  assert.equal(await resizeBackgroundImage(Buffer.from("not an image"), ".jpg", need), null);
});

test("the main process gets a turn of the event loop between the nativeImage steps", () => {
  const module = fs.readFileSync(path.join(__dirname, "../../electron/backgroundImport.ts"), "utf8").replace(/\r\n/g, "\n");
  const body = module.slice(module.indexOf("export async function resizeBackgroundImage"), module.indexOf("export async function copyBackgroundImage"));
  const decode = body.indexOf("nativeImage.createFromBuffer"), resize = body.indexOf("image.resize("), encode = body.indexOf("resized.toPNG()");
  assert.ok(decode > 0 && resize > decode && encode > resize);
  assert.ok(body.slice(0, decode).includes("await yieldToEventLoop();"), "before the decode");
  assert.ok(body.slice(decode, resize).includes("await yieldToEventLoop();"), "before the resize");
  assert.ok(body.slice(resize, encode).includes("await yieldToEventLoop();"), "before the encode");
  assert.match(body, /quality: "better"/);
  assert.match(module, /await resizeBackgroundImage\(data, extension, displayNeed\(screen\.getAllDisplays\(\)\)\)/);
});

test("both import paths go through the downscaling copy and keep originals", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../electron/ipc/appearanceIpc.ts"), "utf8");
  assert.match(source, /await copyBackgroundImage\(sourcePath, temporaryPath\);/);
  assert.match(source, /await copyBackgroundImage\(source,target\);/);
  assert.doesNotMatch(source, /copyFile\(/, "no plain copy left in the handlers");
  const module = fs.readFileSync(path.join(__dirname, "../../electron/backgroundImport.ts"), "utf8");
  assert.match(module, /await fs\.promises\.writeFile\(target, resized\)/);
  assert.match(module, /await fs\.promises\.copyFile\(source, target\)/);
  assert.doesNotMatch(module, /writeFile\(source/);
});
