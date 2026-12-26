// Generator ikon PWA tanpa dependensi biner eksternal.
// Menggambar bentuk dengan signed-distance field lalu meng-encode PNG (RGBA).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = path.join(root, 'apps', 'web', 'public');
fs.mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function sdRoundedRect(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - hx + r;
  const qy = Math.abs(py - cy) - hy + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdSegment(px, py, ax, ay, bx, by, radius) {
  const abx = bx - ax, aby = by - ay;
  const t = clamp01(((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t)) - radius;
}

/**
 * Gambar ikon pada koordinat ternormalisasi [0,1] x [0,1].
 * `bleed` = true untuk ikon maskable (latar penuh tanpa sudut membulat).
 */
function renderIcon(size, { bleed = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 3; // supersampling per sumbu
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const u = (x + (sx + 0.5) / SS) / size;
          const v = (y + (sy + 0.5) / SS) / size;
          // Konten ikon ditempatkan pada area aman 0.56 (maskable) / 0.72 (biasa)
          const content = bleed ? 0.66 : 0.78;
          const cu = 0.5 + (u - 0.5) / content;
          const cv = 0.5 + (v - 0.5) / content;

          // Latar: gradien teal → indigo tua
          const t = clamp01(v * 0.65 + u * 0.35);
          let cr = mix(13, 30, t);
          let cg = mix(148, 58, t);
          let cb = mix(136, 138, t);
          let alpha = 1;

          if (!bleed) {
            // Sudut membulat + sedikit margin transparan
            const d = sdRoundedRect(u, v, 0.5, 0.5, 0.46, 0.46, 0.11);
            alpha = 1 - smooth(-0.004, 0.004, d);
          }

          // Cahaya lembut di kiri atas
          const glow = clamp01(1 - Math.hypot(cu - 0.28, cv - 0.22) / 0.62);
          cr += 28 * glow * glow;
          cg += 46 * glow * glow;
          cb += 40 * glow * glow;

          // Dua koin bertumpuk (emas) — koin belakang lebih gelap
          const backCoin = sdCircle(cu, cv, 0.585, 0.405, 0.175);
          const backMask = 1 - smooth(-0.006, 0.006, backCoin);
          if (backMask > 0) {
            const shade = mix(196, 236, clamp01((cv - 0.23) / 0.35));
            cr = mix(cr, 214, backMask);
            cg = mix(cg, mix(150, 188, (shade - 196) / 40), backMask);
            cb = mix(cb, 46, backMask);
          }
          const frontCoin = sdCircle(cu, cv, 0.43, 0.52, 0.22);
          const frontMask = 1 - smooth(-0.006, 0.006, frontCoin);
          if (frontMask > 0) {
            const shade = clamp01((cv - 0.30) / 0.44);
            const ring = Math.abs(frontCoin + 0.036) - 0.013;
            const ringMask = 1 - smooth(-0.006, 0.006, ring);
            let fcR = mix(255, 236, shade);
            let fcG = mix(214, 164, shade);
            let fcB = mix(90, 38, shade);
            fcR = mix(fcR, 180, ringMask * 0.7);
            fcG = mix(fcG, 112, ringMask * 0.7);
            fcB = mix(fcB, 20, ringMask * 0.7);
            cr = mix(cr, fcR, frontMask);
            cg = mix(cg, fcG, frontMask);
            cb = mix(cb, fcB, frontMask);

            // Simbol "panah naik" gelap di tengah koin depan
            const dInner = sdCircle(cu, cv, 0.43, 0.52, 0.22) + 0.058;
            const innerMask = (1 - smooth(-0.006, 0.006, dInner)) * frontMask;
            if (innerMask > 0) {
              const ax = cu - 0.43;
              const ay = cv - 0.52;
              const stem = sdRoundedRect(ax, ay, 0, 0.012, 0.022, 0.085, 0.02);
              const wingL = sdSegment(ax, ay, 0, -0.072, -0.062, -0.01, 0.023);
              const wingR = sdSegment(ax, ay, 0, -0.072, 0.062, -0.01, 0.023);
              const glyph = Math.min(stem, wingL, wingR);
              const glyphMask = 1 - smooth(-0.006, 0.006, glyph);
              cr = mix(cr, 15, glyphMask * innerMask);
              cg = mix(cg, 84, glyphMask * innerMask);
              cb = mix(cb, 78, glyphMask * innerMask);
            }
          }

          // Kilau kecil di koin belakang
          const glint = sdCircle(cu, cv, 0.655, 0.335, 0.026);
          const glintMask = 1 - smooth(-0.006, 0.006, glint);
          cr = mix(cr, 255, glintMask * 0.85);
          cg = mix(cg, 244, glintMask * 0.85);
          cb = mix(cb, 200, glintMask * 0.85);

          // Kilau tipis diagonal pada latar
          const streak = sdRoundedRect(cu, cv, 0.18, 0.86, 0.42, 0.035, 0.03);
          const sMask = (1 - smooth(-0.01, 0.01, streak)) * (1 - alpha) * 0;
          cr = mix(cr, 255, sMask);
          cg = mix(cg, 255, sMask);
          cb = mix(cb, 255, sMask);

          r += cr * alpha;
          g += cg * alpha;
          b += cb * alpha;
          a += alpha;
        }
      }
      const samples = SS * SS;
      const idx = (y * size + x) * 4;
      const av = a / samples;
      // Warna sudah dalam bentuk premultiplied oleh alpha; simpan straight alpha.
      rgba[idx] = av > 0 ? Math.round(Math.min(255, r / a)) : 0;
      rgba[idx + 1] = av > 0 ? Math.round(Math.min(255, g / a)) : 0;
      rgba[idx + 2] = av > 0 ? Math.round(Math.min(255, b / a)) : 0;
      rgba[idx + 3] = Math.round(clamp01(av) * 255);
    }
  }
  return encodePng(size, size, rgba);
}

const outputs = [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  ['icon-maskable-512.png', 512, { bleed: true }],
  ['apple-touch-icon.png', 180, { bleed: true }],
  ['favicon-32.png', 32, {}],
];
for (const [name, size, opts] of outputs) {
  fs.writeFileSync(path.join(outDir, name), renderIcon(size, opts));
  console.log(`Ikon dibuat: public/${name} (${size}px)`);
}

// favicon.svg — versi vektor ringkas dengan motif yang sama.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0d9488"/><stop offset="1" stop-color="#1e3a8a"/>
    </linearGradient>
    <linearGradient id="coin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#e9a52a"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#bg)"/>
  <circle cx="39" cy="25" r="11" fill="#d69a1f"/>
  <circle cx="28" cy="34" r="14" fill="url(#coin)"/>
  <circle cx="28" cy="34" r="11" fill="none" stroke="#c2851a" stroke-width="1.6" opacity=".7"/>
  <path d="M28 42V28m0 0l-6 6m6-6l6 6" fill="none" stroke="#0f544e" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
fs.writeFileSync(path.join(outDir, 'favicon.svg'), svg);
console.log('Ikon dibuat: public/favicon.svg');
