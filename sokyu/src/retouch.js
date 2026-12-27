// 写真の色調と質感の補正。すべて画素の計算だけで行うので、同じ入力なら同じ結果になる
const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

const RANGES = {
  brightness: [0, 3], contrast: [0, 3], saturate: [0, 3],
  temperature: [-1, 1], highlights: [-1, 1], shadows: [-1, 1],
  sharpen: [0, 1], blur: [0, 1], vignette: [0, 1],
};
const MODES = ['multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'color', 'hue', 'saturation', 'luminosity', 'darken', 'lighten', 'source-over'];
const isNum = (v, [a, b]) => typeof v === 'number' && v >= a && v <= b;
const isRect = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[2] > 0 && r[3] > 0;

/** photo の項目名と範囲を確かめる */
export function checkPhoto(f) {
  for (const [k, v] of Object.entries(f)) {
    if (v === null) continue; // null は「指定なし」
    if (Object.hasOwn(RANGES, k)) { if (!isNum(v, RANGES[k])) throw new Error(`photo.${k} は ${RANGES[k].join('〜')} の数で指定してください`); }
    else if (k === 'curve') {
      const ok = Array.isArray(v) && v.length && v.every((p, i) => Array.isArray(p) && p.length === 2 && p.every((n) => isNum(n, [0, 1])) && (!i || p[0] > v[i - 1][0]));
      if (!ok) throw new Error('photo.curve は [[入力, 出力], ...] を 0〜1 の数で、入力の小さい順に指定してください');
    } else if (k === 'areas') {
      if (!Array.isArray(v)) throw new Error('photo.areas は配列で指定してください');
      for (const a of v) {
        for (const n of Object.keys(a)) if (!['rect', 'shape', 'brightness', 'feather', '$comment'].includes(n)) throw new Error(`photo.areas に "${n}" という項目はありません`);
        if (!isRect(a.rect)) throw new Error('photo.areas の rect は [左, 上, 幅, 高さ] を写真に対する 0〜1 の割合で指定してください');
        if (!isNum(a.brightness, [0, 3])) throw new Error('photo.areas の brightness は 0〜3 の数で指定してください(1 が元のまま)');
        if (a.feather !== undefined && !isNum(a.feather, [0, 1])) throw new Error('photo.areas の feather は 0〜1 の数で指定してください');
        if (!['ellipse', 'rect'].includes(a.shape ?? 'ellipse')) throw new Error('photo.areas の shape は ellipse か rect です');
      }
    } else if (k === 'auto') {
      if (typeof v !== 'boolean' && !isNum(v, [0, 1])) throw new Error('photo.auto は true / false か 0〜1 の数で指定してください');
    } else if (k === 'background') {
      if (!v || typeof v !== 'object') throw new Error('photo.background は { } の形で指定してください');
      for (const [n, x] of Object.entries(v)) {
        const range = new Map([['blur', [0, 60]], ['brightness', [0, 3]], ['saturate', [0, 3]]]).get(n);
        if (n !== 'color' && !range) throw new Error(`photo.background に "${n}" という項目はありません。使えるもの: blur, brightness, saturate, color`);
        if (range && !isNum(x, range)) throw new Error(`photo.background.${n} は ${range.join('〜')} の数で指定してください`);
      }
    } else if (k === 'cutout') {
      if (!v || typeof v !== 'object') throw new Error('photo.cutout は { } の形で指定してください');
      for (const n of Object.keys(v)) if (!['subject', 'keep', 'drop', 'mask', 'force', 'focus'].includes(n)) throw new Error(`photo.cutout に "${n}" という項目はありません。使えるもの: subject, keep, drop, mask, force`);
    } else if (k === 'tint') {
      for (const n of Object.keys(v)) if (!['color', 'mode', 'opacity'].includes(n)) throw new Error(`photo.tint に "${n}" という項目はありません。使えるもの: color, mode, opacity`);
      if (typeof v.color !== 'string') throw new Error('photo.tint には color が必要です');
      if (v.mode !== undefined && !MODES.includes(v.mode)) throw new Error(`photo.tint の mode は ${MODES.join(' / ')} です`);
      if (v.opacity !== undefined && !isNum(v.opacity, [0, 1])) throw new Error('photo.tint の opacity は 0〜1 の数で指定してください');
    } else if (k !== '$comment') throw new Error(`photo に "${k}" という項目はありません。使えるもの: ${[...Object.keys(RANGES), 'curve', 'areas', 'tint', 'auto', 'cutout', 'background'].join(', ')}`);
  }
}

export const needsRetouch = (f) => ['temperature', 'highlights', 'shadows', 'sharpen', 'blur', 'vignette'].some((k) => f[k]) || !!f.curve || !!f.areas?.length;

/** 点を通るなめらかな曲線。点の間で行き過ぎないように傾きを抑える(単調3次補間) */
export function curveTable(points) {
  const p = [...points];
  if (p[0][0] > 0) p.unshift([0, 0]);
  if (p.at(-1)[0] < 1) p.push([1, 1]);
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const m = p.map((_, i) => (i === 0 ? d[0] ?? 0 : i === p.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  const out = new Float32Array(1025);
  for (let n = 0, i = 0; n < out.length; n++) {
    const x = n / 1024;
    while (i < p.length - 2 && x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    out[n] = clamp((2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]);
  }
  return out;
}

/** ガウスぼかしの近似(箱形ぼかしを3回)。端は外側に同じ色が続くとみなす */
function blurPlane(src, w, h, sigma) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  const pass = (from, to, lines, len, lineStep, step) => {
    for (let l = 0; l < lines; l++) {
      const o = l * lineStep, at = (i) => from[o + clamp(i, 0, len - 1) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < len; i++) { to[o + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
  };
  for (let n = 0; n < 3; n++) { pass(a, b, h, w, w, 1); pass(b, a, w, h, 1, w); }
  return a;
}

/**
 * data(RGBA, w×h)を直接書き換える。
 * u: 大きさの単位。toPhoto(x, y): 画素の位置を元写真に対する割合に直す
 */
export function retouch(data, w, h, f, { u, toPhoto }) {
  const n = w * h;
  const ch = [0, 1, 2].map((c) => { const p = new Float32Array(n); for (let i = 0; i < n; i++) p[i] = data[i * 4 + c] / 255; return p; });
  const [R, G, B] = ch;
  const t = f.temperature ?? 0, hi = f.highlights ?? 0, sh = f.shadows ?? 0;
  const kh = hi < 0 ? 1.5 : 0.9, ks = sh > 0 ? 1.5 : 0.9; // 明暗の順序が入れ替わらない強さに抑える
  const areas = f.areas ?? [];

  if (t || hi || sh || areas.length) for (let i = 0; i < n; i++) {
    let r = R[i], g = G[i], b = B[i];
    if (t) { // 赤と青の比を変え、明るさは保つ
      const y0 = luma(r, g, b);
      r *= 1 + 0.2 * t; b *= 1 - 0.2 * t;
      const y1 = luma(r, g, b), k = y1 > 0 ? y0 / y1 : 1;
      r *= k; g *= k; b *= k;
    }
    if (hi || sh) {
      const y = clamp(luma(r, g, b));
      const k = 1 + sh * ks * (1 - y) ** 3 + hi * kh * (1 - y) * y * y;
      r *= k; g *= k; b *= k;
    }
    if (areas.length) {
      const [px, py] = toPhoto((i % w) + 0.5, Math.floor(i / w) + 0.5);
      for (const a of areas) {
        const dx = Math.abs(px - a.rect[0] - a.rect[2] / 2) / (a.rect[2] / 2), dy = Math.abs(py - a.rect[1] - a.rect[3] / 2) / (a.rect[3] / 2);
        const d = a.shape === 'rect' ? Math.max(dx, dy) : Math.hypot(dx, dy);
        if (d >= 1) continue;
        const k = 1 + (a.brightness - 1) * (1 - smooth(1 - Math.max(a.feather ?? 0.5, 1e-6), 1, d));
        r *= k; g *= k; b *= k;
      }
    }
    R[i] = clamp(r); G[i] = clamp(g); B[i] = clamp(b);
  }
  if (f.curve) {
    const table = curveTable(f.curve);
    for (const p of ch) for (let i = 0; i < n; i++) p[i] = table[Math.round(p[i] * 1024)];
  }
  if (f.blur) for (const p of ch) p.set(blurPlane(p, w, h, f.blur * 30 * u));
  if (f.sharpen) { // 明るさの差だけを強め、色のにじみを防ぐ
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = luma(R[i], G[i], B[i]);
    const soft = blurPlane(y, w, h, Math.max(1, 1.5 * u));
    for (let i = 0; i < n; i++) { const d = (y[i] - soft[i]) * 1.5 * f.sharpen; R[i] += d; G[i] += d; B[i] += d; }
  }
  if (f.vignette) for (let i = 0; i < n; i++) {
    const d = Math.hypot(((i % w) + 0.5) / w - 0.5, (Math.floor(i / w) + 0.5) / h - 0.5) / Math.SQRT1_2;
    const k = 1 - 0.75 * f.vignette * smooth(0.35, 1, d);
    R[i] *= k; G[i] *= k; B[i] *= k;
  }
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(clamp(ch[c][i]) * 255);
}
