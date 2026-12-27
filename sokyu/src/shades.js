// 指定した色を、色合いを保ったまま明るさだけ変えて並べ、相手の色との明暗差から、いちばん近い読みやすい色を選ぶ
import { createCanvas } from '@napi-rs/canvas';
import { parse, toHex, lum, ratio } from './color.js';

// 明るさの変化が見た目と合う色空間(OKLab)で計算する
const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const unlin = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export function toOklab(hex) {
  const [r, g, b] = parse(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function toLinear([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** 色合いを保ち、明るさ L(0〜1)に変えた色。画面で出せない鮮やかさになるときは、出せるところまで鮮やかさを下げる */
export function withLightness(hex, L) {
  const [, a, b] = toOklab(hex), at = (k) => toLinear([L, a * k, b * k]);
  const fits = (c) => c.every((v) => v >= -1e-4 && v <= 1.0001);
  let k = 1;
  if (!fits(at(1))) { let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (fits(at(mid))) lo = mid; else hi = mid; } k = lo; }
  return toHex(at(k).map((v) => Math.min(255, Math.max(0, unlin(Math.min(1, Math.max(0, v)))))));
}

export const contrast = (a, b) => ratio(lum(parse(a)), lum(parse(b)));
const gap = (a, b) => { const p = toOklab(a), q = toOklab(b); return Math.hypot(...p.map((v, i) => v - q[i])); };
// 表示する値が実際より良く見えないよう、切り捨てる
const floor = (v) => Math.floor(v * 100) / 100;

/**
 * steps 段階の明るさ違いと、相手の色(on)ごとのおすすめを返す。
 * おすすめは、明暗差が min 以上になる色のうち、元の色にいちばん近いもの。元の色で足りていれば元の色。届かなければ null
 */
export function shades(color, on, { mins = [3, 4.5], steps = 9 } = {}) {
  const base = toHex(parse(color)), L0 = toOklab(base)[0], others = on.map((c) => toHex(parse(c)));
  const all = [base, ...Array.from({ length: 501 }, (_, i) => withLightness(base, i / 500))].map((c) => ({ c, d: gap(base, c), r: others.map((o) => contrast(c, o)) })).sort((p, q) => p.d - q.d);
  const show = (p) => (p ? { color: p.c, contrast: Object.fromEntries(others.map((o, i) => [o, floor(p.r[i])])), change: p.c === base ? 'そのまま' : toOklab(p.c)[0] < L0 ? '暗くする' : '明るくする' } : null);
  const best = (ok) => Object.fromEntries(mins.map((m) => [m, show(all.find((p) => ok(p, m)))]));
  const recommended = others.map((o, i) => ({ on: o, ...best((p, m) => p.r[i] >= m) }));
  if (others.length > 1) recommended.push({ on: 'すべて', ...best((p, m) => p.r.every((v) => v >= m)) });
  // 並べる色は、指定した色を起点に、暗い側(0.2 まで)と明るい側(0.97 まで)を刻む。段数は幅に応じて分け、指定した色とほぼ同じ色が隣に来ないようにする
  const lo = Math.min(L0, 0.2), hi = Math.max(L0, 0.97), dark = Math.round(((steps - 1) * (L0 - lo)) / (hi - lo)), light = steps - 1 - dark;
  const list = new Set([base]);
  for (let i = 1; i <= dark; i++) list.add(withLightness(base, L0 - ((L0 - lo) * i) / dark));
  for (let i = 1; i <= light; i++) list.add(withLightness(base, L0 + ((hi - L0) * i) / light));
  const row = [...list].sort((a, b) => toOklab(a)[0] - toOklab(b)[0]).map((c) => ({ color: c, ...(c === base && { original: true }), contrast: Object.fromEntries(others.map((o) => [o, floor(contrast(c, o))])) }));
  return { color: base, shades: row, recommended };
}

/** 見比べるための一覧。上段が明るさ違い、下段がおすすめ。それぞれ相手の色で文字を載せ、逆の組み合わせも並べる */
export function shadeSheet({ color, shades: row, recommended }, mins = [3, 4.5]) {
  const others = Object.keys(row[0].contrast), F = 'ZenKakuGothicNew-Bold', S = 150, G = 12, lineH = 128, top = 56, W = Math.max(row.length * (S + G) + G + 100, 900);
  const picks = recommended.flatMap((r) => mins.map((m) => ({ on: r.on, m, p: r[m] })));
  const H = top + others.length * (lineH + G) + 70 + Math.ceil(picks.length / 2) * (96 + G) + G;
  const canvas = createCanvas(W, H), x = canvas.getContext('2d');
  const text = (s, px, py, size, c, align = 'left') => { x.font = `${size}px "${F}"`; x.fillStyle = c; x.textAlign = align; x.textBaseline = 'middle'; x.fillText(s, px, py); };
  const pair = (px, py, w, h, c, o) => {
    x.fillStyle = c; x.fillRect(px, py, w / 2, h); x.fillStyle = o; x.fillRect(px + w / 2, py, w / 2, h);
    x.strokeStyle = '#999999'; x.lineWidth = 1; x.strokeRect(px + 0.5, py + 0.5, w - 1, h - 1);
    const size = Math.min(26, h * 0.6);
    text('文字', px + w / 4, py + h / 2, size, o, 'center'); text('文字', px + (w * 3) / 4, py + h / 2, size, c, 'center');
  };
  x.fillStyle = '#F2F2F2'; x.fillRect(0, 0, W, H);
  row.forEach((s, i) => text(s.original ? `指定 ${s.color}` : s.color, 100 + i * (S + G) + S / 2, 32, s.original ? 18 : 17, s.original ? '#C00000' : '#333333', 'center'));
  others.forEach((o, j) => {
    const y = top + j * (lineH + G);
    text(o, 12, y + 45, 17, '#333333');
    row.forEach((s, i) => { const px = 100 + i * (S + G); pair(px, y, S, 90, s.color, o); const v = s.contrast[o]; text(`${v.toFixed(2)}:1`, px + S / 2, y + 108, 17, v >= mins.at(-1) ? '#1B6B2F' : v >= mins[0] ? '#8A5A00' : '#B00020', 'center'); });
  });
  const y0 = top + others.length * (lineH + G) + 30;
  text(`おすすめ(${color} にいちばん近い色)`, 12, y0, 22, '#111111');
  picks.forEach(({ on, m, p }, i) => {
    const px = 12 + (i % 2) * (W / 2), y = y0 + 40 + Math.floor(i / 2) * (96 + G);
    const against = on === 'すべて' ? others : [on];
    if (p) against.forEach((o, k) => pair(px, y + (84 * k) / against.length, 150, 84 / against.length, p.color, o));
    text(`${on} と ${m}:1 以上`, px + (p ? 164 : 0), y + 26, 18, '#333333');
    text(p ? `${p.color} ${p.change}(${Math.min(...against.map((o) => p.contrast[o])).toFixed(2)}:1)` : 'この色合いでは作れません', px + (p ? 164 : 0), y + 56, 20, '#111111');
  });
  return canvas;
}
