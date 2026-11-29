'use strict';

/**
 * Generates the PWA app icons (public/assets/icon-192.png, icon-512.png).
 *
 * A tiny software rasteriser is used so the project keeps zero image
 * dependencies: rounded navy tile + white graduation-cap mark + accent bar.
 *
 * Usage: node scripts/generate-icons.js
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const NAVY = [20, 43, 74];
const BLUE = [52, 120, 212];
const WHITE = [255, 255, 255];

function crc32(buffer) {
  let crc = ~0;
  for (let index = 0; index < buffer.length; index += 1) {
    crc ^= buffer[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

function pointInPolygon(x, y, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[previous];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(x - x1, y - y1);
  let t = ((x - x1) * dx + (y - y1) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

function scalePoints(points, scale) {
  return points.map(([x, y]) => [x * scale, y * scale]);
}

function render(size) {
  const scale = size / 512;
  const radius = 108 * scale;

  // Mark geometry, authored on a 512x512 canvas then scaled.
  const cap = scalePoints([[256, 128], [400, 200], [256, 272], [112, 200]], scale);
  const body = scalePoints([[186, 226], [326, 226], [306, 292], [206, 292]], scale);

  const bar = {
    x1: 196 * scale,
    y1: 340 * scale,
    x2: 316 * scale,
    y2: 340 * scale,
    thickness: 18 * scale,
  };

  const tassel = {
    x1: 392 * scale,
    y1: 214 * scale,
    x2: 406 * scale,
    y2: 284 * scale,
    thickness: 12 * scale,
  };

  const knot = { x: 406 * scale, y: 296 * scale, r: 18 * scale };

  const pixels = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      let color = [0, 0, 0, 0];

      const nearestX = Math.max(radius, Math.min(x, size - radius));
      const nearestY = Math.max(radius, Math.min(y, size - radius));
      const inCornerRegion = x < radius || x > size - radius || y < radius || y > size - radius;
      const insideTile = inCornerRegion
        ? Math.hypot(x - nearestX, y - nearestY) <= radius
        : true;

      if (insideTile) {
        color = [...NAVY, 255];

        if (pointInPolygon(x, y, body)) color = [...WHITE, 255];
        if (pointInPolygon(x, y, cap)) color = [...WHITE, 255];

        if (Math.abs(y - bar.y1) <= bar.thickness / 2 && x >= bar.x1 && x <= bar.x2) {
          color = [...BLUE, 255];
        }

        if (distanceToSegment(x, y, tassel.x1, tassel.y1, tassel.x2, tassel.y2) <= tassel.thickness / 2) {
          color = [...WHITE, 255];
        }

        if (Math.hypot(x - knot.x, y - knot.y) <= knot.r) color = [...BLUE, 255];
      }

      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = color[3];
    }
  }

  return pixels;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

function buildPng(size) {
  const pixels = render(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);

  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filter type: none
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const assetsDir = path.join(__dirname, '..', 'public', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

for (const size of [192, 512]) {
  const png = buildPng(size);
  fs.writeFileSync(path.join(assetsDir, `icon-${size}.png`), png);
  console.log(`[icons] wrote public/assets/icon-${size}.png (${(png.length / 1024).toFixed(1)} KB)`);
}