import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'web/public');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIcon(size, maskable) {
  const buf = Buffer.alloc(size * size * 4);
  const bg = [11, 15, 23, 255];
  const border = [30, 41, 59, 255];
  const emerald = [16, 185, 129, 255];
  const white = [248, 250, 252, 255];

  const setPixel = (x, y, c) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    buf[idx] = c[0];
    buf[idx + 1] = c[1];
    buf[idx + 2] = c[2];
    buf[idx + 3] = c[3];
  };

  const fillRect = (x0, y0, w, h, c) => {
    const x1 = Math.round(x0 + w);
    const y1 = Math.round(y0 + h);
    for (let y = Math.round(y0); y < y1; y++) {
      for (let x = Math.round(x0); x < x1; x++) {
        setPixel(x, y, c);
      }
    }
  };

  // Fill background
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      setPixel(x, y, bg);
    }
  }

  // Safe zone scaling: maskable leaves 18% margin per side
  const pad = maskable ? size * 0.18 : size * 0.1;
  const inner = size - pad * 2;
  const u = inner / 100;
  const ox = pad;
  const oy = pad;

  if (!maskable) {
    // Subtle outer border frame
    const t = Math.max(2, Math.round(size * 0.015));
    fillRect(size * 0.06, size * 0.06, size * 0.88, t, border);
    fillRect(size * 0.06, size * 0.94 - t, size * 0.88, t, border);
    fillRect(size * 0.06, size * 0.06, t, size * 0.88, border);
    fillRect(size * 0.94 - t, size * 0.06, t, size * 0.88, border);
  }

  // Corner scanner brackets
  const arm = 22 * u;
  const thick = Math.max(3, 6 * u);
  // Top-left
  fillRect(ox + 8 * u, oy + 8 * u, arm, thick, emerald);
  fillRect(ox + 8 * u, oy + 8 * u, thick, arm, emerald);
  // Top-right
  fillRect(ox + 92 * u - arm, oy + 8 * u, arm, thick, emerald);
  fillRect(ox + 92 * u - thick, oy + 8 * u, thick, arm, emerald);
  // Bottom-left
  fillRect(ox + 8 * u, oy + 92 * u - thick, arm, thick, emerald);
  fillRect(ox + 8 * u, oy + 92 * u - arm, thick, arm, emerald);
  // Bottom-right
  fillRect(ox + 92 * u - arm, oy + 92 * u - thick, arm, thick, emerald);
  fillRect(ox + 92 * u - thick, oy + 92 * u - arm, thick, arm, emerald);

  // Barcode bars
  const bars = [
    [22, 6],
    [33, 4],
    [42, 9],
    [56, 5],
    [66, 12],
  ];
  for (const [bx, bw] of bars) {
    fillRect(ox + bx * u, oy + 26 * u, bw * u, 48 * u, white);
  }

  // Laser scan line across center
  fillRect(ox + 12 * u, oy + 47 * u, 76 * u, Math.max(3, 5 * u), emerald);

  return encodePng(size, size, buf);
}

fs.writeFileSync(path.join(outDir, 'pwa-192x192.png'), drawIcon(192, false));
fs.writeFileSync(path.join(outDir, 'pwa-512x512.png'), drawIcon(512, false));
fs.writeFileSync(path.join(outDir, 'pwa-maskable-512x512.png'), drawIcon(512, true));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), drawIcon(180, false));
console.log('Generated PWA PNG icons in web/public/');
