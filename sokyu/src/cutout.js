// 被写体の切り抜き。学習済みモデルや乱数を使わず、ボケ量・色・位置だけから計算する。
// 同じ写真と同じ指定からは、必ず同じマスクになる。
import { createCanvas } from '@napi-rs/canvas';

const WORK = 360; // 領域分けをする大きさ
const FINE = 1400; // ボケ量と輪郭を見る大きさ
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function raster(img, max) {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * k)), h = Math.max(8, Math.round(img.height * k));
  const c = createCanvas(w, h), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, w, h);
  return { w, h, d: x.getImageData(0, 0, w, h).data };
}

/** 箱型ぼかしを重ねる(2回でほぼ滑らか)。半径は画素 */
export function boxBlur(src, w, h, r, times = 2) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  if (r < 1) return a;
  for (let t = 0; t < times; t++) {
    for (let y = 0; y < h; y++) {
      let s = 0; const o = y * w;
      for (let i = -r; i <= r; i++) s += a[o + clamp(i, 0, w - 1)];
      for (let x = 0; x < w; x++) { b[o + x] = s / (2 * r + 1); s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += b[clamp(i, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = s / (2 * r + 1); s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}

function toLab({ d, w, h }) {
  const n = w * h, L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const v = i / 255; lin[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0; i < n; i++) {
    const r = lin[d[i * 4]], g = lin[d[i * 4 + 1]], b = lin[d[i * 4 + 2]];
    const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    L[i] = 116 * Y - 16; A[i] = 500 * (X - Y); B[i] = 200 * (Y - Z);
  }
  return [L, A, B];
}

/** ピントの合い具合(対数)。細部の強さを、作業用の大きさに最大値でまとめる */
function sharpness(fine, w, h) {
  const n = fine.w * fine.h, Y = new Float32Array(n);
  for (let i = 0; i < n; i++) Y[i] = fine.d[i * 4] * 0.3 + fine.d[i * 4 + 1] * 0.59 + fine.d[i * 4 + 2] * 0.11;
  const s = boxBlur(Y, fine.w, fine.h, 1, 2), out = new Float32Array(w * h);
  for (let y = 0; y < fine.h; y++) for (let x = 0; x < fine.w; x++) {
    const i = y * fine.w + x, j = Math.min(h - 1, ((y * h) / fine.h) | 0) * w + Math.min(w - 1, ((x * w) / fine.w) | 0);
    const e = Math.abs(Y[i] - s[i]);
    if (e > out[j]) out[j] = e;
  }
  const m = boxBlur(out, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.012)), 2);
  return m.map((v) => Math.log(v + 0.6));
}

function otsu(v) {
  let lo = Infinity, hi = -Infinity;
  for (const x of v) { if (x < lo) lo = x; if (x > hi) hi = x; }
  const N = 64, H = new Float64Array(N), k = (N - 1) / (hi - lo || 1);
  for (const x of v) H[((x - lo) * k) | 0]++;
  let sum = 0; for (let i = 0; i < N; i++) sum += i * H[i];
  let wB = 0, sB = 0, best = -1, t = 0, mb = 0, mf = 0;
  for (let i = 0; i < N; i++) {
    wB += H[i]; sB += i * H[i];
    const wF = v.length - wB; if (!wB || !wF) continue;
    const a = sB / wB, b = (sum - sB) / wF, q = wB * wF * (a - b) ** 2;
    if (q > best) { best = q; t = i; mb = a; mf = b; }
  }
  return { t: lo + (t + 0.5) / k, gap: (mf - mb) / k };
}

/** 色の分布(混合ガウス)。初期値は明るさ順の分割で、乱数を使わない */
function colorModel(lab, weight, K = 6) {
  const idx = [];
  for (let i = 0; i < weight.length; i++) if (weight[i] > 0.5) idx.push(i);
  if (idx.length < 40) return null;
  const step = Math.max(1, Math.floor(idx.length / 9000));
  const pts = idx.filter((_, i) => i % step === 0);
  // 離れた色から順に中心を選ぶ
  const mean = [0, 1, 2].map((c) => pts.reduce((a, i) => a + lab[c][i], 0) / pts.length);
  const cs = [mean], dist = new Float32Array(pts.length).fill(Infinity);
  while (cs.length < K) {
    const c = cs[cs.length - 1];
    let bi = 0, bd = -1;
    pts.forEach((i, j) => { const q = (lab[0][i] - c[0]) ** 2 + (lab[1][i] - c[1]) ** 2 + (lab[2][i] - c[2]) ** 2; if (q < dist[j]) dist[j] = q; if (dist[j] > bd) { bd = dist[j]; bi = i; } });
    cs.push([lab[0][bi], lab[1][bi], lab[2][bi]]);
  }
  const as = new Uint8Array(pts.length);
  for (let it = 0; it < 12; it++) {
    const s = cs.map(() => [0, 0, 0, 0]);
    pts.forEach((i, j) => {
      let b = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const c = cs[k], q = (lab[0][i] - c[0]) ** 2 + (lab[1][i] - c[1]) ** 2 + (lab[2][i] - c[2]) ** 2; if (q < bd) { bd = q; b = k; } }
      as[j] = b; const t = s[b]; t[0] += lab[0][i]; t[1] += lab[1][i]; t[2] += lab[2][i]; t[3]++;
    });
    s.forEach((t, k) => { if (t[3]) cs[k] = [t[0] / t[3], t[1] / t[3], t[2] / t[3]]; });
  }
  const comps = [];
  for (let k = 0; k < K; k++) {
    let n = 0; const S = [0, 0, 0, 0, 0, 0], c = cs[k];
    pts.forEach((i, j) => {
      if (as[j] !== k) return; n++;
      const a = lab[0][i] - c[0], b = lab[1][i] - c[1], d = lab[2][i] - c[2];
      S[0] += a * a; S[1] += a * b; S[2] += a * d; S[3] += b * b; S[4] += b * d; S[5] += d * d;
    });
    if (n < 5) continue;
    const [a, b, d, e, f, g] = S.map((v, i) => v / n + (i === 0 || i === 3 || i === 5 ? 6 : 0));
    const A = e * g - f * f, B = d * f - b * g, C = b * f - d * e, det = a * A + b * B + d * C;
    comps.push({ c, w: Math.log(n / pts.length) - 0.5 * Math.log(det), i: [A / det, B / det, C / det, (a * g - d * d) / det, (b * d - a * f) / det, (a * e - b * b) / det] });
  }
  return (i) => {
    let m = -40;
    for (const q of comps) {
      const x = lab[0][i] - q.c[0], y = lab[1][i] - q.c[1], z = lab[2][i] - q.c[2], v = q.i;
      const s = q.w - 0.5 * (x * x * v[0] + 2 * x * y * v[1] + 2 * x * z * v[2] + y * y * v[3] + 2 * y * z * v[4] + z * z * v[5]);
      if (s > m) m = s;
    }
    return m;
  };
}

/** 色の境目で切れやすい「ならし」。p に近く、かつ隣どうしがそろう値を解く(加速ガウス=ザイデル法) */
function smooth(p, lam, wx, wy, w, h, init, iters = 140) {
  const a = Float32Array.from(init);
  for (let t = 0; t < iters; t++) for (let odd = 0; odd < 2; odd++) for (let y = 0; y < h; y++) for (let x = (y + odd) & 1; x < w; x += 2) {
    const i = y * w + x;
    let s = lam[i] * p[i], q = lam[i];
    if (x) { s += wx[i - 1] * a[i - 1]; q += wx[i - 1]; }
    if (x < w - 1) { s += wx[i] * a[i + 1]; q += wx[i]; }
    if (y) { s += wy[i - w] * a[i - w]; q += wy[i - w]; }
    if (y < h - 1) { s += wy[i] * a[i + w]; q += wy[i]; }
    a[i] += 1.8 * (s / q - a[i]);
  }
  return a;
}

function components(m, w, h, want) {
  const id = new Int32Array(m.length).fill(-1), list = [], st = [];
  for (let s = 0; s < m.length; s++) {
    if (id[s] >= 0 || !!m[s] !== want) continue;
    const c = { n: 0, edge: false, id: list.length };
    st.push(s); id[s] = c.id;
    while (st.length) {
      const i = st.pop(), x = i % w, y = (i / w) | 0;
      c.n++;
      if (!x || !y || x === w - 1 || y === h - 1) c.edge = true;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && id[j] < 0 && !!m[j] === want) { id[j] = c.id; st.push(j); }
    }
    list.push(c);
  }
  return { id, list };
}

/**
 * @param img 写真
 * @param opt.subject 被写体を囲む枠 [x, y, 幅, 高さ](0〜1)。省略時はボケ量と focus から決める
 * @param opt.focus 被写体の中心
 * @param opt.keep, opt.drop 手直しの印 [[x, y, 半径], ...]
 * @returns {{w, h, alpha: Float32Array, fg: Uint8ClampedArray, quality, score, reasons, bounds}}
 */
export function cutout(img, { subject, focus, keep, drop } = {}) {
  const fine = raster(img, FINE), sm = raster(img, WORK), { w, h } = sm, n = w * h;
  const lab = toLab(sm), sharp = sharpness(fine, w, h), { t: thr, gap } = otsu(sharp);
  const inBox = (x, y, m = 0) => !subject || (x / w >= subject[0] - m && x / w <= subject[0] + subject[2] + m && y / h >= subject[1] - m && y / h <= subject[1] + subject[3] + m);
  const at = focus ?? (subject ? [subject[0] + subject[2] / 2, subject[1] + subject[3] / 2] : null);

  // 最初の見当: ピントが合っていて、画面の端に接しない部分を被写体とみなす
  const seed = new Float32Array(n), bg0 = new Float32Array(n), hard = new Uint8Array(n);
  let cx = 0, cy = 0, cn = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (sharp[i] > thr && inBox(x, y)) { cx += x; cy += y; cn++; } }
  const c = at ?? (cn ? [cx / cn / w, cy / cn / h] : [0.5, 0.5]);
  const rx = subject ? subject[2] / 2 : 0.34, ry = subject ? subject[3] / 2 : 0.38;
  // 縁の色が一様なら(白背景など)、縁の色との差も手がかりにする
  const ring = new Float32Array(n), rm = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (y < rm || x < rm || x >= w - rm) ring[y * w + x] = 1;
  const rs = [0, 1, 2].map((k) => { let s = 0, q = 0, m = 0; for (let i = 0; i < n; i++) if (ring[i]) { s += lab[k][i]; q += lab[k][i] ** 2; m++; } s /= m; return [s, Math.sqrt(Math.max(0, q / m - s * s))]; });
  const ringStd = Math.hypot(...rs.map((r) => r[1])), plain = ringStd < 9;
  // ボケ量が手がかりになる写真か: 被写体側の合焦が、周囲よりどれだけ強いか
  const mid = [], out = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, q = Math.hypot((x / w - c[0]) / rx, (y / h - c[1]) / ry);
    if (q < 0.8) mid.push(sharp[i]); else if (subject ? !inBox(x, y) : ring[i]) out.push(sharp[i]);
  }
  const top = (v) => { v.sort((p, q) => p - q); return v.length ? (v[(v.length * 0.5) | 0] + v[(v.length * 0.8) | 0]) / 2 : thr; };
  const crisp = Math.exp(top(mid)) - 0.6; // 被写体側の細部の強さ
  const focusLead = top(mid) - top(out), trustFocus = clamp((focusLead - 0.25) / 0.6, 0, 1);
  // 合焦した輪郭に囲まれた、なめらかな面(服や皿など)を背景と取り違えないための、広げた合焦図
  const wide = boxBlur(sharp.map((v) => clamp((v - thr) / (gap * 0.5 + 0.05), 0, 1)), w, h, Math.round(Math.max(w, h) * 0.03), 2);

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = Math.hypot((x / w - c[0]) / rx, (y / h - c[1]) / ry);
    if (!inBox(x, y, 0.015)) { hard[i] = 1; bg0[i] = 1; continue; }
    const far = plain ? Math.hypot(...rs.map((q, k) => lab[k][i] - q[0])) > 16 + ringStd * 2 : false;
    if (subject) { if (r < 0.85 || (r < 1.1 && sharp[i] > thr && trustFocus > 0.5)) seed[i] = 1; }
    else if (r < 1 && (plain ? far : sharp[i] > thr)) seed[i] = 1;
    else if (plain && !far) bg0[i] = 1;
    else if (sharp[i] < thr - 0.12 * gap && !far && (r > 0.7 || !subject)) bg0[i] = 1;
    else if (ring[i] && !subject) bg0[i] = 1;
  }
  // 隣どうしの結びつき: 色の差が大きいほど弱い
  const wx = new Float32Array(n), wy = new Float32Array(n);
  const diff = (i, j) => (lab[0][i] - lab[0][j]) ** 2 + (lab[1][i] - lab[1][j]) ** 2 + (lab[2][i] - lab[2][j]) ** 2;
  let md = 0;
  for (let i = 0; i < n - w; i++) md += diff(i, i + w);
  const beta = 1 / (2 * (md / (n - w)) + 1e-3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x < w - 1) wx[i] = 0.02 + Math.exp(-beta * diff(i, i + 1)); if (y < h - 1) wy[i] = 0.02 + Math.exp(-beta * diff(i, i + w)); }

  const focusW = clamp(gap / 0.9, 0, 1.6) * trustFocus * (plain ? 0.4 : 1); // 背景がはっきりボケている写真ほど、ボケ量を信じる
  let a = seed.slice();
  const p = new Float32Array(n), lam = new Float32Array(n);
  let F = seed, B = bg0;
  // 枠の外の色で説明できる画素は、枠の中にあっても被写体の見本に使わない
  const outside = subject ? colorModel(lab, hard, 8) : null;
  let likeOut = null;
  if (outside) {
    const v = [];
    for (let i = 0; i < n; i += 3) if (hard[i]) v.push(outside(i));
    v.sort((p, q) => p - q);
    const cut = v[(v.length * 0.12) | 0];
    likeOut = (i) => outside(i) > cut;
    const f = seed.map((q, i) => (q && !likeOut(i) ? 1 : 0));
    if (f.reduce((p, q) => p + q, 0) > n * 0.01) { F = f; B = bg0.map((q, i) => (q || (seed[i] && likeOut(i)) ? 1 : 0)); }
  }
  // 手直しの印: keep は必ず被写体、drop は必ず背景。[x, y, 半径]
  const fix = new Int8Array(n);
  for (const [list, v] of [[keep, 1], [drop, -1]]) for (const [px, py, pr = 0.02] of list ?? []) {
    const R = pr * Math.max(w, h);
    for (let y = Math.max(0, Math.floor(py * h - R)); y <= Math.min(h - 1, py * h + R); y++) for (let x = Math.max(0, Math.floor(px * w - R)); x <= Math.min(w - 1, px * w + R); x++) if (Math.hypot(x - px * w, y - py * h) <= R) { const i = y * w + x; fix[i] = v; F[i] = v > 0 ? 1 : 0; B[i] = v < 0 ? 1 : 0; }
  }
  for (let it = 0; it < 7; it++) {
    const mf = colorModel(lab, F), mb = colorModel(lab, B);
    if (!mf || !mb) break;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (fix[i]) { p[i] = fix[i] > 0 ? 1 : 0; lam[i] = 50; continue; }
      if (hard[i]) { p[i] = 0; lam[i] = 50; continue; }
      const r = Math.hypot((x / w - c[0]) / rx, (y / h - c[1]) / ry);
      const s = clamp((mf(i) - mb(i)) * 0.55, -4, 4) + focusW * (sharp[i] > thr ? clamp((sharp[i] - thr) / (gap * 0.5 + 0.05), 0, 1.6) : -1.6 * clamp(1 - wide[i] * 4, 0, 1)) + clamp(0.9 - r * 0.8, -1.4, 0.8) - (ring[i] && !subject ? 0.8 : 0);
      p[i] = 1 / (1 + Math.exp(-s));
      lam[i] = 0.012 + 0.09 * Math.abs(2 * p[i] - 1);
    }
    a = smooth(p, lam, wx, wy, w, h, it ? a : p, it ? 70 : 140);
    F = a.map((v) => (v > 0.6 ? 1 : 0)); B = a.map((v) => (v < 0.4 ? 1 : 0));
  }

  // 輪郭の細かいささくれをならし、離れた小片を捨て、小さな穴を埋める
  let m = a.map((v) => (v > 0.5 ? 1 : 0));
  for (let t = 0; t < 2; t++) m = boxBlur(m, w, h, 2, 1).map((v) => (v > 0.5 ? 1 : 0));
  const fgc = components(m, w, h, true), big = Math.max(0, ...fgc.list.map((q) => q.n));
  const hit = at ? fgc.id[Math.round(clamp(at[1], 0, 0.999) * (h - 1)) * w + Math.round(clamp(at[0], 0, 0.999) * (w - 1))] : -1;
  for (let i = 0; i < n; i++) if (m[i]) { const q = fgc.list[fgc.id[i]]; if (fix[i] <= 0 && q.id !== hit && q.n < big * (at ? 0.35 : 0.2)) m[i] = 0; }
  const hol = components(m, w, h, false);
  for (const q of hol.list) q.out = 0;
  if (likeOut) for (let i = 0; i < n; i++) if (!m[i] && likeOut(i)) hol.list[hol.id[i]].out++;
  // 囲まれた穴は、小さいものと、背景の色では説明できないものを埋める
  for (let i = 0; i < n; i++) if (!m[i] && fix[i] >= 0) { const q = hol.list[hol.id[i]]; if (!q.edge && (q.n < n * 0.004 || (likeOut && q.n < n * 0.12 && q.out < q.n * 0.45))) m[i] = 1; }

  let up = enlarge(m, w, h, fine.w, fine.h), thin = false, shade = 0;
  if (plain) {
    const t = traceBackdrop(fine, up, subject, keep, drop);
    shade = t?.shade ?? 0;
    if (t?.mask) {
      up = t.mask; thin = true;
      // 採点にも、たどり直した輪郭を使う
      m = shrinkMask(t.mask, fine.w, fine.h, w, h);
    }
  }
  const cut = refine(fine, up, thin, keep, drop);
  return { ...cut, ...grade(m, a, lab, w, h, focusLead, subject, plain, crisp, looseEdge(fine, cut.alpha), shade) };
}

/** 作業用の大きさのマスクを、なめらかに引き伸ばす */
function enlarge(m, w, h, W, H) {
  const up = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const fx = clamp(((x + 0.5) * w) / W - 0.5, 0, w - 1.001), fy = clamp(((y + 0.5) * h) / H - 0.5, 0, h - 1.001);
    const x0 = fx | 0, y0 = fy | 0, u = fx - x0, v = fy - y0, i = y0 * w + x0;
    up[y * W + x] = (m[i] * (1 - u) + m[i + 1] * u) * (1 - v) + (m[i + w] * (1 - u) + m[i + w + 1] * u) * v;
  }
  return up;
}

function shrinkMask(m, W, H, w, h) {
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = m[Math.min(H - 1, Math.floor(((y + 0.5) * H) / h)) * W + Math.min(W - 1, Math.floor(((x + 0.5) * W) / w))];
  return o;
}

/**
 * 無地の背景を、画面の端からたどって輪郭を取り直す。細い部品を残し、商品が落とす影を背景に含める。
 * 影は、背景と同じ色味のまま暗くなり、境目がなだらかな部分とみなす。
 * 商品の中まで背景としてたどってしまう(白い商品と白い背景など)ときは mask を返さない。無地として扱えない写真では null を返す。
 */
function traceBackdrop(fine, up, subject, keep, drop) {
  const { w: W, h: H } = fine, N = W * H, lab = toLab(fine).map((v) => boxBlur(v, W, H, 1, 1));
  const edge = Math.max(3, Math.round(Math.min(W, H) * 0.015)), rim = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((y < edge || y >= H - edge || x < edge || x >= W - edge) && up[y * W + x] < 0.5) rim.push(y * W + x);
  if (rim.length < edge * (W + H)) return null; // 端のほとんどを商品が占める写真では、背景の色が決まらない
  const mid = lab.map((v) => rim.map((i) => v[i]).sort((p, q) => p - q)[rim.length >> 1]);
  const off = lab.map((v, k) => rim.map((i) => Math.abs(v[i] - mid[k])).sort((p, q) => p - q)[(rim.length * 0.9) | 0]);
  if (Math.hypot(...off) > 6) return null; // 色むらのある背景は、無地として扱わない
  const tolL = 2.5 + off[0], tolC = 2.5 + Math.hypot(off[1], off[2]);
  const like = new Uint8Array(N), calm = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, l = lab[0][i], s = clamp(l / mid[0], 0, 1);
    like[i] = l < mid[0] + tolL && l > mid[0] * 0.35 && Math.hypot(lab[1][i] - mid[1] * s, lab[2][i] - mid[2] * s) < tolC ? 1 : 0;
    const l2 = Math.max(0, x - 2) + y * W, r2 = Math.min(W - 1, x + 2) + y * W, t2 = Math.max(0, y - 2) * W + x, b2 = Math.min(H - 1, y + 2) * W + x;
    const g = Math.hypot(...lab.flatMap((v) => [v[r2] - v[l2], v[b2] - v[t2]]));
    calm[i] = g < 5 + off[0] + clamp((1 - s) * 40, 0, 9) ? 1 : 0; // 商品のすぐ下の影は、変わり方が少し急になる
  }
  const mark = new Int8Array(N);
  for (const [list, v] of [[keep, 1], [drop, -1]]) for (const [px, py, pr = 0.02] of list ?? []) {
    const R = pr * Math.max(W, H);
    for (let y = Math.max(0, Math.floor(py * H - R)); y <= Math.min(H - 1, py * H + R); y++) for (let x = Math.max(0, Math.floor(px * W - R)); x <= Math.min(W - 1, px * W + R); x++) if (Math.hypot(x - px * W, y - py * H) <= R) mark[y * W + x] = v;
  }
  const outBox = (i) => subject && ((i % W) / W < subject[0] - 0.015 || (i % W) / W > subject[0] + subject[2] + 0.015 || ((i / W) | 0) / H < subject[1] - 0.015 || ((i / W) | 0) / H > subject[1] + subject[3] + 0.015);
  let bg = new Uint8Array(N);
  const st = [];
  const add = (i) => { if (!bg[i] && mark[i] <= 0) { bg[i] = 1; st.push(i); } };
  for (let i = 0; i < N; i++) if (mark[i] < 0 || outBox(i)) add(i);
  for (const i of rim) if (like[i] && calm[i]) add(i);
  while (st.length) {
    const i = st.pop(), x = i % W;
    for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && like[j] && calm[j]) add(j);
  }
  // 境目の判定で太った分を戻す
  for (let t = 0; t < 2; t++) {
    const next = bg.slice();
    for (let i = W; i < N - W; i++) if (!bg[i] && like[i] && mark[i] <= 0 && (bg[i - 1] || bg[i + 1] || bg[i - W] || bg[i + W])) next[i] = 1;
    bg = next;
  }
  const shade = findShade(fine, bg, mid, mark);
  if (shade.sure) {
    for (let i = 0; i < N; i++) if (shade.at[i]) bg[i] = 1;
    // 影の縁の、明るさが変わる途中の画素も取り除く
    for (let t = 0; t < 8; t++) {
      const next = bg.slice();
      for (let i = W; i < N - W; i++) if (!bg[i] && shade.rim[i] && mark[i] <= 0 && (bg[i - 1] || bg[i + 1] || bg[i - W] || bg[i + W])) next[i] = 1;
      bg = next;
    }
  }
  let was = 0, lost = 0;
  const core = boxBlur(up, W, H, Math.round(Math.max(W, H) * 0.02), 2);
  for (let i = 0; i < N; i++) if (core[i] > 0.97) { was++; if (bg[i] && mark[i] >= 0 && !(shade.sure && shade.hue[i])) lost++; }
  if (!was) return null;
  if (lost > was * 0.02) return { shade: 1 };
  // 元のマスクにつながる部分だけを残す
  const fg = bg.map((v) => 1 - v), c = components(fg, W, H, true), touch = new Map();
  for (let i = 0; i < N; i++) if (fg[i] && up[i] > 0.5) touch.set(c.id[i], (touch.get(c.id[i]) ?? 0) + 1);
  const big = Math.max(0, ...touch.values());
  const mask = Float32Array.from(fg, (v, i) => (v && ((touch.get(c.id[i]) ?? 0) > big * 0.2 || mark[i] > 0) ? 1 : 0));
  let all = 0, dim = 0;
  for (let i = 0; i < N; i++) if (mask[i]) { all++; if (shade.at[i]) dim++; }
  return { mask, shade: all ? dim / all : 0 };
}

/**
 * 境目のはっきりした濃い影を探す。影は、背景の色がどの成分も同じ割合で暗くなり、模様がなく、背景に接している。
 * 背景に色みがあれば、同じ割合で暗い部分は影と言い切れる(sure)。灰色や白の背景では、灰色の商品と区別できない。
 */
function findShade(fine, bg, mid, mark) {
  const { w: W, h: H, d } = fine, N = W * H, lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const rgb = [0, 1, 2].map((k) => { const v = new Float32Array(N); for (let i = 0; i < N; i++) v[i] = lin(d[i * 4 + k]); return boxBlur(v, W, H, 1, 1); });
  const base = [0, 0, 0]; let n = 0;
  for (let i = 0; i < N; i += 7) if (bg[i] && Math.abs(luma(rgb, i) - lumaOf(mid[0])) < 0.1 * lumaOf(mid[0])) { for (let k = 0; k < 3; k++) base[k] += rgb[k][i]; n++; }
  const at = new Uint8Array(N), hue = new Uint8Array(N), rim = new Uint8Array(N); // hue: 背景と同じ色みのまま暗い画素。rim: それに、背景との中間の明るさを加えたもの
  if (!n) return { at, hue, rim, sure: false };
  for (let k = 0; k < 3; k++) base[k] = Math.max(base[k] / n, 1e-3);
  // 背景の色みが強いほど、灰色の商品と間違えにくいので、周りの照り返しで色がずれた影まで含める
  const tint = Math.max(...base) / Math.min(...base), tol = clamp(1 + (tint - 1) * 0.75, 1.14, 1.3);
  const dark = new Uint8Array(N);
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, q = base.map((b, k) => rgb[k][i] / b), hi = Math.max(...q), lo = Math.min(...q);
    hue[i] = hi < 0.92 && lo > 0.05 && hi < lo * tol ? 1 : 0;
    rim[i] = hi < 1.05 && lo > 0.05 && hi < lo * tol ? 1 : 0;
    dark[i] = hue[i] && !bg[i] && mark[i] <= 0 ? 1 : 0;
  }
  const c = components(dark, W, H, true), edge = new Float64Array(c.list.length), rough = new Float64Array(c.list.length);
  for (let i = W * 2; i < N - W * 2; i++) if (dark[i]) {
    const id = c.id[i];
    if (bg[i - 1] || bg[i + 1] || bg[i - W] || bg[i + W] || bg[i - 2] || bg[i + 2] || bg[i - 2 * W] || bg[i + 2 * W]) edge[id]++;
    if (Math.abs(rgb[1][i + 1] - rgb[1][i - 1]) + Math.abs(rgb[1][i + W] - rgb[1][i - W]) > 0.12 * rgb[1][i]) rough[id]++;
  }
  for (let i = 0; i < N; i++) if (dark[i]) { const q = c.list[c.id[i]], e = edge[q.id]; if (q.n > N * 0.0002 && e > Math.sqrt(q.n) * 0.5 && rough[q.id] < q.n * (tint > 1.2 ? 0.75 : 0.35)) at[i] = 1; }
  return { at, hue, rim, sure: tint > 1.2 };
}
const luma = (rgb, i) => 0.2126 * rgb[0][i] + 0.7152 * rgb[1][i] + 0.0722 * rgb[2][i];
const lumaOf = (L) => (L > 8 ? ((L + 16) / 116) ** 3 : L / 903.3);

/** 輪郭のうち、写真の色の境目に乗っていない割合。欠けや影の残りがあると大きくなる */
function looseEdge(fine, alpha) {
  const { w: W, h: H } = fine, lab = toLab(fine).map((v) => boxBlur(v, W, H, 1, 1));
  let n = 0, loose = 0;
  for (let y = 6; y < H - 6; y++) for (let x = 6; x < W - 6; x++) {
    const i = y * W + x;
    for (const d of [1, W]) if (alpha[i] > 0.5 !== alpha[i + d] > 0.5) { n++; if (Math.hypot(...lab.map((v) => v[i + 4 * d] - v[i - 3 * d])) < 5) loose++; }
  }
  return n ? loose / n : 1;
}

/** 輪郭の帯だけを大きい画像で解き直す。近くの被写体色と背景色の混ざり具合から透明度を求める */
function refine(fine, up, thin, keep, drop) {
  const { w: W, h: H, d } = fine, N = W * H;
  const scale = Math.max(W, H), r = thin ? 1 : Math.max(2, Math.round(scale * 0.0055));
  const soft = boxBlur(up, W, H, r, 2);
  const isF = soft.map((v) => (v > 0.93 ? 1 : 0)), isB = soft.map((v) => (v < 0.07 ? 1 : 0));
  // 手直しの印は、輪郭の帯でも色の推定より優先する
  for (const [list, v] of [[keep, 1], [drop, 0]]) for (const [px, py, pr = 0.02] of list ?? []) {
    const q = pr * scale;
    for (let y = Math.max(0, Math.floor(py * H - q)); y <= Math.min(H - 1, py * H + q); y++) for (let x = Math.max(0, Math.floor(px * W - q)); x <= Math.min(W - 1, px * W + q); x++) if (Math.hypot(x - px * W, y - py * H) <= q) { const i = y * W + x; isF[i] = v; isB[i] = 1 - v; }
  }
  const R = Math.max(thin ? 5 : 0, r * 3), bf = boxBlur(isF, W, H, R), bb = boxBlur(isB, W, H, R);
  const local = (mask, den, k) => { const s = new Float32Array(N); for (let i = 0; i < N; i++) s[i] = d[i * 4 + k] * mask[i]; const b = boxBlur(s, W, H, R); for (let i = 0; i < N; i++) b[i] /= den[i] + 1e-6; return b; };
  const Fc = [0, 1, 2].map((k) => local(isF, bf, k)), Bc = [0, 1, 2].map((k) => local(isB, bb, k));
  let alpha = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (isF[i]) { alpha[i] = 1; continue; }
    if (isB[i]) continue;
    const s = clamp((soft[i] - 0.5) * 2.4 + 0.5, 0, 1);
    if (bf[i] < 1e-3 || bb[i] < 1e-3) { alpha[i] = s; continue; }
    let q = 0, l = 0;
    for (let k = 0; k < 3; k++) { const e = Fc[k][i] - Bc[k][i]; q += (d[i * 4 + k] - Bc[k][i]) * e; l += e * e; }
    const t = clamp((clamp(q / (l + 60), 0, 1) - 0.12) / 0.76, 0, 1), trust = l / (l + 1400);
    alpha[i] = clamp(t * trust + s * (1 - trust), 0, 1) * clamp(soft[i] * 5, 0, 1);
    alpha[i] = Math.max(alpha[i], clamp((soft[i] - 0.8) * 5, 0, 1));
  }
  const light = boxBlur(alpha, W, H, 1, 1);
  for (let i = 0; i < N; i++) if (!isF[i] && !isB[i]) alpha[i] = alpha[i] * 0.5 + light[i] * 0.5;
  // 半透明の縁に残る背景の色を取り除く
  const fg = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const t = alpha[i];
    for (let k = 0; k < 3; k++) {
      const v = d[i * 4 + k];
      const near = Fc[k][i], mix = clamp((0.95 - t) * 1.3, 0, 1); // 外側ほど、近くの被写体の色に寄せる
      fg[i * 4 + k] = t > 0.98 || bf[i] < 1e-3 ? v : t < 0.02 ? near : clamp((v - Bc[k][i] * (1 - t)) / t, Math.min(v, near) - 12, Math.max(v, near) + 12) * (1 - mix) + near * mix;
    }
    fg[i * 4 + 3] = Math.round(t * 255);
  }
  return { w: W, h: H, alpha, fg };
}

/** 切り抜きがどれだけ信用できるか。根拠になる値も返す */
function grade(m, a, lab, w, h, focusLead, subject, plain, crisp, loose, shade) {
  const n = w * h;
  let area = 0, sure = 0, el = 0, et = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, eg = 0, en = 0;
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i / w) | 0;
    if (m[i]) { area++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (Math.abs(a[i] - 0.5) > 0.25) sure++;
    if (y === 0 || x === 0 || x === w - 1) { et++; if (m[i]) el++; }
    if (x < w - 1 && m[i] !== m[i + 1]) { eg += Math.hypot(...[0, 1, 2].map((k) => lab[k][Math.min(i + 2, n - 1)] - lab[k][Math.max(i - 1, 0)])); en++; }
    if (y > 0 && y < h - 2 && m[i] !== m[i + w]) { eg += Math.hypot(...[0, 1, 2].map((k) => lab[k][i + 2 * w] - lab[k][i - w])); en++; }
  }
  const bounds = area ? [x0 / w, y0 / h, (x1 - x0 + 1) / w, (y1 - y0 + 1) / h] : null;
  const k = { area: area / n, sure: sure / n, border: el / et, step: en ? eg / en : 0, focus_lead: focusLead, crisp, loose, shade };
  // 指定した枠と、切り抜いた範囲の重なり
  if (subject && bounds) {
    const [a0, b0, a1, b1] = [subject[0], subject[1], subject[0] + subject[2], subject[1] + subject[3]].map((v) => clamp(v, 0, 1));
    const ix = Math.max(0, Math.min(a1, bounds[0] + bounds[2]) - Math.max(a0, bounds[0])), iy = Math.max(0, Math.min(b1, bounds[1] + bounds[3]) - Math.max(b0, bounds[1]));
    k.box_fit = (ix * iy) / ((a1 - a0) * (b1 - b0) + bounds[2] * bounds[3] - ix * iy);
  }
  const ramp = (v, lo, hi) => clamp((v - lo) / (hi - lo), 0, 1), reasons = [];
  const parts = {
    '被写体と背景を見分けきれない部分が多い': ramp(k.sure, 0.78, 0.93),
    '輪郭で色や明るさの差が小さい': ramp(k.step, 7, 24),
    '輪郭の一部が色の境目に乗っていない(欠けや影の残り)': Math.max(0.4, ramp(-k.loose, -0.24, -0.06)), // 確認を促すだけで、加工は止めない
    '背景の影か商品の一部か、見分けられない部分が残っている': k.shade > 0.03 ? 0.5 : 1,
    '被写体にピントが合っていない': plain && k.step > 24 ? 1 : ramp(crisp, 0.8, 2), // 無地の背景とはっきり色が違えば、表面に模様のない商品でもよい
    '被写体の大きさが極端': k.area < 0.02 || k.area > 0.85 ? 0 : 1,
    ...(subject ? { '指定した枠と切り抜いた範囲が合わない': ramp(k.box_fit ?? 0, 0.55, 0.85) } : { '画面の端に広く接している': ramp(-k.border, -0.3, -0.08), '背景がボケても無地でもなく、被写体を特定できない': plain ? 1 : ramp(focusLead, 0.3, 0.7) }),
  };
  const score = Math.min(...Object.values(parts));
  for (const [t, v] of Object.entries(parts)) if (v < 0.7) reasons.push(t);
  return { stats: Object.fromEntries(Object.entries(k).map(([q, v]) => [q, +v.toFixed(2)])), bounds: bounds?.map((v) => +v.toFixed(3)) ?? null, score: +score.toFixed(2), quality: score >= 0.7 ? 'good' : score >= 0.35 ? 'fair' : 'poor', reasons };
}
