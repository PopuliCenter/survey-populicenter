#!/usr/bin/env node
/**
 * render-dot-background.cjs — latar titik-titik templat Populi sebagai PNG
 * satu slide penuh (theme §3). Hanya modul bawaan Node (zlib, fs).
 *
 *   node scripts/report/render-dot-background.cjs <out.png> [dpi=150]
 *   npm run report:assets   (menulis src/assets/report/bg-dots.png pada 150 dpi)
 *
 * Templat memakai ubin 8×8 px (75 dpi) yang diulang PowerPoint: putih dengan
 * titik #DCE6F2 di (0,0) (4,0) (2,2) (6,2) (0,4) (4,4) (2,6) (6,6) — titik
 * berselang setiap 4/75 in. pptxgenjs tidak bisa mengulang ubin, jadi pola itu
 * dirender sekali ke ukuran slide (10,833 × 7,5 in). Pakai skala bulat saja
 * (150 atau 300 dpi); 96 dpi (skala 1,28) membuat titik tidak rata.
 *
 * Keluaran deterministik (tanpa stempel waktu) sehingga berkas yang di-commit
 * bisa diperiksa ulang: menjalankan skrip lagi menghasilkan byte yang sama.
 */
'use strict';

const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const SLIDE_W_IN = 10.833;
const SLIDE_H_IN = 7.5;
const TILE_DPI = 75;
const DOT = [0xdc, 0xe6, 0xf2];
const BG = [0xff, 0xff, 0xff];
const DOTS = [[0, 0], [4, 0], [2, 2], [6, 2], [0, 4], [4, 4], [2, 6], [6, 6]];

/** CRC-32 PNG (zlib.crc32 tersedia sejak Node 22.2; cadangan tabel untuk Node lama). */
const crc32 = typeof zlib.crc32 === 'function'
  ? (buf) => zlib.crc32(buf) >>> 0
  : (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return (buf) => {
      let c = 0xffffffff;
      for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
  })();

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * PNG RGB latar titik untuk satu slide.
 * @param {number} dpi kelipatan 75 (150 = ukuran titik fisik sama dengan templat)
 * @returns {{png: Buffer, W: number, H: number, dpi: number}}
 */
function renderDots(dpi = 150) {
  if (!Number.isInteger(dpi) || dpi <= 0 || dpi % TILE_DPI !== 0) {
    throw new Error(`dpi harus kelipatan ${TILE_DPI} (mis. 150 atau 300), bukan ${dpi}`);
  }
  const W = Math.round(SLIDE_W_IN * dpi);
  const H = Math.round(SLIDE_H_IN * dpi);
  const s = dpi / TILE_DPI;
  const isDot = new Set(DOTS.map(([x, y]) => `${x},${y}`));
  const stride = W * 3 + 1;
  const raw = Buffer.alloc(stride * H);
  for (let y = 0; y < H; y++) {
    const row = y * stride;
    raw[row] = 0; // filter: none
    const ty = Math.floor(y / s) % 8;
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / s) % 8;
      raw.set(isDot.has(`${tx},${ty}`) ? DOT : BG, row + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const ppm = Math.round(dpi / 0.0254);
  const phys = Buffer.alloc(9);
  phys.writeUInt32BE(ppm, 0);
  phys.writeUInt32BE(ppm, 4);
  phys[8] = 1; // meter
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('pHYs', phys),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { png, W, H, dpi };
}

if (require.main === module) {
  const out = process.argv[2];
  const dpi = Number(process.argv[3] || 150);
  if (!out) {
    console.error('Pemakaian: node scripts/report/render-dot-background.cjs <out.png> [dpi=150]');
    process.exit(2);
  }
  try {
    const { png, W, H } = renderDots(dpi);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, png);
    console.log(JSON.stringify({ out, W, H, DPI: dpi, bytes: png.length }));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { renderDots, SLIDE_W_IN, SLIDE_H_IN, TILE_DPI, DOTS };
