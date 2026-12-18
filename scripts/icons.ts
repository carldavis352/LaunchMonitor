// Draws the app icon (a rocket climbing across a night-sky disc) and writes it as Windows .ico
// files: the web app's favicon and the installer's and tray program's icon. No image tools needed.
//
//   npm run icons
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type RGBA = [number, number, number, number];

const SKY: RGBA = [16, 28, 56, 255];
const BODY: RGBA = [236, 240, 247, 255];
const WINDOW: RGBA = [64, 156, 255, 255];
const FIN: RGBA = [229, 72, 77, 255];
const FLAME: RGBA = [255, 170, 51, 255];

/** The colour at a point of the unit square (y down), or null outside the icon. */
export function shade(x: number, y: number): RGBA | null {
  const cx = x - 0.5;
  const cy = y - 0.5;
  if (cx * cx + cy * cy > 0.5 * 0.5) return null;
  // The rocket points up and to the right: rotate the point into the rocket's own frame,
  // where it stands upright along v (nose at v = -0.36) with u across it.
  const a = Math.PI / 4;
  const u = cx * Math.cos(a) + cy * Math.sin(a);
  const v = -cx * Math.sin(a) + cy * Math.cos(a);
  // Body: a capsule, pointed at the nose.
  const halfWidth = v < -0.2 ? Math.max(0, 0.085 * (1 - (-0.2 - v) / 0.16)) : 0.085;
  const inBody = v > -0.36 && v < 0.2 && Math.abs(u) < halfWidth;
  if (inBody && (u * u + (v + 0.1) * (v + 0.1)) < 0.045 * 0.045) return WINDOW;
  if (inBody) return BODY;
  // Fins: triangles on both sides at the tail.
  if (v > 0.06 && v < 0.24 && Math.abs(u) >= 0.085 && Math.abs(u) < 0.085 + (v - 0.06) * 0.75) return FIN;
  // Flame: a narrowing tongue below the tail.
  if (v >= 0.2 && v < 0.38 && Math.abs(u) < 0.06 * (1 - (v - 0.2) / 0.18)) return FLAME;
  // A few stars.
  for (const [sx, sy] of [[0.25, 0.3], [0.42, 0.86], [0.7, 0.78], [0.62, 0.2]] as const) {
    if ((x - sx) ** 2 + (y - sy) ** 2 < 0.014 ** 2) return BODY;
  }
  return SKY;
}

/** One size, as 32-bit BGRA rows from the bottom up, averaged over 4×4 samples per pixel. */
export function render(size: number): Buffer {
  const out = Buffer.alloc(size * size * 4);
  const n = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, alpha = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const c = shade((px + (sx + 0.5) / n) / size, (py + (sy + 0.5) / n) / size);
          if (!c) continue;
          r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; alpha += c[3];
        }
      }
      const at = ((size - 1 - py) * size + px) * 4;
      if (alpha > 0) {
        out[at] = Math.round(b / alpha);
        out[at + 1] = Math.round(g / alpha);
        out[at + 2] = Math.round(r / alpha);
      }
      out[at + 3] = Math.round(alpha / (n * n));
    }
  }
  return out;
}

/** An .ico of uncompressed 32-bit images, which every Windows tool reads (csc, Inno Setup). */
export function ico(sizes: number[]): Buffer {
  const images = sizes.map((size) => {
    const header = Buffer.alloc(40);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8); // the colour rows and the mask rows
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    const mask = Buffer.alloc((Math.ceil(size / 32) * 4) * size); // all zero: alpha decides
    return Buffer.concat([header, render(size), mask]);
  });
  const dir = Buffer.alloc(6 + 16 * sizes.length);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(sizes.length, 4);
  let offset = dir.length;
  sizes.forEach((size, i) => {
    const e = 6 + 16 * i;
    dir.writeUInt8(size >= 256 ? 0 : size, e);
    dir.writeUInt8(size >= 256 ? 0 : size, e + 1);
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(images[i]!.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += images[i]!.length;
  });
  return Buffer.concat([dir, ...images]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  writeFileSync(join(root, 'client/public/favicon.ico'), ico([16, 32, 48]));
  writeFileSync(join(root, 'installer/launch-monitor.ico'), ico([16, 24, 32, 48, 64, 256]));
  console.log('Wrote client/public/favicon.ico and installer/launch-monitor.ico');
}
