// 正解の分かる写真
import { createCanvas } from '@napi-rs/canvas';
import { fc } from './gen.js';

export const [W, H] = [900, 700];
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

/** ボケた緑の背景の前に、細部のある暖色の円を置いた写真 */
export function scene({ cx, cy, r, seed, hue }) {
  const c = createCanvas(W, H), x = c.getContext('2d'), rnd = rng(seed);
  x.fillStyle = '#24503f'; x.fillRect(0, 0, W, H);
  x.filter = 'blur(30px)';
  for (let i = 0; i < 26; i++) { x.fillStyle = ['#3c7a5c', '#16352c', '#5d8f62'][i % 3]; x.beginPath(); x.arc(rnd() * W, rnd() * H, 70, 0, 7); x.fill(); }
  x.filter = 'none';
  if (!r) return c;
  x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = `hsl(${hue} 74% 56%)`; x.fill(); x.clip();
  for (let i = 0; i < 900; i++) { x.fillStyle = `hsl(${hue} 72% ${i % 2 ? 69 : 42}%)`; x.fillRect(cx - r + rnd() * 2 * r, cy - r + rnd() * 2 * r, 7, 7); }
  x.restore();
  return c;
}
export const circle = fc.record({ cx: fc.integer({ min: 330, max: 570 }), cy: fc.integer({ min: 280, max: 420 }), r: fc.integer({ min: 150, max: 210 }), seed: fc.integer({ min: 1, max: 1e6 }), hue: fc.integer({ min: 5, max: 40 }) });
export const box = ({ cx, cy, r }) => [(cx - r) / W - 0.01, (cy - r) / H - 0.01, (2 * r) / W + 0.02, (2 * r) / H + 0.02];
export const at = (cut, x, y) => cut.alpha[Math.floor(y * cut.h) * cut.w + Math.floor(x * cut.w)];
export function iou(cut, { cx, cy, r }) {
  let a = 0, b = 0;
  for (let y = 0; y < cut.h; y++) for (let x = 0; x < cut.w; x++) { const t = Math.hypot(((x + 0.5) / cut.w) * W - cx, ((y + 0.5) / cut.h) * H - cy) < r, m = cut.alpha[y * cut.w + x] > 0.5; if (t && m) a++; if (t || m) b++; }
  return a / b;
}
