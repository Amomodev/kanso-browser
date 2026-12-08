import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

const WIDTH = 256;
const HEIGHT = 256;

// Precompute CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Signed distance function for rounded rectangle (squircle-like)
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function blendPixel(rgba, offset, r, g, b, alpha) {
  const a = clamp01(alpha);
  const inv = 1 - a;
  rgba[offset] = Math.round(rgba[offset] * inv + r * a);
  rgba[offset + 1] = Math.round(rgba[offset + 1] * inv + g * a);
  rgba[offset + 2] = Math.round(rgba[offset + 2] * inv + b * a);
  const dstA = rgba[offset + 3] / 255;
  const outA = a + dstA * inv;
  rgba[offset + 3] = Math.round(outA * 255);
}

// Render 256x256 RGBA image: matte #18181b squircle with subtle rim + crisp light Zen circle & dot
const raw = Buffer.alloc(HEIGHT * (1 + WIDTH * 4));
const cx = WIDTH / 2;
const cy = HEIGHT / 2;

for (let y = 0; y < HEIGHT; y++) {
  const rowOffset = y * (1 + WIDTH * 4);
  raw[rowOffset] = 0; // PNG filter type 0 (None)

  for (let x = 0; x < WIDTH; x++) {
    const px = x + 0.5 - cx;
    const py = y + 0.5 - cy;
    const idx = rowOffset + 1 + x * 4;

    // Outer squircle background
    const boxDist = sdRoundedBox(px, py, 114, 114, 52);
    const bgAlpha = 1 - smoothstep(-1.0, 1.0, boxDist);
    if (bgAlpha <= 0) {
      raw[idx] = 0;
      raw[idx + 1] = 0;
      raw[idx + 2] = 0;
      raw[idx + 3] = 0;
      continue;
    }

    // Subtle vertical studio gradient from #202025 to #141417
    const t = clamp01((y - 14) / 228);
    const baseR = Math.round(32 * (1 - t) + 20 * t);
    const baseG = Math.round(32 * (1 - t) + 20 * t);
    const baseB = Math.round(37 * (1 - t) + 23 * t);

    raw[idx] = baseR;
    raw[idx + 1] = baseG;
    raw[idx + 2] = baseB;
    raw[idx + 3] = Math.round(bgAlpha * 255);

    // Delicate inner hairline border
    const borderDist = Math.abs(boxDist + 2.0);
    const borderAlpha = (1 - smoothstep(0.0, 1.5, borderDist)) * 0.16 * bgAlpha;
    if (borderAlpha > 0) {
      blendPixel(raw, idx, 255, 255, 255, borderAlpha);
    }

    // Minimal Zen Enso / geometric ring with subtle open gap at top-right (around -40 deg)
    const r = Math.hypot(px, py);
    const angle = Math.atan2(py, px); // [-pi, pi]
    const ringRadius = 56;
    const ringWidth = 10.5;
    const ringDist = Math.abs(r - ringRadius) - ringWidth * 0.5;
    let ringAlpha = 1 - smoothstep(-1.0, 1.0, ringDist);

    // Subtle architectural break in the ring at upper-right (~ -0.68 rad)
    let angleDiff = Math.abs(angle - (-0.68));
    if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;
    const gapMask = smoothstep(0.16, 0.30, angleDiff);
    ringAlpha *= gapMask;

    if (ringAlpha > 0) {
      blendPixel(raw, idx, 238, 238, 242, ringAlpha * 0.94);
    }

    // Inner precision concentric ring (hairline)
    const innerRingDist = Math.abs(r - 30) - 1.5;
    const innerRingAlpha = (1 - smoothstep(-0.8, 0.8, innerRingDist)) * 0.25;
    if (innerRingAlpha > 0) {
      blendPixel(raw, idx, 212, 212, 220, innerRingAlpha);
    }

    // Central calm focal point
    const dotDist = r - 9.5;
    const dotAlpha = 1 - smoothstep(-1.0, 1.0, dotDist);
    if (dotAlpha > 0) {
      blendPixel(raw, idx, 236, 236, 240, dotAlpha * 0.96);
    }
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(WIDTH, 0);
ihdr.writeUInt32BE(HEIGHT, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const idat = zlib.deflateSync(raw, { level: 9 });
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngBuffer = Buffer.concat([
  pngSignature,
  makeChunk('IHDR', ihdr),
  makeChunk('IDAT', idat),
  makeChunk('IEND', Buffer.alloc(0)),
]);

const pngPath = path.join(assetsDir, 'icon.png');
fs.writeFileSync(pngPath, pngBuffer);

// Wrap 256x256 PNG into valid Windows .ico container (PNG-compressed entry)
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // image type: 1 = icon
icoHeader.writeUInt16LE(1, 4); // count: 1 image

const dirEntry = Buffer.alloc(16);
dirEntry[0] = 0; // 0 represents 256px width
dirEntry[1] = 0; // 0 represents 256px height
dirEntry[2] = 0; // palette count
dirEntry[3] = 0; // reserved
dirEntry.writeUInt16LE(1, 4); // color planes
dirEntry.writeUInt16LE(32, 6); // bits per pixel
dirEntry.writeUInt32LE(pngBuffer.length, 8); // image data size
dirEntry.writeUInt32LE(6 + 16, 12); // offset of image data

const icoPath = path.join(assetsDir, 'icon.ico');
fs.writeFileSync(icoPath, Buffer.concat([icoHeader, dirEntry, pngBuffer]));

console.log(`Generated ${pngPath} (${pngBuffer.length} bytes) and ${icoPath}`);
