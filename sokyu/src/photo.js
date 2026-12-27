import { loadImage, createCanvas } from '@napi-rs/canvas';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lum, toHex } from './color.js';

export async function loadPhoto(path) {
  if (!existsSync(path)) throw new Error(`画像が見つかりません: ${path}`);
  if (/\.hei[cf]$/i.test(path)) {
    if (process.platform !== 'darwin') throw new Error('HEICはmacOSでだけ読み込めます。JPEGに変換してください');
    const dir = mkdtempSync(join(tmpdir(), 'sokyu-'));
    try {
      const out = join(dir, 'photo.jpg');
      execFileSync('sips', ['-s', 'format', 'jpeg', path, '--out', out], { stdio: 'ignore' });
      return await loadImage(out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  try { return await loadImage(path); }
  catch { throw new Error(`画像を読み込めません(対応形式: JPEG / PNG / WebP / AVIF / HEIC): ${path}`); }
}

/** 被写体(focus)を枠内の subjectAt に寄せて切り抜く */
export function cropWindow(img, w, h, { focus = [0.5, 0.5], subjectAt = [0.5, 0.5], zoom = 1 }) {
  const s = Math.max(w / img.width, h / img.height) * zoom;
  const cw = w / s, ch = h / s;
  const clamp = (v, max) => Math.min(Math.max(v, 0), max);
  return {
    x: clamp(focus[0] * img.width - subjectAt[0] * cw, img.width - cw),
    y: clamp(focus[1] * img.height - subjectAt[1] * ch, img.height - ch),
    w: cw, h: ch, scale: s,
  };
}

/** 縮小画像から輝度と細かさを読む */
export function analyse(source, w, h, n = 96) {
  const gw = Math.max(8, Math.round(n * Math.min(1, w / h)));
  const gh = Math.max(8, Math.round(n * Math.min(1, h / w)));
  const c = createCanvas(gw, gh);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(source, 0, 0, gw, gh);
  const d = x.getImageData(0, 0, gw, gh).data;
  const L = new Float32Array(gw * gh);
  const Y = new Float32Array(gw * gh);
  for (let i = 0; i < L.length; i++) {
    const px = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    L[i] = lum(px);
    Y[i] = (px[0] * 0.3 + px[1] * 0.59 + px[2] * 0.11) / 255;
  }
  const cells = ([rx, ry, rw, rh], fn) => {
    const x0 = Math.max(0, Math.floor(rx * gw)), x1 = Math.min(gw - 1, Math.ceil((rx + rw) * gw));
    const y0 = Math.max(0, Math.floor(ry * gh)), y1 = Math.min(gh - 1, Math.ceil((ry + rh) * gh));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) fn(yy * gw + xx);
  };
  return {
    /** 範囲の細かさ(0=平坦) */
    busy(r) {
      let e = 0, k = 0;
      cells(r, (i) => { e += Math.abs(Y[i] - Y[i + 1]) + Math.abs(Y[i] - Y[i + gw]); k++; });
      return k ? e / k : 0;
    },
    /** 範囲の相対輝度 [暗い側10%, 平均, 明るい側10%] */
    lum(r) {
      const v = [];
      cells(r, (i) => v.push(L[i]));
      if (!v.length) return [0.5, 0.5, 0.5];
      v.sort((a, b) => a - b);
      return [v[Math.floor(v.length * 0.1)], v.reduce((a, b) => a + b) / v.length, v[Math.floor(v.length * 0.9)]];
    },
    colors(k = 5) {
      const m = new Map();
      for (let i = 0; i < L.length; i++) {
        const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
        const key = p.map((v) => v >> 5).join();
        const e = m.get(key) ?? { n: 0, s: [0, 0, 0] };
        e.n++; p.forEach((v, j) => (e.s[j] += v));
        m.set(key, e);
      }
      return [...m.values()].sort((a, b) => b.n - a.n).slice(0, k).map((e) => ({ color: toHex(e.s.map((v) => v / e.n)), share: +(e.n / L.length).toFixed(2) }));
    },
  };
}
