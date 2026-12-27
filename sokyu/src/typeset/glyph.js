// 字形の輪郭を測る。書体の設定値ではなく、実際に墨がある位置を使う
import { createCanvas } from '@napi-rs/canvas';

const EM = 96; // 測るときの文字の大きさ(px)
export const BANDS = 48; // 1文字の幅・高さを何本の帯に分けて測るか
const LOW = -0.25, HIGH = 1.25; // 測る範囲(文字の大きさに対する割合)
export const FIRST = Math.round(LOW * BANDS), COUNT = Math.round((HIGH - LOW) * BANDS);

let pad = null;
const cache = new Map();

/** 書体が持つ詰め情報を当てたときの、墨の左右に残る空き。詰め情報がなければ null */
const hasPalt = new Map();
function readPalt(ctx, text, font, lo, hi) {
  const look = (t, feature) => { ctx.fontFeatureSettings = feature; const m = ctx.measureText(t); return { width: m.width / EM, left: -m.actualBoundingBoxLeft / EM }; };
  ctx.save();
  ctx.font = `${EM}px "${font}"`;
  if (!hasPalt.has(font)) hasPalt.set(font, look('く', '"palt"').width < 0.98);
  const p = look(text, '"palt"'), shift = p.left - look(text, 'normal').left;
  ctx.restore();
  return hasPalt.get(font) ? { left: lo + shift, right: p.width - hi - shift } : null;
}

/** 書体が決めた、2文字の組ごとの字間の調整(kern)。ちがう書体や大きさの組には当てない */
const kerns = new Map();
export function pairKern(a, b) {
  if (a.family !== b.family || a.size !== b.size) return 0;
  const key = `${a.family}|${a.t}|${b.t}`;
  if (!kerns.has(key)) {
    const ctx = (pad ??= createCanvas(EM * 6, Math.ceil(EM * (HIGH - LOW)))).getContext('2d');
    ctx.save();
    ctx.font = `${EM}px "${a.family}"`;
    ctx.fontFeatureSettings = 'normal';
    const w = (t) => ctx.measureText(t).width / EM;
    kerns.set(key, w(a.t + b.t) - w(a.t) - w(b.t));
    ctx.restore();
  }
  return kerns.get(key);
}

/**
 * 進む方向の手前側 near と奥側 far の墨の位置を、帯ごとに返す。単位は文字の大きさ=1。
 * 横組みは原点が文字の左端で帯は上から下、縦組みは原点が文字の上端で帯は左から右。
 */
export function measureGlyph(text, font, vertical = false) {
  const key = `${vertical ? 'v' : 'h'}|${font}|${text}`;
  if (cache.has(key)) return cache.get(key);
  const wide = Math.ceil(EM * (Array.from(text).length + 1.5)), tall = Math.ceil(EM * (HIGH - LOW)), off = Math.round(-LOW * EM);
  if (!pad || pad.width < wide) pad = createCanvas(Math.max(wide, EM * 6), tall);
  const ctx = pad.getContext('2d');
  ctx.clearRect(0, 0, pad.width, tall);
  ctx.save();
  ctx.font = `${EM}px "${font}"`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000';
  if (vertical) ctx.fontFeatureSettings = '"vert"';
  const advance = ctx.measureText(text).width / EM;
  ctx.fillText(text, off, off + EM * 0.88);
  ctx.restore();
  const w = Math.min(pad.width, wide), d = ctx.getImageData(0, 0, w, tall).data;
  const near = new Float32Array(COUNT).fill(Infinity), far = new Float32Array(COUNT).fill(-Infinity);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < tall; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] < 96) continue;
    const along = (vertical ? y : x) - off, across = (vertical ? x : y) - off;
    const b = Math.floor((across / EM) * BANDS) - FIRST;
    if (b < 0 || b >= COUNT) continue;
    near[b] = Math.min(near[b], along / EM);
    far[b] = Math.max(far[b], (along + 1) / EM);
    lo = Math.min(lo, along / EM); hi = Math.max(hi, (along + 1) / EM);
  }
  const g = { near, far, lo, hi, advance: vertical ? 1 : advance, blank: hi < lo, palt: vertical ? null : readPalt(ctx, text, font, lo, hi) };
  if (g.blank) { g.lo = 0; g.hi = advance; }
  cache.set(key, g);
  return g;
}
