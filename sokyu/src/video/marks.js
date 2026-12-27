// 撮影した動画の、触れた時刻と文字が出た時刻。動画の隣の <名前>.marks.json に残し、効果音に使う
import { existsSync, writeFileSync } from 'node:fs';
import { readJson } from '../style.js';

const beside = (video) => `${video.replace(/\.[^.]+$/, '')}.marks.json`;
export const saveMarks = (video, marks) => writeFileSync(beside(video), JSON.stringify(marks, null, 1) + '\n');
export const loadMarks = (video) => (existsSync(beside(video)) ? readJson(beside(video)) : null);

/** 触れた場所に広がる輪。p は 0〜1 の進み具合 */
export function ripple(ctx, x, y, p, scale) {
  if (p < 0 || p > 1) return;
  const k = 1 - (1 - p) ** 3;
  ctx.beginPath(); ctx.arc(x, y, (14 + 22 * k) * scale, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(20,24,32,${0.32 * (1 - p)})`; ctx.fill(); ctx.lineWidth = 2 * scale; ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - p)})`; ctx.stroke();
}
