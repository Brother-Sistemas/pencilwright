// Board images: files stored under their content hash, next to the sessions.
// The scene only carries the file name, so undoing and copying between views duplicates nothing.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from './sessions.mjs';

const DIR = path.join(dataDir(path.dirname(fileURLToPath(import.meta.url))), 'sessions', 'images');
export const IMAGE_NAME = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;
export const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
export const MAX_IMAGE = 20 * 1024 * 1024;

// The content decides the type, never the extension. SVG is left out because it can carry scripts.
export function inspectImage(b) {
  const ascii = (from, to) => b.toString('latin1', from, to);
  if (b.length < 26) return null;
  if (ascii(1, 4) === 'PNG' && b[0] === 0x89) return { ext: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return { ext: 'gif', w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' && b.length >= 30) {
    const kind = ascii(12, 16);
    if (kind === 'VP8 ') return { ext: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { ext: 'webp', w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { ext: 'webp', w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 <= b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { ext: 'jpg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += m === 0x01 || (m >= 0xd0 && m <= 0xd9) ? 2 : 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

export function storeImage(data) {
  const info = data.length <= MAX_IMAGE ? inspectImage(data) : null;
  if (!info || !info.w || !info.h) throw new Error('invalid image: use PNG, JPG, GIF or WebP up to 20 MB');
  const src = createHash('sha256').update(data).digest('hex') + '.' + info.ext;
  const file = path.join(DIR, src);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  }
  return { src, w: info.w, h: info.h };
}
export function importImage(file) {
  if (!path.isAbsolute(file)) throw new Error('file: use the absolute path of the image, with forward slashes (C:/screens/login.png)');
  let stat;
  try { stat = fs.statSync(file); } catch { throw new Error(`file: "${file}" not found`); }
  if (!stat.isFile() || stat.size > MAX_IMAGE) throw new Error('file: use an image file up to 20 MB');
  return storeImage(fs.readFileSync(file));
}
export const readImage = name => fs.promises.readFile(path.join(DIR, name));
