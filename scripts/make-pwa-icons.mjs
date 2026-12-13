import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint(x, y, size);
      const index = row + 1 + x * 4;
      raw[index] = r;
      raw[index + 1] = g;
      raw[index + 2] = b;
      raw[index + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function mark(x, y, size, maskable) {
  const pad = maskable ? size * 0.12 : 0;
  const nx = (x - pad) / (size - pad * 2);
  const ny = (y - pad) / (size - pad * 2);
  const inside = nx >= 0 && ny >= 0 && nx <= 1 && ny <= 1;
  const background = [20, 20, 22, 255];
  if (!inside) return maskable ? background : [0, 0, 0, 0];
  const radius = 0.18;
  const dx = Math.min(nx, 1 - nx);
  const dy = Math.min(ny, 1 - ny);
  if (dx < radius && dy < radius && (radius - dx) ** 2 + (radius - dy) ** 2 > radius ** 2) {
    return maskable ? background : [0, 0, 0, 0];
  }
  const ink = nx > 0.28 && nx < 0.42 && ny > 0.22 && ny < 0.78;
  const bar = ny > 0.22 && ny < 0.36 && nx > 0.28 && nx < 0.68;
  return ink || bar ? [243, 234, 215, 255] : background;
}

const dir = new URL("../apps/web/public/icons/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("icon-192.png", dir), png(192, (x, y, size) => mark(x, y, size, false)));
writeFileSync(new URL("icon-512.png", dir), png(512, (x, y, size) => mark(x, y, size, false)));
writeFileSync(new URL("icon-maskable-512.png", dir), png(512, (x, y, size) => mark(x, y, size, true)));
writeFileSync(new URL("apple-touch-icon.png", dir), png(180, (x, y, size) => mark(x, y, size, true)));
