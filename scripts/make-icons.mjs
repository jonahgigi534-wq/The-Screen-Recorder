// Generates the app icon (record-dot glyph on a coral rounded square) entirely
// from code - no image dependencies. Outputs:
//   assets/icon.ico      multi-size icon for the installer/exe/windows
//   assets/icon-256.png  large png (about dialogs etc.)
//   assets/tray.png      32px tray icon
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const assets = path.join(root, "assets");
mkdirSync(assets, { recursive: true });

// Skip if already generated (keeps `npm run build` fast).
if (
  existsSync(path.join(assets, "icon.ico")) &&
  existsSync(path.join(assets, "tray.png")) &&
  existsSync(path.join(assets, "icon-256.png"))
) {
  console.log("icons ok (cached) -> assets/");
  process.exit(0);
}

// ---------- tiny PNG encoder ----------
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- icon drawing (signed distance fields, anti-aliased) ----------
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  const ox = Math.max(dx, 0), oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}
function mix(a, b, t) { return a + (b - a) * t; }
function coverage(dist, aa) { return Math.min(1, Math.max(0, 0.5 - dist / aa)); }

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = Math.max(1, size / 128); // anti-alias width in px
  const c = size / 2;
  const half = size * 0.5 * 0.94; // small margin so the shape breathes
  const corner = size * 0.24;
  const ringR = size * 0.30;
  const dotR = size * 0.155;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5, py = y + 0.5;
      const i = (y * size + x) * 4;
      const bg = coverage(sdRoundRect(px, py, c, c, half, half, corner), aa);
      if (bg <= 0) { buf[i + 3] = 0; continue; }
      // coral gradient, slightly darker toward the bottom
      const t = py / size;
      let r = mix(0xf0, 0xd6, t), g = mix(0x5a, 0x38, t), b = mix(0x5f, 0x42, t);
      // white circle
      const ring = coverage(Math.hypot(px - c, py - c) - ringR, aa);
      r = mix(r, 0xff, ring); g = mix(g, 0xfb, ring); b = mix(b, 0xf7, ring);
      // inner record dot
      const dot = coverage(Math.hypot(px - c, py - c) - dotR, aa);
      r = mix(r, 0xe1, dot); g = mix(g, 0x3b, dot); b = mix(b, 0x43, dot);
      buf[i] = Math.round(r);
      buf[i + 1] = Math.round(g);
      buf[i + 2] = Math.round(b);
      buf[i + 3] = Math.round(bg * 255);
    }
  }
  return buf;
}

// ---------- ICO packing (BMP entries for small sizes, PNG for 256) ----------
function bmpEntry(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR + AND mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4; // bottom-up
      const dst = (y * size + x) * 4;
      xor[dst] = rgba[src + 2];     // B
      xor[dst + 1] = rgba[src + 1]; // G
      xor[dst + 2] = rgba[src];     // R
      xor[dst + 3] = rgba[src + 3]; // A
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(maskRow * size); // all zero: alpha channel drives it
  return Buffer.concat([header, xor, and]);
}

const bmpSizes = [16, 24, 32, 48, 64, 128];
const entries = bmpSizes.map((s) => ({ size: s, data: bmpEntry(s, renderIcon(s)) }));
entries.push({ size: 256, data: encodePng(256, 256, renderIcon(256)) });

const dir = Buffer.alloc(6);
dir.writeUInt16LE(0, 0);
dir.writeUInt16LE(1, 2); // type: icon
dir.writeUInt16LE(entries.length, 4);
let offset = 6 + entries.length * 16;
const dirEntries = [];
for (const e of entries) {
  const d = Buffer.alloc(16);
  d[0] = e.size === 256 ? 0 : e.size;
  d[1] = e.size === 256 ? 0 : e.size;
  d.writeUInt16LE(1, 4);  // planes
  d.writeUInt16LE(32, 6); // bpp
  d.writeUInt32LE(e.data.length, 8);
  d.writeUInt32LE(offset, 12);
  offset += e.data.length;
  dirEntries.push(d);
}
writeFileSync(path.join(assets, "icon.ico"), Buffer.concat([dir, ...dirEntries, ...entries.map((e) => e.data)]));
writeFileSync(path.join(assets, "icon-256.png"), encodePng(256, 256, renderIcon(256)));
writeFileSync(path.join(assets, "tray.png"), encodePng(32, 32, renderIcon(32)));
console.log("icons ok -> assets/");
