// 字間: となり合う2文字の輪郭の間にできる空きを測り、どの組み合わせでも同じ広さに見える距離を求める
import { BANDS, COUNT, FIRST, pairKern } from './glyph.js';
import { graphemes } from './chars.js';

const OPEN = '「『（(【〈《〔［“', CLOSE = '」』）)】〉》〕］”';
const STOP = '、。，．', MID = '・：；', MARK = '！？!?';
const isKanji = (c) => /[\p{Script=Han}々〇]/u.test(c);

/**
 * 字間の決め方。CSSやDTPソフトの考え方に合わせ、土台の方法と、約物・和欧間・手動の調整を分けて重ねる。
 * none: ベタ組み。字の枠をそのまま並べる
 * metrics: メトリクスカーニング。枠はそのままで、書体が決めた文字の組ごとの調整(OpenType の kern)だけを当てる
 * proportional: プロポーショナルメトリクス。書体が持つ字ごとの詰め情報(palt)と kern を当てる。palt のない書体と縦組みでは tsume で代える
 * tsume: 字の左右の余白を一定の割合で削る(文字ツメ)。元の余白の違いが残るので、ゆったり自然に見える
 * optical: 輪郭どうしのすき間を測り、同じ広さに見えるように寄せる。大きい見出し向け
 */
export const METHODS = { none: 0, metrics: 1, proportional: 1, tsume: 0.55, optical: 1 }; // 値は amount の初期値
export const TRIMS = ['all', 'adjacent', 'none'];
const SHAPE = { air: 0.215, touch: 0.085, lo: -0.01, hi: 0.13, cap: 0.34 }; // optical の目標。文字の大きさに対する割合

const isPunct = (c) => (OPEN + CLOSE + STOP + MID).includes(c);

/** 約物の前後の空き。該当しなければ null */
function punctGap(x, y, trim) {
  const any = isPunct(x) || isPunct(y) || MARK.includes(x) || MARK.includes(y);
  if (!any || trim === 'none') return null;
  if (trim === 'adjacent' && !(isPunct(x) && isPunct(y))) return null;
  if (MARK.includes(x) && MARK.includes(y)) return 0.06; // ！？ と続くとき
  if (STOP.includes(y) || CLOSE.includes(y)) return STOP.includes(x) || CLOSE.includes(x) ? 0.02 : 0.07;
  if (OPEN.includes(x)) return 0.06;
  if (STOP.includes(x) || MARK.includes(x)) return 0.36;
  if (OPEN.includes(y) || CLOSE.includes(x)) return 0.26;
  if (MID.includes(x) || MID.includes(y)) return 0.14;
  return 0.1; // ！？ の前
}

export function checkSpacing(spec) {
  const bad = (k, v, list) => { throw new Error(`${k} "${v}" はありません(${list.join(' / ')})`); };
  if (spec.kerning !== undefined && !Object.hasOwn(METHODS, spec.kerning)) bad('kerning', spec.kerning, Object.keys(METHODS));
  if (spec.punctuation !== undefined && !TRIMS.includes(spec.punctuation)) bad('punctuation', spec.punctuation, TRIMS);
  if (spec.kerningAmount !== undefined && !(spec.kerningAmount >= 0 && spec.kerningAmount <= 1)) throw new Error('kerningAmount は 0〜1 の数で指定してください');
  const count = (k) => graphemes(k.replace(/#[1-9]\d*$/, '')).length;
  for (const [k, v] of Object.entries(spec.pairs ?? {})) if (count(k) !== 2 || typeof v !== 'number') throw new Error(`pairs は {"くわ": 0.03} のように、2文字と数値で指定してください: "${k}"`);
  for (const [k, v] of Object.entries(spec.nudge ?? {})) if (count(k) !== 1 || !Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) throw new Error(`nudge は {"ャ": [0, -0.05]} のように、1文字と [横, 縦] で指定してください: "${k}"`);
}

const cache = new Map();
/** a の原点から b の原点までの距離(px)。a.m, b.m は measureGlyph の結果 */
export function pairAdvance(a, b, spec, vertical) {
  const method = spec.kerning ?? 'tsume', amount = spec.kerningAmount ?? METHODS[method];
  const big = Math.max(a.size, b.size), sa = a.size / big, sb = b.size / big;
  const x = graphemes(a.t).at(-1), y = graphemes(b.t)[0];
  const end = a.m.hi * sa, start = b.m.lo * sb; // 墨の箱どうしの距離が g のとき、原点間は end + g - start
  const solid = a.m.advance * sa - end + start;
  const optical = () => {
    const key = `${vertical ? 'v' : 'h'}|${a.family}|${b.family}|${a.t}|${b.t}|${sa.toFixed(3)}|${sb.toFixed(3)}`;
    if (!cache.has(key)) cache.set(key, solve(a, b, sa, sb, SHAPE, vertical));
    return cache.get(key);
  };
  // 欧文どうしは書体の幅と kern のまま並べる。空白は、その幅だけを空ける
  if (!a.wide && !b.wide) return (solid + pairKern(a, b) + end - start) * big;
  if (a.m.blank || b.m.blank) return (solid + end - start) * big;
  let g = punctGap(x, y, spec.punctuation ?? (method === 'none' || method === 'metrics' ? 'none' : 'all'));
  if (g === null) {
    if (/\s/.test(x + y)) g = 0.3; // 欧文の空白
    else if (a.wide !== b.wide) {
      if (spec.autospace !== undefined) g = spec.autospace;
      else if (method === 'none') g = solid;
      else g = method === 'optical' && a.mode === b.mode ? optical() + 0.02 : 0.12;
    } else {
      let to = solid;
      if (method === 'optical') to = optical();
      else if (method === 'metrics') to = solid + (vertical ? 0 : pairKern(a, b));
      else if (method === 'proportional' && a.m.palt && b.m.palt) to = a.m.palt.right * sa + b.m.palt.left * sb + pairKern(a, b);
      else if (method !== 'none') to = 0.03;
      const k = method === 'proportional' && !(a.m.palt && b.m.palt) ? amount * METHODS.tsume : amount;
      g = to < solid || method === 'metrics' ? solid + (to - solid) * k : method === 'optical' ? to : solid;
    }
  }
  return (end + g - start) * big;
}

/** optical: 墨の箱どうしの距離を返す */
function solve(a, b, sa, sb, fit, vertical) {
  const end = a.m.hi * sa, start = b.m.lo * sb; // 外接する箱どうしの距離 g のとき、原点間は end + g - start
  // 帯を画面上の同じ位置にそろえる。横組みはベースライン、縦組みは列の中心を合わせる
  const at = (arr, s, k, none) => {
    const pin = vertical ? 0.5 : 0.88, p = (k + FIRST + 0.5) / BANDS - pin;
    const i = Math.floor((p / s + pin) * BANDS) - FIRST;
    return i < 0 || i >= COUNT ? none : arr[i] * s;
  };
  const R = Math.round(0.05 * BANDS), far = [], near = [];
  for (let k = 0; k < COUNT; k++) { far.push(at(a.m.far, sa, k, -Infinity)); near.push(at(b.m.near, sb, k, Infinity)); }
  const rows = [];
  let close = Infinity; // g=0 のときの、最も近い所の距離。斜め方向の近さも見る
  for (let k = 0; k < COUNT; k++) {
    if (far[k] === -Infinity && near[k] === Infinity) continue;
    rows.push((far[k] === -Infinity ? Infinity : end - far[k]) + (near[k] === Infinity ? Infinity : near[k] - start));
    for (let j = Math.max(0, k - R); j <= Math.min(COUNT - 1, k + R); j++) close = Math.min(close, end - far[k] + near[j] - start);
  }
  const air = (g) => rows.reduce((s, r) => s + Math.max(0, Math.min(fit.cap, r + g)), 0) / rows.length;
  // 縦組みは字の上下が近づくと読みにくいので、ゆとりを足す。漢字どうしは字面がそろっているので、狭い幅の中で動かす
  const ease = vertical ? 0.04 : 0;
  const kan = isKanji(a.t) && isKanji(b.t), one = isKanji(a.t) || isKanji(b.t);
  let lo = kan ? 0.045 : one ? Math.max(fit.lo, 0) : fit.lo, hi = kan ? 0.09 : fit.hi;
  lo += ease; hi += ease;
  const goal = fit.air + ease, floor = Math.min(hi, Math.max(lo, fit.touch + ease / 2 - close));
  let [p, q] = [floor, hi];
  if (air(p) >= goal) q = p;
  else if (air(q) > goal) for (let i = 0; i < 18; i++) { const mid = (p + q) / 2; if (air(mid) < goal) p = mid; else q = mid; }
  return q;
}
