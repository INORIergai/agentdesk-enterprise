// 生成 Bluejay 品牌图标（纯 Node，无第三方依赖）：resources/icon.png(256) 与 build/icon.ico。
// 几何折面蓝松鸦，与 admin-web / renderer 的 BluejayMark 同源（viewBox 256×256）。
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const SIZE = 256;
const SS = 4; // 4×4 supersampling

const hex = (h) => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

const BG = hex('#0F172A');
const BORDER = hex('#38BDF8');

/** 与 BluejayMark 一致的折面多边形（按绘制顺序）。 */
const POLYGONS = [
  ['104,148 48,194 68,202 114,162', '#0F172A'],
  ['104,148 56,184 74,186 112,158', '#2563EB'],
  ['82,166 56,184 68,186 92,168', '#38BDF8'],
  ['154,112 164,140 144,174 114,178 96,158 122,124', '#E2E8F0'],
  ['144,174 114,178 96,158 124,158', '#CBD5E1'],
  ['142,108 106,122 86,154 128,148', '#2563EB'],
  ['134,118 96,136 86,154 120,148', '#38BDF8'],
  ['128,148 86,154 74,174 116,166', '#0F172A'],
  ['118,144 92,152 84,162 112,156', '#F8FAFC'],
  ['142,74 102,46 122,78', '#1D4ED8'],
  ['148,72 118,40 132,76', '#2563EB'],
  ['154,74 134,46 144,78', '#38BDF8'],
  ['126,82 152,70 176,84 172,108 148,118 122,108', '#2563EB'],
  ['152,70 176,84 156,88 138,78', '#38BDF8'],
  ['172,94 156,92 142,104 152,116 170,108', '#F8FAFC'],
  ['142,104 132,108 146,124 162,118 152,114', '#0F172A'],
  ['174,85 208,97 173,99', '#0F172A'],
  ['173,99 200,99 172,106', '#334155'],
].map(([points, color]) => ({
  pts: points.split(' ').map((p) => p.split(',').map(Number)),
  rgb: hex(color),
}));

const EYES = [
  { cx: 158, cy: 92, r: 4.6, rgb: hex('#0F172A') },
  { cx: 159.6, cy: 90.4, r: 1.6, rgb: hex('#F8FAFC') },
];

function inPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 圆角方形背景遮罩（与 SVG 的 x=16,y=16,w=224,h=224,rx=52 对齐）。 */
function inBadge(x, y) {
  const lo = 16;
  const hi = 240;
  const rr = 52;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const corners = [
    [lo + rr, lo + rr],
    [hi - rr, lo + rr],
    [lo + rr, hi - rr],
    [hi - rr, hi - rr],
  ];
  for (const [cx, cy] of corners) {
    const nearX = (cx === lo + rr ? x < cx : x > cx) && Math.abs(x - cx) <= rr;
    const nearY = (cy === lo + rr ? y < cy : y > cy) && Math.abs(y - cy) <= rr;
    if (nearX && nearY && Math.hypot(x - cx, y - cy) > rr) return false;
  }
  return true;
}

/** 背景边缘 1.5px 的天蓝描边，按圆角矩形到边距离近似。 */
function borderMix(x, y) {
  if (!inBadge(x, y)) return null;
  const cx = Math.min(Math.max(x, 68), 188);
  const cy = Math.min(Math.max(y, 68), 188);
  const d = Math.hypot(x - cx, y - cy);
  const edge = 52 - d;
  if (edge > 1.6) return null;
  return 0.24;
}

function sample(x, y) {
  if (!inBadge(x, y)) return [0, 0, 0, 0];
  let rgb = BG;
  const b = borderMix(x, y);
  if (b) {
    rgb = [
      Math.round(BG[0] + (BORDER[0] - BG[0]) * b),
      Math.round(BG[1] + (BORDER[1] - BG[1]) * b),
      Math.round(BG[2] + (BORDER[2] - BG[2]) * b),
    ];
  }
  for (const poly of POLYGONS) {
    if (inPolygon(x, y, poly.pts)) rgb = poly.rgb;
  }
  for (const eye of EYES) {
    if (Math.hypot(x - eye.cx, y - eye.cy) <= eye.r) rgb = eye.rgb;
  }
  return [...rgb, 255];
}

function makePng() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  let o = 0;
  for (let y = 0; y < SIZE; y += 1) {
    raw[o++] = 0; // filter none
    for (let x = 0; x < SIZE; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const [pr, pg, pb, pa] = sample(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
          r += pr * pa;
          g += pg * pa;
          b += pb * pa;
          a += pa;
        }
      }
      const n = SS * SS;
      if (a === 0) {
        raw[o++] = 0;
        raw[o++] = 0;
        raw[o++] = 0;
        raw[o++] = 0;
      } else {
        raw[o++] = Math.round(r / a);
        raw[o++] = Math.round(g / a);
        raw[o++] = Math.round(b / a);
        raw[o++] = Math.round(a / n);
      }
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
console.log(`Bluejay icon generated: ${png.length} bytes`);
