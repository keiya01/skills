// 書体のファイルから、どの文字を持っているか(cmap 表)を読む。持っていない字が別の書体で描かれるのを見つけるために使う
import { readFileSync } from 'node:fs';

const files = new Map(), loaded = new Map();
export const addFontFile = (name, path) => files.set(name, path);

function readRanges(path) {
  const b = readFileSync(path);
  const at = b.toString('latin1', 0, 4) === 'ttcf' ? b.readUInt32BE(12) : 0;
  const out = [];
  for (let i = 0; i < b.readUInt16BE(at + 4); i++) {
    const r = at + 12 + i * 16;
    if (b.toString('latin1', r, r + 4) !== 'cmap') continue;
    const cmap = b.readUInt32BE(r + 8);
    for (let j = 0; j < b.readUInt16BE(cmap + 2); j++) {
      const t = cmap + b.readUInt32BE(cmap + 4 + j * 8 + 4), format = b.readUInt16BE(t);
      if (format === 12) for (let g = 0; g < b.readUInt32BE(t + 12); g++) out.push([b.readUInt32BE(t + 16 + g * 12), b.readUInt32BE(t + 20 + g * 12)]);
      else if (format === 4) {
        const n = b.readUInt16BE(t + 6), ends = t + 14, starts = ends + n + 2, deltas = starts + n, offsets = deltas + n;
        for (let s = 0; s < n; s += 2) {
          const from = b.readUInt16BE(starts + s), to = b.readUInt16BE(ends + s), off = b.readUInt16BE(offsets + s);
          if (from === 0xffff) continue;
          if (!off) { out.push([from, to]); continue; }
          for (let c = from; c <= to; c++) if (b.readUInt16BE(offsets + s + off + (c - from) * 2)) out.push([c, c]);
        }
      }
    }
  }
  return out;
}

/** 書体がその文字を持つか。ファイルが分からない書体では null */
export function hasChar(font, char) {
  if (!files.has(font)) return null;
  if (!loaded.has(font)) {
    const set = new Set();
    try { for (const [a, z] of readRanges(files.get(font))) for (let c = a; c <= z; c++) set.add(c); } catch { /* 読めない形式は調べない */ }
    loaded.set(font, set);
  }
  const set = loaded.get(font);
  return set.size ? set.has(char.codePointAt(0)) : null;
}
