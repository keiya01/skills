// 自動補正と、切り抜いた被写体・背景の合成
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { boxBlur, cutout } from './cutout.js';
import { loadPhoto } from './photo.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function shrink(img, max) {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** 明暗と色かぶりを読み、RGBごとの変換表を作る。strength 0〜1 */
export function autoLevels(img, strength = 1) {
  const c = shrink(img, 400), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = d.length / 4;
  const H = new Uint32Array(256);
  const g = [0, 0, 0]; let gn = 0, seen = 0;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] < 128) continue; // 透明な部分は数えない
    seen++;
    const r = d[i * 4], q = d[i * 4 + 1], b = d[i * 4 + 2], y = r * 0.299 + q * 0.587 + b * 0.114;
    H[Math.round(y)]++;
    // 無彩色に近い、中間から明るめの画素だけで色かぶりを測る(夕焼けや赤い商品を灰色に寄せないため)
    if (y > 70 && y < 245 && Math.max(r, q, b) - Math.min(r, q, b) < 38) { g[0] += r; g[1] += q; g[2] += b; gn++; }
  }
  const pct = (p) => { let s = 0; for (let i = 0; i < 256; i++) { s += H[i]; if (s >= seen * p) return i; } return 255; };
  const lo = Math.min(pct(0.004), 20), hi = Math.max(pct(0.997), 225), mid = clamp((pct(0.5) - lo) / (hi - lo), 0.05, 0.95);
  const gamma = clamp(Math.log(0.46) / Math.log(mid), 0.9, 1.08);
  const gain = [1, 1, 1];
  if (gn > seen * 0.04) { const m = (g[0] + g[1] + g[2]) / 3; for (let k = 0; k < 3; k++) gain[k] = clamp(m / g[k], 0.95, 1.05); }
  const luts = gain.map((q) => Uint8ClampedArray.from({ length: 256 }, (_, v) => {
    const t = 255 * clamp((v * q - lo) / (hi - lo), 0, 1) ** gamma;
    return v + (t - v) * strength;
  }));
  return { luts, info: { black: lo, white: hi, gamma: +gamma.toFixed(2), gain: gain.map((v) => +v.toFixed(3)) } };
}

export function applyLuts(img, luts) {
  const c = createCanvas(img.width, img.height), x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = luts[0][d[i]]; d[i + 1] = luts[1][d[i + 1]]; d[i + 2] = luts[2][d[i + 2]]; }
  x.putImageData(im, 0, 0);
  return c;
}

/** 別の色に載せるときは、背景の色が残りやすい外側の縁を少し削る */
const tighten = (a) => clamp((a - 0.3) / 0.6, 0, 1);

/** 切り抜き結果を、透明度の絵(白+アルファ)にする */
export function alphaCanvas(cut, tight = false) {
  const d = new Uint8ClampedArray(cut.w * cut.h * 4).fill(255);
  for (let i = 0; i < cut.alpha.length; i++) d[i * 4 + 3] = Math.round((tight ? tighten(cut.alpha[i]) : cut.alpha[i]) * 255);
  const c = createCanvas(cut.w, cut.h);
  c.getContext('2d').putImageData(new ImageData(d, cut.w, cut.h), 0, 0);
  return c;
}

/** 背景の色を除いた被写体。内側は元の写真の細部を使う */
export function subjectCanvas(img, cut, { opaque = false, tight = false } = {}) {
  const c = createCanvas(img.width, img.height), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  const e = createCanvas(cut.w, cut.h);
  e.getContext('2d').putImageData(new ImageData(cut.fg.map((v, i) => (i % 4 !== 3 ? v : opaque ? 255 : tight ? tighten(v / 255) * 255 : v)), cut.w, cut.h), 0, 0);
  x.drawImage(e, 0, 0, c.width, c.height);
  // 縁から少し内側だけを、元の解像度の画素で上書きする
  const inner = boxBlur(cut.alpha, cut.w, cut.h, 2, 1), m = new Uint8ClampedArray(cut.w * cut.h * 4);
  for (let i = 0; i < inner.length; i++) m[i * 4 + 3] = 255 * clamp((inner[i] - 0.93) / 0.07, 0, 1);
  const mc = createCanvas(cut.w, cut.h);
  mc.getContext('2d').putImageData(new ImageData(m, cut.w, cut.h), 0, 0);
  const t = createCanvas(img.width, img.height), y = t.getContext('2d');
  y.imageSmoothingQuality = 'high';
  y.drawImage(img, 0, 0);
  y.globalCompositeOperation = 'destination-in';
  y.drawImage(mc, 0, 0, t.width, t.height);
  x.drawImage(t, 0, 0);
  return c;
}

/** 被写体はそのままに、背景だけをぼかす・暗くする・色を抜く。blur は写真の長辺に対する千分率 */
export function restyleBackground(img, cut, { blur = 0, brightness = 1, saturate = 1 }) {
  const c = createCanvas(img.width, img.height), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.filter = `brightness(${brightness}) saturate(${saturate})`;
  if (blur > 0) x.drawImage(blurWithoutSubject(img, cut, blur), 0, 0, c.width, c.height);
  else x.drawImage(img, 0, 0);
  x.filter = 'none';
  x.drawImage(subjectCanvas(img, cut), 0, 0);
  return c;
}

/** 被写体の色がにじみ出ないよう、背景の画素だけで平均する */
function blurWithoutSubject(img, cut, blur) {
  const s = shrink(img, blur > 6 ? 700 : 1200), w = s.width, h = s.height, n = w * h;
  const ax = createCanvas(w, h).getContext('2d');
  ax.drawImage(alphaCanvas(cut), 0, 0, w, h);
  const al = ax.getImageData(0, 0, w, h).data, im = s.getContext('2d').getImageData(0, 0, w, h), d = im.data;
  const W = new Float32Array(n);
  for (let i = 0; i < n; i++) W[i] = Math.max(0, 1 - al[i * 4 + 3] / 255 * 1.02) ** 2;
  const r = Math.max(1, Math.round((blur * Math.max(w, h)) / 1000)), R = Math.round(Math.max(w, h) * 0.12);
  const w1 = boxBlur(W, w, h, r, 3), w2 = boxBlur(W, w, h, R, 2);
  for (let k = 0; k < 3; k++) {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = d[i * 4 + k] * W[i];
    const v1 = boxBlur(v, w, h, r, 3), v2 = boxBlur(v, w, h, R, 2);
    for (let i = 0; i < n; i++) { const far = v2[i] / (w2[i] + 1e-4), t = clamp(w1[i] * 8, 0, 1); d[i * 4 + k] = (w1[i] > 1e-4 ? v1[i] / w1[i] : far) * t + far * (1 - t); }
  }
  s.getContext('2d').putImageData(im, 0, 0);
  return s;
}

/** 外部で作ったマスクや、背景が透明なPNGを切り抜き結果として使う */
export function fromMask(img, m) {
  const k = Math.min(1, 1400 / Math.max(img.width, img.height));
  const w = Math.round(img.width * k), h = Math.round(img.height * k);
  if (Math.abs(m.width / m.height - img.width / img.height) > 0.02) throw new Error('mask の縦横比が写真と違います');
  const read = (im) => { const c = createCanvas(w, h), x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
  const d = read(m), fg = new Uint8ClampedArray(read(img));
  let clear = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { clear = true; break; }
  const alpha = new Float32Array(w * h);
  for (let i = 0; i < alpha.length; i++) { alpha[i] = (clear ? d[i * 4 + 3] : d[i * 4]) / 255; fg[i * 4 + 3] = alpha[i] * 255; }
  return { w, h, alpha, fg, quality: 'mask', score: 1, reasons: [], bounds: null };
}

/** 背景がすでに透明な画像か。枠があるときは、枠の外がほぼ透明なことも確かめる(角だけ透明な写真と区別する) */
function isCutOut(img, box) {
  const c = createCanvas(64, 64), x = c.getContext('2d');
  x.drawImage(img, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data;
  let clear = 0, out = 0, outClear = 0;
  for (let i = 0; i < 64 * 64; i++) {
    const u = ((i % 64) + 0.5) / 64, v = (Math.floor(i / 64) + 0.5) / 64, none = d[i * 4 + 3] < 16;
    if (none) clear++;
    if (box && (u < box[0] || v < box[1] || u > box[0] + box[2] || v > box[1] + box[3])) { out++; if (none) outClear++; }
  }
  return clear > 40 && (!box || outClear > out * 0.5);
}

/** 被写体と背景を分ける。背景がすでに透明ならそれを使い、そうでなければ計算で切り抜く */
export function separate(img, c) {
  return isCutOut(img, c.subject) ? fromMask(img, img) : cutout(img, c);
}

/** 文字で隠したくない範囲。きれいに切り抜ける写真では被写体の形、そうでなければ指定された枠を使う */
function watchArea(img, box, whole) {
  const cut = whole ? {} : separate(img, { subject: box });
  if (cut.quality === 'good' || cut.quality === 'mask') return alphaCanvas(cut);
  const k = Math.min(1, 700 / Math.max(img.width, img.height));
  const c = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  c.getContext('2d').fillRect(box[0] * c.width, box[1] * c.height, box[2] * c.width, box[3] * c.height);
  return c;
}

const memo = new Map();
/** 写真を読み込み、自動補正・切り抜き・背景の加工まで済ませる。サイズ違いの書き出しでは結果を使い回す */
export async function preparePhoto(job, style, product = false) {
  const f = { ...style.photo, ...job.photo };
  const wants = f.background || job.behind || product;
  const key = JSON.stringify([job.image, job.subject, job.focus, f.auto, f.cutout, f.background, !!job.behind, product]);
  if (memo.has(key)) return memo.get(key);
  let img = await loadPhoto(job.image);
  const out = { warnings: [] };
  if (f.auto) { const a = autoLevels(img, f.auto === true ? 1 : clamp(Number(f.auto), 0, 1)); img = applyLuts(img, a.luts); out.auto = a.info; }
  if (wants) {
    const c = f.cutout ?? {};
    const cut = c.mask ? fromMask(img, await loadPhoto(c.mask)) : separate(img, { focus: job.focus, subject: job.subject, ...c });
    out.cutout = { quality: cut.quality, score: cut.score, bounds: cut.bounds, reasons: cut.reasons };
    const why = cut.reasons.length ? `(${cut.reasons.join('、')})` : '';
    const hint = c.subject ?? job.subject ? 'keep / drop の印を足すか、この加工をやめてください' : 'subject で被写体を囲む枠を指定してください';
    if (cut.quality === 'poor' && !c.force) out.warnings.push(['cutout_failed', `被写体をきれいに切り抜けないため、背景の加工をせずに書き出しました${why}。${hint}`]);
    else {
      if (cut.quality !== 'good' && cut.quality !== 'mask') out.warnings.push(['cutout_check', `切り抜きの輪郭に乱れがあるかもしれません${why}。拡大して確認し、${hint}`]);
      const b = f.background;
      out.alpha = alphaCanvas(cut);
      if (product) { out.alpha = alphaCanvas(cut, true); out.subject = subjectCanvas(img, cut, { opaque: true }); }
      else if (b?.color) { out.alpha = alphaCanvas(cut, true); out.solid = b.color; out.subject = subjectCanvas(img, cut, { opaque: true }); }
      else if (b) img = restyleBackground(img, cut, b);
    }
  }
  if (!out.alpha && job.subject) out.watch = watchArea(img, job.subject, job.wholeSubject);
  out.img = img;
  memo.set(key, out);
  return out;
}
