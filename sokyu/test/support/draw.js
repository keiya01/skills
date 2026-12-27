// 同じプロセスの中で描き、画素を調べるための道具
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { render } from '../../src/render.js';
import { resolveFormat } from '../../src/formats.js';
import { readJob } from '../../src/check.js';
import { loadStyle } from '../../src/style.js';
import { FONTS } from './gen.js';

const dir = mkdtempSync(path(tmpdir(), 'sokyu-render-'));
let count = 0;
export const save = (w, h, paint) => { const c = createCanvas(w, h); paint(c.getContext('2d'), w, h); const f = path(dir, `${count++}.png`); writeFileSync(f, c.toBuffer('image/png')); return f; };
export const solid = (color, w = 600, h = 600) => save(w, h, (x) => { x.fillStyle = color; x.fillRect(0, 0, w, h); });
export const white = solid('#ffffff');
export const landscape = save(1600, 1600, (x) => { const g = x.createLinearGradient(0, 0, 0, 1600); g.addColorStop(0, '#dfe8ee'); g.addColorStop(1, '#30404a'); x.fillStyle = g; x.fillRect(0, 0, 1600, 1600); });
export const pack = save(1200, 1600, (x) => { x.fillStyle = '#123f30'; x.fillRect(300, 300, 600, 1000); }); // 背景が透明な商品

export const draw = (job, style, format = '600x600') => render(readJob({ image: white, ...job }), typeof style === 'string' ? loadStyle(style) : style, resolveFormat(format));
export const pixels = ({ canvas: c }) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
export const codes = (r) => r.warnings.map((w) => w.code);
export const same = (a, b) => assert.ok(Buffer.from(pixels(a).buffer).equals(Buffer.from(pixels(b).buffer)), '画素が違います');
/** ok(r, g, b) を満たす画素を囲む範囲 [左, 上, 右, 下] */
export function bounds(r, ok) {
  const d = pixels(r), w = r.canvas.width, b = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < d.length; i += 4) if (ok(d[i], d[i + 1], d[i + 2])) { const x = (i / 4) % w, y = Math.floor(i / 4 / w); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x + 1); b[3] = Math.max(b[3], y + 1); }
  return b;
}
// 1つのまとまりだけを置く、確認用のスタイル
export const colors = { ink: '#101010', paper: '#ffffff', mark: '#ff0000' };
export const plain = (group, text = {}, more = {}) => ({ colors, text: { headline: { font: FONTS[1], size: 80, ...text } }, layouts: { square: { groups: [{ rect: [0.1, 0.1, 0.8, 0.8], items: ['headline'], ...group }], ...more } } });
