// 生成自有图标（纯 Node，无第三方依赖）：resources/icon.png(256) 与 build/icon.ico。
// 仅供 AgentDesk 自身使用，不包含任何受版权保护的素材。
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const SIZE = 256;

const BG = [79, 70, 229]; // indigo #4F46E5
const FG = [255, 255, 255];

function pixel(x, y) {
  const cx = SIZE / 2;
  const cy = SIZE / 2;
  const r = Math.hypot(x - cx, y - cy);
  const rounded = (() => {
    // rounded-square background mask
    const margin = 12;
    const rr = 46;
    const lo = margin;
    const hi = SIZE - margin;
    const inX = x >= lo && x <= hi;
    const inY = y >= lo && y <= hi;
    if (!inX || !inY) return false;
    // corners
    const corners = [
      [lo + rr, lo + rr],
      [hi - rr, lo + rr],
      [lo + rr, hi - rr],
      [hi - rr, hi - rr],
    ];
    for (const [ccx, ccy] of corners) {
      if ((x < lo + rr && y < lo + rr && ccx === lo + rr && ccy === lo + rr) ||
          (x > hi - rr && y < lo + rr && ccx === hi - rr && ccy === lo + rr) ||
          (x < lo + rr && y > hi - rr && ccx === lo + rr && ccy === hi - rr) ||
          (x > hi - rr && y > hi - rr && ccx === hi - rr && ccy === hi - rr)) {
        if (Math.hypot(x - ccx, y - ccy) > rr) return false;
      }
    }
    return true;
  })();
  if (!rounded) return [0, 0, 0, 0];
  // white donut
  if (r <= 78) {
    if (r >= 44) return [...FG, 255];
    return [...BG, 255];
  }
  return [...BG, 255];
}

function makePng() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  let o = 0;
  for (let y = 0; y < SIZE; y += 1) {
    raw[o++] = 0; // filter none
    for (let x = 0; x < SIZE; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
      raw[o++] = a;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c;
}

function makeIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type icon
  header.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry[0] = 0; // width 256
  entry[1] = 0; // height 256
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset
  return Buffer.concat([header, entry, png]);
}

const png = makePng();
fs.mkdirSync(path.join(root, 'resources'), { recursive: true });
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.writeFileSync(path.join(root, 'resources', 'icon.png'), png);
fs.writeFileSync(path.join(root, 'build', 'icon.ico'), makeIco(png));
console.log(`icon generated: ${png.length} bytes`);
